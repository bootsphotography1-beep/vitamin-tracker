// node qa/inspicado/probe-detail.mjs — layout boxes of the phone food detail footer.
import { webkit } from "playwright";
import { seed } from "../seed.mjs";
const BASE = process.env.BASE || "http://127.0.0.1:5175/";
const browser = await webkit.launch();
const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await seed(page, { hour: 9, minute: 41 });
await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"grants":[]}' }));
await page.goto(BASE);
await page.waitForTimeout(1500);
await page.getByTestId("ms-add-button").click();
await page.waitForTimeout(700);
if (!(await page.locator("#food-search").count())) await page.getByTestId("ql-search-door").click();
await page.locator("#food-search").fill("greek yogurt");
await page.waitForTimeout(2500);
await page.locator(".search-result").first().click();
await page.waitForSelector('[data-testid="portion"]');
await page.waitForTimeout(1000);
console.log(JSON.stringify(await page.evaluate(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; };
  return ["footer", ".mike-add-sheet-footer", ".portion-commit-lane", ".portion-commit-lane .btn", ".ins-detail-name"].map((s) => {
    const el = document.querySelector(s); if (!el) return s + " none";
    const cs = getComputedStyle(el); return `${s} ${r(el)} pad=${cs.paddingLeft}/${cs.paddingRight} mw=${cs.maxWidth} w=${cs.width}`;
  });
}), null, 1));
await browser.close();
