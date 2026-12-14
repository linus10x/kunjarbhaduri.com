#!/usr/bin/env python3
"""Render the generated regions of index.html from site.config.json.

Regions are wrapped in <!-- build:NAME --> ... <!-- /build:NAME -->:
  doors      the door buttons (enabled doors only)
  latest     the Latest list (config items, plus Substack issues when enabled)
  ld-person  Person JSON-LD, sameAs = profiles + enabled door URLs
  ld-doors   ItemList of WebSite entries for the enabled doors

  python3 tools/build_site.py          rewrite index.html
  python3 tools/build_site.py --check  exit 1 if index.html is stale

No network access unless latest.substack_rss.enabled is true, and then only at build time.
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EVENT_RX = re.compile(r"^[a-z0-9_]{1,48}$")
EMAIL = "kunjar@northtexascapitalinvestments.com"


def esc(s):
    return html.escape(s, quote=True)


def enabled_doors(cfg):
    return [d for d in cfg["doors"] if d.get("enabled")]


def render_doors(cfg):
    out = ['<ul class="doors">']
    for d in enabled_doors(cfg):
        assert EVENT_RX.match(d["event"]), d["event"]
        out.append(
            '  <li><a class="door" href="%s" data-event="%s"><span class="door-name">%s</span>'
            '<span class="door-purpose">%s</span></a></li>'
            % (esc(d["url"]), esc(d["event"]), esc(d["name"]), esc(d["purpose"]))
        )
    out.append("</ul>")
    return "\n".join(out)


def fetch_substack(feed, limit):
    import urllib.request
    import xml.etree.ElementTree as ET

    req = urllib.request.Request(feed, headers={"User-Agent": "kunjarbhaduri-build/1"})
    with urllib.request.urlopen(req, timeout=20) as r:
        root = ET.fromstring(r.read())
    items = []
    for it in root.iter("item"):
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        if title and link:
            items.append({"title": title, "url": link, "note": "From Material Stakes."})
        if len(items) >= limit:
            break
    return items


def latest_items(cfg):
    lat = cfg["latest"]
    items = []
    rss = lat.get("substack_rss", {})
    if rss.get("enabled"):
        for n, it in enumerate(fetch_substack(rss["feed"], int(rss.get("max_items", 3))), 1):
            it["event"] = "latest_substack_%d" % n
            items.append(it)
    return items + lat["items"]


def render_latest(cfg):
    out = ['<ul class="latest">']
    for it in latest_items(cfg):
        assert EVENT_RX.match(it["event"]), it["event"]
        out.append(
            '  <li><a href="%s" data-event="%s"><strong>%s</strong><span>%s</span></a></li>'
            % (esc(it["url"]), esc(it["event"]), esc(it["title"]), esc(it["note"]))
        )
    out.append("</ul>")
    return "\n".join(out)


def ld(obj):
    return '<script type="application/ld+json">\n%s\n</script>' % json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def render_person(cfg):
    same = list(cfg["profiles"]) + [d["url"] for d in enabled_doors(cfg)]
    return ld({
        "@context": "https://schema.org",
        "@type": "Person",
        "name": "Kunjar Bhaduri",
        "url": cfg["site"],
        "email": EMAIL,
        "sameAs": same,
        "description": "Builds and runs software and local businesses in Dallas, Texas, and leads technology work for PE-backed companies.",
    })


def render_itemlist(cfg):
    items = []
    for n, d in enumerate(enabled_doors(cfg), 1):
        items.append({
            "@type": "ListItem",
            "position": n,
            "item": {"@type": "WebSite", "name": d["name"], "url": d["url"], "description": d["purpose"]},
        })
    return ld({
        "@context": "https://schema.org",
        "@type": "ItemList",
        "name": "Sites Kunjar Bhaduri runs",
        "itemListElement": items,
    })


RENDERERS = {
    "doors": render_doors,
    "latest": render_latest,
    "ld-person": render_person,
    "ld-doors": render_itemlist,
}


def render(text, cfg):
    for name, fn in RENDERERS.items():
        rx = re.compile(r"(<!-- build:%s -->)\n.*?\n(<!-- /build:%s -->)" % (re.escape(name), re.escape(name)), re.S)
        if not rx.search(text):
            raise SystemExit("missing build region: " + name)
        body = fn(cfg)
        text = rx.sub(lambda m: m.group(1) + "\n" + body + "\n" + m.group(2), text, count=1)
    return text


def main(argv):
    cfg = json.loads((ROOT / "site.config.json").read_text())
    path = ROOT / "index.html"
    current = path.read_text()
    new = render(current, cfg)
    if "--check" in argv:
        if new != current:
            print("index.html is stale. Run: python3 tools/build_site.py")
            return 1
        print("index.html matches site.config.json")
        return 0
    if new != current:
        path.write_text(new)
        print("index.html updated")
    else:
        print("index.html already current")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
