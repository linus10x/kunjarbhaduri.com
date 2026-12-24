// Run: node tests/collect.test.mjs   (Node 22+, no dependencies)
import assert from "node:assert/strict";
import { onRequestPost, onRequestGet, minimizePage, minimizeReferrer, vocab, minimizeRecord } from "../functions/api/collect.js";

function kv({ failPut = false } = {}) {
  const m = new Map();
  return {
    m,
    async put(k, v) { if (failPut) throw new Error("kv down"); m.set(k, v); },
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async list({ prefix }) { return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}
const post = (body, origin = "https://readyestates.us") =>
  new Request("https://kunjarbhaduri.com/api/collect", { method: "POST", headers: { origin }, body: JSON.stringify(body) });
let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log("ok", name); };

await t("page drops query and fragment", () => {
  assert.equal(minimizePage("/get-a-cash-offer/?email=a@b.invalid#x"), "/get-a-cash-offer/");
});
await t("property id redacted", () => {
  assert.equal(minimizePage("/property/SYNTHETIC-ONLY/"), "/property/_/");
  assert.equal(minimizePage("/p/a1b2c3d4e5f6a7b8c9/"), "/p/_/");
  assert.equal(minimizePage("/x/someone%40mail.invalid"), "/x/_");
});
await t("public paths unchanged", () => {
  assert.equal(minimizePage("/situations/probate/"), "/situations/probate/");
  assert.equal(minimizePage("/dfw-foreclosure-sale-december-2026/"), "/dfw-foreclosure-sale-december-2026/");
});
await t("full URL page reduced to path", () => {
  assert.equal(minimizePage("https://readyestates.us/property/abc/?q=1"), "/property/_/");
});
await t("referrer origin only", () => {
  assert.equal(minimizeReferrer("https://www.google.com/search?q=sell+my+house+123+main+st"), "https://www.google.com");
  assert.equal(minimizeReferrer("javascript:alert(1)"), "");
  assert.equal(minimizeReferrer("not a url"), "");
});
await t("stored record has no canary", async () => {
  const env = { ANALYTICS: kv() };
  const res = await onRequestPost({ request: post({ site: "readyestates", event: "page_view", page: "/property/CANARY-123456789/?addr=CANARY", referrer: "https://ref.invalid/path?CANARY=1" }), env });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("x-collect-status"), "stored");
  const stored = [...env.ANALYTICS.m.values()].join("");
  assert.ok(!stored.includes("CANARY"), stored);
  const rec = JSON.parse([...env.ANALYTICS.m.values()][0]);
  assert.equal(rec.page, "/property/_/");
  assert.equal(rec.referrer, "https://ref.invalid");
  assert.equal(rec.ref, "ref.invalid");
});
await t("unbound is visible", async () => {
  const res = await onRequestPost({ request: post({ site: "ntci", event: "page_view", page: "/" }), env: {} });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("x-collect-status"), "unbound");
});
await t("kv failure is visible", async () => {
  const res = await onRequestPost({ request: post({ site: "ntci", event: "page_view", page: "/" }), env: { ANALYTICS: kv({ failPut: true }) } });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("x-collect-status"), "failed");
});
await t("foreign origin rejected", async () => {
  const res = await onRequestPost({ request: post({ site: "ntci", event: "page_view", page: "/" }, "https://evil.invalid"), env: { ANALYTICS: kv() } });
  assert.equal(res.status, 403);
});
await t("foreclosurepreventionauthority.org origin accepted", async () => {
  for (const o of ["https://foreclosurepreventionauthority.org", "https://www.foreclosurepreventionauthority.org"]) {
    for (const site of ["fpa", "readyestates"]) {
      const res = await onRequestPost({ request: post({ site, event: "page_view", page: "/" }, o), env: { ANALYTICS: kv() } });
      assert.equal(res.status, 204);
      assert.equal(res.headers.get("x-collect-status"), "stored");
      assert.equal(res.headers.get("access-control-allow-origin"), o);
    }
  }
});
await t("health round trip", async () => {
  const req = (h) => new Request("https://kunjarbhaduri.com/api/collect?health=1", { headers: h });
  assert.equal((await onRequestGet({ request: req({ "x-read-key": "k" }), env: { COLLECT_READ_KEY: "k", ANALYTICS: kv() } })).status, 200);
  assert.equal((await onRequestGet({ request: req({ "x-read-key": "k" }), env: { COLLECT_READ_KEY: "k", ANALYTICS: kv({ failPut: true }) } })).status, 503);
  assert.equal((await onRequestGet({ request: req({}), env: { COLLECT_READ_KEY: "k", ANALYTICS: kv() } })).status, 401);
});
await t("encoded slash cannot hide a property id", () => {
  assert.equal(minimizePage("/property%2fCANARY"), "/property/_");
  assert.equal(minimizePage("/property%252fCANARY/"), "/property/_/");
  assert.equal(minimizePage("/x/%E0%A4%A"), "/");
});
await t("personal subdomain cut to registrable domain", () => {
  assert.equal(minimizeReferrer("https://jane-doe.example.invalid/x"), "https://example.invalid");
  assert.equal(minimizeReferrer("https://canary.mail.example.co.uk/"), "https://example.co.uk");
  assert.equal(minimizeReferrer("https://www.linkedin.com/feed/?x=1"), "https://www.linkedin.com");
  assert.equal(minimizeReferrer("https://sellmydfwhouse.com/"), "https://sellmydfwhouse.com");
});
await t("utm and door values are a finite vocabulary", () => {
  assert.equal(vocab("canary_person", "source"), "other");
  assert.equal(vocab("4695550100", "campaign"), "other");
  assert.equal(vocab("email-denton", "campaign"), "email-denton");
  assert.equal(vocab("email-denton-extra", "campaign"), "other");
  assert.equal(vocab("post-2026-11-25", "campaign"), "post-2026-11-25");
  assert.equal(vocab("POST-2026-11-25", "campaign"), "post-2026-11-25");
  assert.equal(vocab("post-2026-02-30", "campaign"), "other");
  assert.equal(vocab("post-2026-13-01", "campaign"), "other");
  assert.equal(vocab("post-2026-11-25-x", "campaign"), "other");
  assert.equal(vocab("post-4695550100", "campaign"), "other");
  assert.equal(vocab("FPA", "source"), "fpa");
  for (const s of ["duckduckgo", "sourceforge", "slashdot", "g2", "capterra", "softwareadvice", "getapp"]) assert.equal(vocab(s, "source"), s);
  assert.equal(vocab("door", "medium"), "door");
  assert.equal(vocab("", "source"), "");
});
const DFW = ("answering-service-cost birdeye-vs-reply-desk dallas-unanswered-reviews-audit demo desks-sprint desks-trial-14d " +
  "estimate-desk hire-desk home-hero-trial-14d home-sprint home-trial-14d hvac-after-hours hvac-answering-service hvac-review-responses invoice-desk jobber-ai-receptionist-cost missed-call-forwarding-codes one-star-review-cost phone-desk " +
  "phone-desk-reply-addon phone-desk-sticky phone-desk-trial phone-desk-trial-14d plumber-after-hours post-desk pricing " +
  "pricing-estimate pricing-hire pricing-invoice pricing-phone pricing-post pricing-reply pricing-reply-addon " +
  "pricing-review-ask pricing-sprint pricing-trial-14d reply-desk review-ask-desk review-reply-sprint review-reply-sticky " +
  "ruby-vs-flat-rate smith-ai-pricing start start-thanks start-thanks-sprint territories").split(" ");
