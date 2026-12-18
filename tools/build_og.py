#!/usr/bin/env python3
"""Build og.svg and og.png (1200x630) from site.config.json. Deterministic, no AI.

The SVG is plain text and shapes. The PNG is a screenshot of that SVG from
headless Chromium (Playwright for Python), which only the author needs
(set OG_CHROME to a Chromium binary to skip the browser download):
  python3 -m pip install playwright && python3 -m playwright install chromium
CI never renders the image. It checks that og.png is 1200x630 and matches the tags.
"""
import html
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
W, H = 1200, 630


def build_svg(cfg):
    doors = [d for d in cfg["doors"] if d.get("enabled")]
    rows = []
    y = 318
    for d in doors:
        rows.append(
            '<rect x="80" y="%d" width="10" height="10" fill="#E2C27A"/>'
            '<text x="106" y="%d" font-family="Helvetica, Arial, sans-serif" font-size="30" font-weight="600" fill="#F4F2EC">%s</text>'
            '<text x="700" y="%d" font-family="Helvetica, Arial, sans-serif" font-size="24" fill="#AEB8C6">%s</text>'
            % (y - 11, y, html.escape(d["name"]), y, html.escape(d["tag"]))
        )
        y += 54
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d" viewBox="0 0 %d %d">'
        '<rect width="%d" height="%d" fill="#0E1A2B"/>'
        '<text x="80" y="130" font-family="Georgia, serif" font-size="76" font-weight="700" fill="#F4F2EC">Kunjar Bhaduri</text>'
        '<text x="80" y="190" font-family="Helvetica, Arial, sans-serif" font-size="27" fill="#D9DEE6">I build and run software and local businesses in Dallas.</text>'
        '<line x1="80" y1="224" x2="1120" y2="224" stroke="#2C3D55" stroke-width="2"/>'
        '<text x="80" y="262" font-family="Helvetica, Arial, sans-serif" font-size="20" letter-spacing="3" font-weight="600" fill="#E2C27A">WHAT I RUN</text>'
        "%s"
        '<text x="80" y="606" font-family="Helvetica, Arial, sans-serif" font-size="30" font-weight="600" fill="#E2C27A">kunjarbhaduri.com</text>'
        "</svg>\n" % (W, H, W, H, W, H, "".join(rows))
    )


def main():
    cfg = json.loads((ROOT / "site.config.json").read_text())
    svg = build_svg(cfg)
    (ROOT / "og.svg").write_text(svg)
    print("wrote og.svg")
    if "--svg-only" in sys.argv:
        return 0
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        exe = os.environ.get('OG_CHROME')
        b = p.chromium.launch(executable_path=exe) if exe else p.chromium.launch()
        pg = b.new_page(viewport={"width": W, "height": H})
        pg.set_content('<body style="margin:0">' + svg + "</body>")
        pg.screenshot(path=str(ROOT / "og.png"), clip={"x": 0, "y": 0, "width": W, "height": H})
        b.close()
    print("wrote og.png")
    return 0


if __name__ == "__main__":
    sys.exit(main())
