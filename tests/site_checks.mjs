#!/usr/bin/env node
// Deterministic site checks for kunjarbhaduri.com. No AI, no dependencies.
//   node tests/site_checks.mjs            all checks, including live external links
//   node tests/site_checks.mjs --offline  skip the external link requests
// Checks: links (2xx/3xx), no em or en dashes, banned terms, JSON-LD, og image,
// door and CTA data-event names, real 404 page. HTML validation runs separately (html-validate).
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OFFLINE = process.argv.includes("--offline");
const ORIGIN = "https://kunjarbhaduri.com";
const PAGES = ["index.html", "board/index.html"];
const TEXT_EXT = [".html", ".txt"];
const BANNED = ["advisory", "gartner", "broadridge", "wipro", "cognizant", "permanent role", "my career",
  "consulting", "retainer", "fractional", "interim", "vendor selection", "build-versus-buy", "work-with-me", "expert network", "expert call"];
const EVENT_RX = /^[a-z0-9_]{1,48}$/;
// Hosts that answer automated requests with a block code even when the page is fine.
const SOFT = { "www.linkedin.com": [999, 403, 429], "kunjarbhaduri.substack.com": [403, 429] };

const errors = [];
const warnings = [];
const fail = (m) => errors.push(m);
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (name === ".git" || name === "node_modules" || name === "tests" || name === "tools" || name === "functions") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p.slice(ROOT.length + 1));
  }
  return out;
}
const allFiles = walk(ROOT, []);
const textFiles = allFiles.filter((f) => TEXT_EXT.some((e) => f.endsWith(e)));
const scanFiles = textFiles.concat(["site.config.json"]);

// 1. Dashes and banned terms
const DASH = /[\u2013\u2014]|&mdash;|&ndash;|&#8211;|&#8212;|&#x2013;|&#x2014;/i;
for (const f of textFiles) {
  const t = read(f);
  if (DASH.test(t)) fail(f + ": em or en dash found");
}
for (const f of scanFiles) {
  const t = read(f).toLowerCase();
  for (const term of BANNED) if (t.includes(term)) fail(f + ": banned term '" + term + "'");
}

// 1b. Phone Desk claim parity with dfwreplydesk.com: the desk does not call or page anyone.
const PAGING_CLAIM = /page the on-call tech|until someone picks up/i;
for (const f of scanFiles) {
  if (PAGING_CLAIM.test(read(f))) fail(f + ": says Phone Desk pages the on-call tech; dfwreplydesk.com says the desk does not call or page anyone");
}

// 2. Parse pages
function attrs(tag) {
  const o = {};
  const rx = /([a-zA-Z:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = rx.exec(tag))) o[m[1].toLowerCase()] = m[3] !== undefined ? m[3] : m[4];
  return o;
}
function unesc(s) {
  return s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}
