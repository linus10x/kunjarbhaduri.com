#!/usr/bin/env python3
"""SEO and AI-crawl checks for kunjarbhaduri.com. Exits non-zero on failure.

--stamp rewrites sitemap.xml lastmod from git history. When a page has no
git history, the build date is used (SOURCE_DATE_EPOCH, else the file mtime).
"""
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
# Agents that must be able to fetch every sitemap URL. Training crawlers are
# expected to be disallowed and are not in this list.
INDEXING_AGENTS = ("*", "Googlebot", "Bingbot", "OAI-SearchBot", "Claude-SearchBot", "PerplexityBot")
ALLOW_BOTS = ["Googlebot", "Bingbot", "OAI-SearchBot", "Claude-SearchBot", "PerplexityBot"]
BLOCK_BOTS = ["GPTBot", "Google-Extended", "CCBot", "ClaudeBot", "Applebot-Extended"]
SITEMAP_URL = "https://kunjarbhaduri.com/sitemap.xml"
errors = []


def fail(msg):
    errors.append(msg)


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.title = ""
        self._in_title = False
        self.meta = {}
        self.canonical = None
        self.ld = []
        self._in_ld = False
        self._buf = ""
        self.text = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "title":
            self._in_title = True
        elif tag == "meta":
            key = a.get("name") or a.get("property")
            if key:
                self.meta[key] = a.get("content", "")
        elif tag == "link" and a.get("rel") == "canonical":
            self.canonical = a.get("href")
        elif tag == "script" and a.get("type") == "application/ld+json":
            self._in_ld = True
            self._buf = ""
        elif tag == "img" and not a.get("alt"):
            fail("img missing alt")

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        elif tag == "script" and self._in_ld:
            self.ld.append(self._buf)
            self._in_ld = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data
        elif self._in_ld:
            self._buf += data
        else:
            self.text.append(data)


EXTRA_PAGES = [("board/index.html", "https://kunjarbhaduri.com/board/")]  # /work-with-me/ was removed; it 301s to /#contact


def check_extra_page(rel, url, sitemap):
    path = ROOT / rel
    if not path.exists():
        fail(f"{rel} missing")
        return
    p = Page()
    p.feed(path.read_text())
    if not p.title.strip():
        fail(f"{rel}: missing title")
    desc = p.meta.get("description", "")
    if not 50 <= len(desc) <= 170:
        fail(f"{rel}: meta description length {len(desc)}")
    if p.canonical != url:
        fail(f"{rel}: canonical {p.canonical!r}")
    for key in ("og:title", "og:description", "og:url", "twitter:card", "twitter:title", "twitter:description"):
        if not p.meta.get(key):
            fail(f"{rel}: missing {key}")
    if not p.ld:
        fail(f"{rel}: no JSON-LD")
    for blob in p.ld:
        try:
            json.loads(blob)
        except json.JSONDecodeError as e:
            fail(f"{rel}: JSON-LD {e}")
    if url not in sitemap:
        fail(f"sitemap missing {url}")
    if re.search("[\u2013\u2014]", " ".join(p.text)):
        fail(f"{rel}: em or en dash in page copy")


def parse_robots(text):
    """Return groups of {agents, rules}. A rule is (allow|disallow, pattern)."""
    groups = []
    current = None
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line or ":" not in line:
            continue
        key, value = line.split(":", 1)
        key = key.strip().lower()
        value = value.strip()
        if key == "user-agent":
            if current is None or current["rules"]:
                current = {"agents": [], "rules": []}
                groups.append(current)
            current["agents"].append(value)
        elif key in ("allow", "disallow") and current is not None:
            current["rules"].append((key, value))
    return groups


def rule_matches(pattern, path):
    """Google/RFC 9309 path match: * is a wildcard, $ anchors the end."""
    if pattern == "":
        return False
    end = pattern.endswith("$")
    body = pattern[:-1] if end else pattern
    expr = "^" + "".join(".*" if ch == "*" else re.escape(ch) for ch in body)
    if end:
        expr += "$"
    return re.search(expr, path) is not None


