// Deterministic offline checks for the staged guide page.
// Run: node tests/guide_checks.mjs
// Exits 0 when every check passes, 1 otherwise. No network access.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const pagePath = join(here, "..", "src", "pages", "finding-and-documenting-a-repetitive-process.html");
const html = readFileSync(pagePath, "utf8");

let failures = 0;
function check(name, ok) {
  if (ok) {
    console.log("PASS " + name);
  } else {
    failures += 1;
    console.log("FAIL " + name);
  }
}

check("has canonical link to the guide URL",
  html.includes('<link rel="canonical" href="https://kunjarbhaduri.com/guides/finding-and-documenting-a-repetitive-process/">'));
check("has a visual (inline svg figure)",
  /<figure>[\s\S]*<svg[\s\S]*<\/figure>/.test(html));
check("visual has accessible text (role img and aria-label)",
  html.includes('role="img"') && html.includes("aria-label="));
check("visual has an svg title element", html.includes("<title>Spot, measure, document, review</title>"));
check("links to the Workflow Rescue Pilot page",
  html.includes("https://northtexascapitalinvestments.com/workflow-rescue/"));
check("links to the 1099 checker page",
  html.includes("https://northtexascapitalinvestments.com/1099-checker/"));
check("links to the 1099 kit page",
  html.includes("https://northtexascapitalinvestments.com/1099-kit/"));
check("has a year-end contractor records section",
  html.includes("Year-end contractor records"));
check("states kit is record preparation, not filing or tax advice",
  html.includes("not filing or tax advice"));
check("no em dash or en dash characters",
  !html.includes("\u2014") && !html.includes("\u2013"));
check("no property business promotion (no readyestates or foreclosure links)",
  !/readyestates|foreclosureprevention/i.test(html));
check("no LinkedIn link", !/linkedin/i.test(html));
check("no redirects, CNAME or work-with-me routing references",
  !/_redirects|CNAME|work-with-me/.test(html));
check("has a meta description", html.includes('<meta name="description"'));
check("sitemap entry lists the guide URL",
  readFileSync(join(here, "..", "discovery", "sitemap-entry.xml"), "utf8")
    .includes("https://kunjarbhaduri.com/guides/finding-and-documenting-a-repetitive-process/"));

if (failures > 0) {
  console.error(failures + " check(s) failed");
  process.exit(1);
}
console.log("All guide checks passed");
