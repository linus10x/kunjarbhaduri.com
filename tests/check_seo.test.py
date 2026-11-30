# Run: python3 tests/check_seo.test.py
import os
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import check_seo

HOME = "https://kunjarbhaduri.com/"
WORK = "https://kunjarbhaduri.com/work-with-me/"
SITEMAP = (
    "<urlset>"
    f"<url><loc>{HOME}</loc></url>"
    f"<url><loc>{WORK}</loc></url>"
    "</urlset>"
)


def hits(robots, sitemap=SITEMAP):
    return check_seo.blocked_sitemap_urls(robots, sitemap)


class SitemapRobotsGuardTests(unittest.TestCase):
    def test_sitemap_url_matching_disallow_fails(self):
        robots = "User-agent: *\nDisallow: /work-with-me\n"
        blocked = hits(robots)
        self.assertIn((WORK, "*"), blocked)
        self.assertIn((WORK, "Googlebot"), blocked)
        self.assertNotIn((HOME, "*"), blocked)

    def test_root_disallow_blocks_every_sitemap_url(self):
        robots = "User-agent: *\nDisallow: /\n"
        blocked = {(loc, agent) for loc, agent in hits(robots)}
        for loc in (HOME, WORK):
            for agent in check_seo.INDEXING_AGENTS:
                self.assertIn((loc, agent), blocked)

    def test_training_bot_disallow_does_not_block_indexing(self):
        robots = (
            "User-agent: *\nAllow: /\n\n"
            "User-agent: GPTBot\nDisallow: /\n\n"
            "User-agent: Google-Extended\nDisallow: /\n\n"
            "User-agent: CCBot\nDisallow: /\n\n"
            "User-agent: ClaudeBot\nDisallow: /\n\n"
            "User-agent: Applebot-Extended\nDisallow: /\n"
        )
        self.assertEqual(hits(robots), [])

    def test_indexing_bot_disallow_fails_even_when_star_allows(self):
        robots = "User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /\n"
        blocked = hits(robots)
        self.assertIn((HOME, "Googlebot"), blocked)
        self.assertNotIn((HOME, "*"), blocked)
        self.assertNotIn((HOME, "Bingbot"), blocked)

    def test_longer_allow_overrides_shorter_disallow(self):
        robots = "User-agent: *\nDisallow: /\nAllow: /work-with-me/\n"
        blocked = hits(robots)
        self.assertIn((HOME, "*"), blocked)
        self.assertNotIn((WORK, "*"), blocked)

    def test_same_length_allow_wins(self):
        robots = "User-agent: *\nDisallow: /work-with-me/\nAllow: /work-with-me/\n"
        self.assertNotIn((WORK, "*"), hits(robots))

    def test_end_anchored_wildcard(self):
        robots = "User-agent: *\nDisallow: /*.pdf$\n"
        sitemap = (
            "<urlset>"
            "<url><loc>https://kunjarbhaduri.com/files/a.pdf</loc></url>"
            f"<url><loc>{WORK}</loc></url>"
            "</urlset>"
        )
        blocked = hits(robots, sitemap)
        self.assertIn(("https://kunjarbhaduri.com/files/a.pdf", "*"), blocked)
        self.assertNotIn((WORK, "*"), blocked)

    def test_published_sitemap_is_not_disallowed(self):
        robots = (check_seo.ROOT / "robots.txt").read_text()
        sitemap = (check_seo.ROOT / "sitemap.xml").read_text()
        self.assertEqual(check_seo.robots_policy_errors(robots), [])
        self.assertEqual(check_seo.blocked_sitemap_urls(robots, sitemap), [])

    def test_cname_is_kept(self):
        self.assertEqual((check_seo.ROOT / "CNAME").read_text().strip(), "kunjarbhaduri.com")


class LastmodTests(unittest.TestCase):
    def test_git_history_preferred_over_build_date(self):
        self.assertEqual(check_seo.choose_lastmod("2026-11-24", "2026-11-30"), "2026-11-24")
        self.assertEqual(check_seo.choose_lastmod(None, "2026-11-30"), "2026-11-30")

    def test_stamp_inserts_and_replaces_lastmod(self):
        inserted = check_seo.stamp_sitemap(
            f"<urlset>\n  <url><loc>{HOME}</loc></url>\n</urlset>\n",
            {HOME: "2026-11-24"},
        )
        self.assertIn(f"<loc>{HOME}</loc><lastmod>2026-11-24</lastmod>", inserted)
        replaced = check_seo.stamp_sitemap(
            f"<url><loc>{HOME}</loc><lastmod>2026-11-07</lastmod></url>",
            {HOME: "2026-11-24"},
        )
        self.assertIn("<lastmod>2026-11-24</lastmod>", replaced)
        self.assertNotIn("2026-11-07", replaced)

    def test_build_date_uses_source_date_epoch(self):
        old = os.environ.get("SOURCE_DATE_EPOCH")
        os.environ["SOURCE_DATE_EPOCH"] = "0"
        try:
            self.assertEqual(check_seo.build_lastmod(check_seo.ROOT / "index.html"), "1970-01-01")
        finally:
            if old is None:
                os.environ.pop("SOURCE_DATE_EPOCH", None)
            else:
                os.environ["SOURCE_DATE_EPOCH"] = old

    def test_published_lastmod_matches_git_or_build(self):
        sitemap = (check_seo.ROOT / "sitemap.xml").read_text()
        self.assertEqual(check_seo.sitemap_lastmods(sitemap), check_seo.collect_lastmods(sitemap))
        for loc, day in check_seo.sitemap_lastmods(sitemap).items():
            self.assertRegex(day, r"^\d{4}-\d{2}-\d{2}$")
            path = check_seo.repo_file_for_loc(loc)
            rel = path.relative_to(check_seo.ROOT).as_posix()
            git_day = subprocess.check_output(
                ["git", "log", "-1", "--format=%cs", "--", rel],
                cwd=check_seo.ROOT,
                text=True,
            ).strip()
            self.assertEqual(day, git_day)


if __name__ == "__main__":
    unittest.main()