def groups_for(groups, agent):
    """Groups whose user-agent equals this product token, else the * group."""
    agent_l = agent.lower()
    if agent_l != "*":
        exact = [g for g in groups if any(a.lower() == agent_l for a in g["agents"])]
        if exact:
            return exact
    return [g for g in groups if any(a.lower() == "*" for a in g["agents"])]


def path_allowed(groups, path):
    """True when the longest matching rule allows the path. No match allows it."""
    best_len = -1
    allowed = True
    for group in groups:
        for kind, pattern in group["rules"]:
            if not rule_matches(pattern, path):
                continue
            length = len(pattern)
            if length > best_len or (length == best_len and kind == "allow"):
                best_len = length
                allowed = kind == "allow"
    return allowed


def sitemap_locs(text):
    return [m.strip() for m in re.findall(r"<loc>\s*([^<]+?)\s*</loc>", text)]


def loc_path(loc):
    parts = urlparse(loc.strip())
    path = parts.path or "/"
    if parts.query:
        return path + "?" + parts.query
    return path


def blocked_sitemap_urls(robots, sitemap, agents=INDEXING_AGENTS):
    """Sitemap URLs a search or AI-search agent would be blocked from fetching.

    A Disallow that applies only to a training crawler is not a hit. Indexing
    agents are *, Googlebot, Bingbot, OAI-SearchBot, Claude-SearchBot, and
    PerplexityBot.
    """
    groups = parse_robots(robots)
    hits = []
    for loc in sitemap_locs(sitemap):
        path = loc_path(loc)
        for agent in agents:
            if not path_allowed(groups_for(groups, agent), path):
                hits.append((loc, agent))
    return hits


def robots_policy_errors(robots):
    errs = []
    for bot in ALLOW_BOTS:
        if f"User-agent: {bot}\nAllow: /\n" not in robots:
            errs.append(f"robots.txt does not allow {bot}")
    for bot in BLOCK_BOTS:
        if f"User-agent: {bot}\nDisallow: /\n" not in robots:
            errs.append(f"robots.txt does not block {bot}")
    if f"Sitemap: {SITEMAP_URL}" not in robots:
        errs.append("robots.txt missing sitemap")
    return errs


def choose_lastmod(git_day, build_day):
    return git_day or build_day


def git_lastmod(path):
    try:
        rel = path.resolve().relative_to(ROOT.resolve()).as_posix()
    except ValueError:
        return None
    try:
        out = subprocess.run(
            ["git", "log", "-1", "--format=%cs", "--", rel],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if out.returncode != 0:
        return None
    day = out.stdout.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        return day
    return None


def build_lastmod(path):
    epoch = os.environ.get("SOURCE_DATE_EPOCH")
    if epoch and epoch.isdigit():
        return datetime.fromtimestamp(int(epoch), timezone.utc).strftime("%Y-%m-%d")
    if path.is_file():
        return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).strftime("%Y-%m-%d")
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def repo_file_for_loc(loc):
    path = loc_path(loc).split("?", 1)[0]
    if path == "/":
        return ROOT / "index.html"
    rel = path.strip("/")
    candidates = [ROOT / rel / "index.html", ROOT / (rel + ".html"), ROOT / rel]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return candidates[0]


def collect_lastmods(sitemap):
    dates = {}
    for loc in sitemap_locs(sitemap):
        path = repo_file_for_loc(loc)
        dates[loc] = choose_lastmod(git_lastmod(path), build_lastmod(path))
    return dates


def sitemap_lastmods(text):
    found = {}
    for block in re.findall(r"<url\b[^>]*>.*?</url>", text, flags=re.S):
        loc_m = re.search(r"<loc>\s*([^<]+?)\s*</loc>", block)
        mod_m = re.search(r"<lastmod>\s*([^<]+?)\s*</lastmod>", block)
        if loc_m:
            found[loc_m.group(1).strip()] = mod_m.group(1).strip() if mod_m else ""
    return found