function parse(rel) {
  const html = read(rel);
  const anchors = [...html.matchAll(/<a\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const buttons = [...html.matchAll(/<button\b[^>]*>/gi)].map((m) => attrs(m[0]));
  const metas = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const k = a.property || a.name;
    if (k) metas[k] = unesc(a.content || "");
  }
  const ids = new Set([...html.matchAll(/\sid\s*=\s*"([^"]+)"/g)].map((m) => m[1]));
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return { html, anchors, buttons, metas, ids, ld };
}
const pages = {};
for (const p of PAGES) pages[p] = parse(p);

// 3. Links
function localFile(pathname) {
  let p = decodeURIComponent(pathname);
  if (p.endsWith("/")) p += "index.html";
  const rel = p.replace(/^\//, "");
  if (existsSync(join(ROOT, rel)) && statSync(join(ROOT, rel)).isFile()) return rel;
  if (existsSync(join(ROOT, rel, "index.html"))) return join(rel, "index.html");
  return null;
}
const external = new Map();
function checkLink(page, href) {
  if (!href || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) return;
  let url;
  try {
    url = new URL(href, ORIGIN + "/" + (page === "index.html" ? "" : page.replace(/index\.html$/, "")));
  } catch {
    fail(page + ": bad link " + href);
    return;
  }
  if (url.origin === ORIGIN) {
    const file = localFile(url.pathname);
    if (!file) {
      fail(page + ": internal link has no file " + href);
      return;
    }
    if (url.hash && file.endsWith(".html")) {
      const target = file === page ? pages[page] : pages[file] || parse(file);
      if (!target.ids.has(url.hash.slice(1))) fail(page + ": missing anchor " + href);
    }
    return;
  }
  external.set(url.href.split("#")[0], page);
}
for (const p of PAGES) {
  for (const a of pages[p].anchors) checkLink(p, a.href);
  for (const k of ["og:image", "twitter:image", "og:url"]) if (pages[p].metas[k]) checkLink(p, pages[p].metas[k]);
}
const sitemap = read("sitemap.xml");
for (const m of sitemap.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)) checkLink("sitemap.xml", m[1]);

async function status(url) {
  const headers = { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36", accept: "text/html,*/*" };
  let last = 0;
  for (let i = 0; i < 3; i++) {
    for (const method of ["HEAD", "GET"]) {
      try {
        const r = await fetch(url, { method, headers, redirect: "follow", signal: AbortSignal.timeout(20000) });
        last = r.status;
        if (r.status < 400) return r.status;
      } catch (e) {
        last = "error " + (e && e.cause && e.cause.code ? e.cause.code : e.message);
      }
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return last;
}
if (!OFFLINE) {
  const entries = [...external.entries()];
  const results = await Promise.all(entries.map(async ([u, page]) => [u, page, await status(u)]));
  for (const [u, page, s] of results) {
    const host = new URL(u).host;
    if (typeof s === "number" && s < 400) continue;
    if (SOFT[host] && SOFT[host].includes(s)) {
      warnings.push(page + ": " + u + " answered " + s + " to an automated request (accepted for " + host + ")");
      continue;
    }
    fail(page + ": external link " + u + " returned " + s);
  }
}

// 4. JSON-LD
const door = pages["index.html"];
const cfg = JSON.parse(read("site.config.json"));
const enabled = cfg.doors.filter((d) => d.enabled);
for (const p of PAGES) {
  if (!pages[p].ld.length) fail(p + ": no JSON-LD");
  for (const blob of pages[p].ld) {
    try {
      const j = JSON.parse(blob);
      if (j["@context"] !== "https://schema.org") fail(p + ": JSON-LD @context is not schema.org");
      if (!j["@type"]) fail(p + ": JSON-LD without @type");
    } catch (e) {
      fail(p + ": invalid JSON-LD (" + e.message + ")");
    }
  }
}
const ldAll = door.ld.map((b) => { try { return JSON.parse(b); } catch { return {}; } });
const list = ldAll.find((j) => j["@type"] === "ItemList");
const person = ldAll.find((j) => j["@type"] === "Person");
if (!list) fail("index.html: no ItemList JSON-LD");
else {
  const urls = list.itemListElement.map((x) => x.item && x.item.url);
  for (const d of enabled) if (!urls.includes(d.url)) fail("ItemList missing door " + d.url);
  if (list.itemListElement.some((x) => !x.item || x.item["@type"] !== "WebSite")) fail("ItemList entries must be WebSite");
  if (urls.length !== enabled.length) fail("ItemList has " + urls.length + " items, " + enabled.length + " doors enabled");
}
if (!person) fail("index.html: no Person JSON-LD");
else for (const d of enabled) if (!(person.sameAs || []).includes(d.url)) fail("Person.sameAs missing " + d.url);

// 5. og image
function pngSize(rel) {
  const b = readFileSync(join(ROOT, rel));
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47) return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}
const sz = pngSize("og.png");
if (!sz) fail("og.png is not a PNG");
else if (sz[0] !== 1200 || sz[1] !== 630) fail("og.png is " + sz[0] + "x" + sz[1] + ", expected 1200x630");
for (const p of PAGES) {
  const m = pages[p].metas;
  if (m["og:image"] !== ORIGIN + "/og.png") fail(p + ": og:image is " + m["og:image"]);
  if (m["twitter:image"] !== m["og:image"]) fail(p + ": twitter:image differs from og:image");
  if (sz && (Number(m["og:image:width"]) !== sz[0] || Number(m["og:image:height"]) !== sz[1])) fail(p + ": og:image width/height tags do not match og.png");
  if (!m["og:image:alt"]) fail(p + ": og:image:alt missing");
}

// 6. data-event
const names = new Map();
for (const p of PAGES) {
  for (const a of pages[p].anchors.concat(pages[p].buttons)) {
    const cls = (a.class || "").split(/\s+/);
    const needs = cls.includes("door") || cls.includes("cta");
    if (needs && !a["data-event"]) fail(p + ": " + (cls.includes("door") ? "door" : "cta") + " without data-event: " + (a.href || a.type || "button"));
    if (a["data-event"]) {
      if (!EVENT_RX.test(a["data-event"])) fail(p + ": bad data-event " + a["data-event"]);
      const key = p + "|" + a["data-event"];
      if (names.has(key)) fail(p + ": duplicate data-event " + a["data-event"]);
      names.set(key, 1);
    }
  }
}
const doorEvents = door.anchors.filter((a) => (a.class || "").split(/\s+/).includes("door")).map((a) => a["data-event"]);
for (const d of enabled) if (!doorEvents.includes(d.event)) fail("door missing on page: " + d.event);
if (doorEvents.length !== enabled.length) fail("page has " + doorEvents.length + " doors, config enables " + enabled.length);
for (const d of cfg.doors.filter((x) => !x.enabled)) if (door.html.includes(d.url)) fail("disabled door is live on the page: " + d.url);

// 7. Real 404. Without a root 404.html, Cloudflare Pages serves index.html with 200 for unknown paths.
if (!existsSync(join(ROOT, "404.html"))) fail("404.html missing: unknown paths would return the home page with 200");
else if (!/<meta name="robots" content="noindex">/.test(read("404.html"))) fail("404.html: missing noindex");
for (const line of read("_redirects").split("\n")) {
  const [from, , code] = line.trim().split(/\s+/);
  if (from === "/*" && code === "200") fail("_redirects: '/* ... 200' turns every unknown path into a soft 404");
}

// 8. .well-known/agent.json: names this site, repeats only what the site already says, and links only to it, its doors and the booking page.
const agentText = read(".well-known/agent.json");
if (DASH.test(agentText)) fail("agent.json: em or en dash found");
for (const term of BANNED) if (agentText.toLowerCase().includes(term)) fail("agent.json: banned term '" + term + "'");
const agent = JSON.parse(agentText);
const host = new URL(ORIGIN).hostname;
if (agent.domain !== host || new URL(agent.website).hostname !== host) fail("agent.json does not name " + host);
if (agent.documentation !== ORIGIN + "/llms.txt" || !read("llms.txt").includes(agent.description)) fail("agent.json: description or documentation differs from llms.txt");
if (!read("llms.txt").includes(ORIGIN + "/.well-known/agent.json")) fail("llms.txt does not link agent.json");
if (agent.catalogUrl && !localFile(new URL(agent.catalogUrl).pathname)) fail("agent.json names a catalog this site does not have");
const listed = cfg.agent.doors.map((id) => enabled.find((d) => d.id === id));
if (listed.some((d) => !d)) fail("agent.json: agent.doors names a door that is missing or not enabled");
for (const s of agent.skills) {
  if (!s.id || !s.name || !s.description || !(s.tags || []).length) fail("agent.json: incomplete entry " + s.id);
  for (const m of s.description.matchAll(/https:\/\/[^\s]+/g)) {
    const u = m[0].replace(/[.,]$/, "");
    if (!enabled.some((d) => d.url === u) && !door.html.includes('href="' + u + '"') && u !== ORIGIN + "/#contact") fail("agent.json: link is not on the home page: " + u);
  }
}
for (const d of listed.filter(Boolean)) if (!agent.skills.some((s) => s.name === d.name && s.description.startsWith(d.purpose))) fail("agent.json: entry differs from the door on the page: " + d.id);

for (const w of warnings) console.log("warning: " + w);
if (errors.length) {
  console.log(errors.join("\n"));
  console.log(errors.length + " check(s) failed");
  process.exit(1);
}
console.log("site checks passed: " + PAGES.length + " pages, " + external.size + " external links" + (OFFLINE ? " (not requested, offline)" : " requested") + ", " + enabled.length + " doors");
