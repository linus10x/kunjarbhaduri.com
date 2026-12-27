# kunjarbhaduri.com

Static site served by Cloudflare Pages.

## Keep `CNAME`

`CNAME` is a leftover GitHub Pages file. It contains one line, `kunjarbhaduri.com`. Cloudflare Pages serves the site and does not read this file to attach the custom domain. Do not delete it. It is kept on purpose so the canonical hostname stays in the repo. `tools/check_seo.py` fails if the file is missing or the hostname changes.

## Crawl files

`python3 tools/check_seo.py` checks the pages, `robots.txt`, and `sitemap.xml`. Each sitemap `lastmod` is the git commit date of that page, or the build date when the page has no git history (`SOURCE_DATE_EPOCH`, otherwise the file mtime). Refresh the dates with `python3 tools/check_seo.py --stamp`.

## Removed page

/work-with-me/ was removed. The root _redirects file sends /work-with-me, /work-with-me/ and anything under it to /#contact with a 301.

## Not found page

404.html must stay at the root. Without it, Cloudflare Pages serves index.html with a 200 for every unknown path (a soft 404). Do not add a /* rule to _redirects. tests/site_checks.mjs fails if either happens.

## Home page doors and checks

site.config.json lists the doors, the Latest items and the profile links. Run "python3 tools/build_site.py" to write them into the generated regions of index.html (doors, latest, and two JSON-LD blocks). It also writes .well-known/agent.json, the site's own description for AI agents: "agent" in the config picks which doors it lists, and each entry reuses that door's own text. A door with "enabled": false, such as Material Stakes, stays out of the page until it is switched on. The Substack feed hook is off by default and only runs at build time.

"python3 tools/build_og.py" rebuilds og.svg and og.png (1200x630) from the same config.

CI (site-checks) runs "python3 tools/build_site.py --check", "node tests/site_checks.mjs" (links, dashes, banned terms, JSON-LD, og image, data-event names) and html-validate. Use "node tests/site_checks.mjs --offline" to skip the external link requests.