const campaignOf = (site, utm_campaign) => minimizeRecord({ site, event: "page_view", page: "/", utm_campaign }).utm_campaign;
await t("dfwreplydesk campaigns kept for dfwreplydesk", () => {
  assert.equal(DFW.length, 46);
  for (const c of DFW) assert.equal(campaignOf("dfwreplydesk", c), c);
});
await t("dfwreplydesk campaigns are other for other sites", () => {
  for (const site of ["readyestates", "ntci"]) {
    for (const c of DFW) assert.equal(campaignOf(site, c), "other", `${site} ${c}`);
    assert.equal(campaignOf(site, "email-denton"), "email-denton");
    assert.equal(campaignOf(site, "post-2026-11-25"), "post-2026-11-25");
  }
  assert.equal(vocab("phone-desk-trial", "campaign"), "other");
});
await t("dfwreplydesk keeps old rules and rejects free text", () => {
  assert.equal(campaignOf("dfwreplydesk", "email-denton"), "email-denton");
  assert.equal(campaignOf("dfwreplydesk", "post-2026-11-25"), "post-2026-11-25");
  for (const bad of ["phone-desk-trial-x", "PHONE DESK", "phone desk", "jane doe", "4695550100", "469-555-0100",
    "someone@mail.invalid", "pricing-", "-pricing", "pricing-reply-addon-2", "phone_desk", "start thanks"]) {
    assert.equal(campaignOf("dfwreplydesk", bad), "other", bad);
  }
  assert.equal(campaignOf("dfwreplydesk", ""), "");
});
await t("dfwreplydesk allowlist matches the raw campaign exactly", () => {
  assert.equal(campaignOf("dfwreplydesk", "pricing"), "pricing");
  for (const variant of ["PRICING", " pricing ", "Pricing", "\tpricing", "pricing\n", "pricing\u00a0", "\u00a0pricing", "PHONE-DESK-TRIAL", " phone-desk-trial"]) {
    assert.equal(campaignOf("dfwreplydesk", variant), "other", JSON.stringify(variant));
  }
  for (const slug of ["phone-desk-trial", "home-hero-trial-14d", "territories"]) {
    assert.equal(campaignOf("dfwreplydesk", slug), slug);
  }
});
await t("dfwreplydesk campaign stored end to end", async () => {
  const env = { ANALYTICS: kv() };
  await onRequestPost({ request: post({ site: "dfwreplydesk", event: "page_view", page: "/", utm_campaign: "phone-desk-trial" }, "https://dfwreplydesk.com"), env });
  assert.equal(JSON.parse([...env.ANALYTICS.m.values()][0]).utm_campaign, "phone-desk-trial");
});
await t("ntci 913fadf-shaped canary payload stores no canary", async () => {
  const env = { ANALYTICS: kv() };
  const body = { site: "ntci", event: "page_view", page: "/products", referrer: "https://canary-person.example.invalid/p?phone=CANARY",
    ref: "canary-person.example.invalid", utm_source: "canary_person", utm_medium: "canary_medium", utm_campaign: "canary_phone", door: "canary_person", device: "mobile", ts: Date.now() };
  await onRequestPost({ request: post(body, "https://northtexascapitalinvestments.com"), env });
  const stored = [...env.ANALYTICS.m.values()].join("");
  assert.ok(!/canary/i.test(stored), stored);
});
await t("GET re-minimizes legacy records", async () => {
  const env = { COLLECT_READ_KEY: "k", ANALYTICS: kv() };
  const day = new Date().toISOString().slice(0, 10);
  env.ANALYTICS.m.set(`e:ntci:${day}:1:a`, JSON.stringify({ site: "ntci", event: "page_view", page: "/property/CANARY/?q=CANARY", referrer: "https://canary.example.invalid/x", utm_source: "canary_person", ts: Date.now() }));
  const res = await onRequestGet({ request: new Request(`https://kunjarbhaduri.com/api/collect?day=${day}&site=ntci`, { headers: { "x-read-key": "k" } }), env });
  const txt = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!/canary/i.test(txt), txt);
});
console.log(`${n} tests passed`);
