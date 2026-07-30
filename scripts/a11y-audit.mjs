/**
 * Accessibility audit — axe-core against the running dev server.
 *
 * Tags are wcag2a + wcag2aa, which is exactly the standard the Israeli
 * regulations point at (ת"י 5568 is built on WCAG 2.0 level AA).
 */
import puppeteer from "puppeteer-core";
import fs from "node:fs";
import path from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE = "http://localhost:3000";
const PAGES = ["/", "/accessibility", "/terms", "/privacy", "/login", "/signup"];

const axeSource = fs.readFileSync(
  path.join(process.cwd(), "node_modules/axe-core/axe.min.js"),
  "utf8",
);

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

const summary = [];

for (const route of PAGES) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  try {
    await page.goto(BASE + route, { waitUntil: "networkidle2", timeout: 60000 });
    await page.evaluate(axeSource);
    const results = await page.evaluate(async () => {
      // eslint-disable-next-line no-undef
      return await axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
        resultTypes: ["violations"],
      });
    });

    const violations = results.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      count: v.nodes.length,
      sample: v.nodes[0]?.target?.join(" ") ?? "",
      snippet: (v.nodes[0]?.html ?? "").slice(0, 120),
    }));
    summary.push({ route, violations });

    console.log(`\n=== ${route} ===`);
    if (!violations.length) {
      console.log("  ✔ no WCAG 2.0 A/AA violations");
    } else {
      for (const v of violations) {
        console.log(`  [${v.impact}] ${v.id} x${v.count} — ${v.help}`);
        console.log(`      at: ${v.sample}`);
        console.log(`      ${v.snippet}`);
      }
    }
  } catch (err) {
    console.log(`\n=== ${route} ===\n  ERROR: ${err.message}`);
    summary.push({ route, error: err.message });
  }
  await page.close();
}

await browser.close();

const total = summary.reduce((n, s) => n + (s.violations?.length ?? 0), 0);
const nodes = summary.reduce(
  (n, s) => n + (s.violations ?? []).reduce((m, v) => m + v.count, 0),
  0,
);
console.log(`\n──────────\nTOTAL: ${total} distinct issues across ${nodes} elements`);
