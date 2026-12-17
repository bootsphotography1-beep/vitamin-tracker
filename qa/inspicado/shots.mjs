// node qa/inspicado/shots.mjs <outDir> [scenarios]  — 402x874 web screenshots of the Inspicado screens, light + dark.
// BASE defaults to http://127.0.0.1:5175/
import { webkit } from "playwright";
import { seed } from "../seed.mjs";
const [outDir = "qa/inspicado/out", only = "search,detail"] = process.argv.slice(2);
const BASE = process.env.BASE || "http://127.0.0.1:5175/";
async function openSearch(page) {
  await page.getByTestId("ms-add-button").click();
  await page.waitForTimeout(700);
  if (!(await page.locator("#food-search").count())) { await page.getByTestId("ql-search-door").click(); }
  await page.waitForSelector("#food-search");
  await page.waitForTimeout(600);
  await page.locator("#food-search").click();
  await page.keyboard.type("greek yogurt", { delay: 20 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.waitForTimeout(500);
}
const scenarios = {
  async today(page) { await page.waitForSelector('[data-testid="score-page-ring"]'); await page.waitForTimeout(1200); },
  async search(page) { await openSearch(page); },
  async detail(page) {
    await openSearch(page);
    await page.locator(".search-result").first().click();
    await page.waitForSelector('[data-testid="portion"]');
    await page.waitForTimeout(1200);
  },
};
const browser = await webkit.launch();
for (const name of only.split(",")) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: scheme, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log("pageerror", name, scheme, e.message));
    await seed(page, { hour: 9, minute: 41 });
    await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"grants":[]}' }));
    await page.goto(BASE);
    await page.waitForTimeout(1500);
    try { await scenarios[name](page); } catch (e) { console.log("scenario failed", name, scheme, e.message); }
    await page.screenshot({ path: `${outDir}/${name}-${scheme}.png` });
    await ctx.close();
  }
}
await browser.close();
