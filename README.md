# kunjarbhaduri.com

Static site served by Cloudflare Pages.

## Keep `CNAME`

`CNAME` is a leftover GitHub Pages file. It contains one line, `kunjarbhaduri.com`. Cloudflare Pages serves the site and does not read this file to attach the custom domain. Do not delete it. It is kept on purpose so the canonical hostname stays in the repo. `tools/check_seo.py` fails if the file is missing or the hostname changes.

## Crawl files

`python3 tools/check_seo.py` checks the pages, `robots.txt`, and `sitemap.xml`. Each sitemap `lastmod` is the git commit date of that page, or the build date when the page has no git history (`SOURCE_DATE_EPOCH`, otherwise the file mtime). Refresh the dates with `python3 tools/check_seo.py --stamp`.