def stamp_sitemap(text, dates):
    def repl(match):
        block = match.group(0)
        loc_m = re.search(r"<loc>\s*([^<]+?)\s*</loc>", block)
        if not loc_m:
            return block
        loc = loc_m.group(1).strip()
        if loc not in dates:
            return block
        day = dates[loc]
        if re.search(r"<lastmod>\s*[^<]*?\s*</lastmod>", block):
            return re.sub(
                r"(<lastmod>\s*)[^<]*?(\s*</lastmod>)",
                rf"\g<1>{day}\2",
                block,
                count=1,
            )
        return block.replace("</loc>", f"</loc><lastmod>{day}</lastmod>", 1)

    return re.sub(r"<url\b[^>]*>.*?</url>", repl, text, flags=re.S)


def main(argv=None):
    global errors
    errors = []
    if argv is None:
        argv = sys.argv[1:]
    if "--stamp" in argv:
        path = ROOT / "sitemap.xml"
        original = path.read_text()
        updated = stamp_sitemap(original, collect_lastmods(original))
        if updated != original:
            path.write_text(updated)
    raw = (ROOT / "index.html").read_text()
    p = Page()
    p.feed(raw)
    if not p.title.strip():
        fail("missing title")
    desc = p.meta.get("description", "")
    if not 50 <= len(desc) <= 170:
        fail(f"meta description length {len(desc)}")
    if p.canonical != "https://kunjarbhaduri.com/":
        fail(f"canonical {p.canonical!r}")
    for key in ("og:title", "og:description", "og:url", "twitter:card", "twitter:title", "twitter:description"):
        if not p.meta.get(key):
            fail(f"missing {key}")
    visible = re.sub(r"\s+", " ", " ".join(p.text))
    types = set()
    for blob in p.ld:
        try:
            data = json.loads(blob)
        except json.JSONDecodeError as e:
            fail(f"JSON-LD {e}")
            continue
        types.add(data.get("@type"))
        if data.get("@type") == "FAQPage":
            for q in data.get("mainEntity", []):
                name = q.get("name", "")
                ans = q.get("acceptedAnswer", {}).get("text", "")
                if name not in visible or ans not in visible:
                    fail(f"FAQ not visible: {name!r}")
    for need in ("Person", "WebSite", "FAQPage"):
        if need not in types:
            fail(f"missing {need} schema")
    robots = (ROOT / "robots.txt").read_text()
    for msg in robots_policy_errors(robots):
        fail(msg)
    cname_path = ROOT / "CNAME"
    if not cname_path.is_file() or cname_path.read_text().strip() != "kunjarbhaduri.com":
        fail("CNAME must stay and contain kunjarbhaduri.com")
    sitemap = (ROOT / "sitemap.xml").read_text()
    if "https://kunjarbhaduri.com/" not in sitemap:
        fail("sitemap missing home")
    for loc, agent in blocked_sitemap_urls(robots, sitemap):
        fail(f"sitemap URL {loc} matches robots.txt Disallow for {agent}")
    got_lastmods = sitemap_lastmods(sitemap)
    for loc, day in collect_lastmods(sitemap).items():
        got = got_lastmods.get(loc, "")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", got):
            fail(f"sitemap missing lastmod for {loc}")
        elif got != day:
            fail(
                f"sitemap lastmod for {loc} is {got}; git history or the build says {day}. "
                "Run: python3 tools/check_seo.py --stamp"
            )
    for rel, url in EXTRA_PAGES:
        check_extra_page(rel, url, sitemap)
    llms = (ROOT / "llms.txt").read_text()
    full = (ROOT / "llms-full.txt").read_text()
    if "llms-full.txt" not in llms:
        fail("llms.txt does not link llms-full.txt")
    for blob in (llms, full, robots):
        if re.search(r"inwood|75244", blob, re.I):
            fail("crawl file contains the street address")
    if "$40" in full or "140" in full or "+40%" in full:
        fail("llms-full.txt restates a track-record figure")
    if errors:
        print("\n".join(errors))
        return 1
    print(f"all checks passed: {1 + len(EXTRA_PAGES)} pages")
    return 0


if __name__ == "__main__":
    sys.exit(main())
