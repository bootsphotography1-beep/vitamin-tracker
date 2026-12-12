// Today in light and dark, full height, on the seeded day (qa/seed.mjs). Also prints the scroll height in points
// and where the Meals heading sits against the fold on an iPhone 16 (393 x 852).
// Usage: BASE=http://127.0.0.1:5173/ node qa/food-icons-batch1/shoot-today.mjs <outPrefix> [width=393]
import { webkit } from "playwright";
import { seed } from "../seed.mjs";
const [prefix, widthArg = "393"] = process.argv.slice(2);
const BASE = process.env.BASE || "http://127.0.0.1:5173/";
const w = Number(widthArg);
const FOLD = 852;
const browser = await webkit.launch();
const report = {};
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: FOLD }, deviceScaleFactor: 2, colorScheme: scheme, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.route(/posthog/, (r) => r.abort());
  await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ grants: [] }) }));
  await seed(page, {});
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (await hide.count()) { await hide.click(); await page.waitForTimeout(500); }
  const m = await page.evaluate(() => {
    const stack = document.querySelector('[data-testid="today-screen"]');
    const heading = [...document.querySelectorAll("h2")].find((h) => /^Meals$/.test(h.textContent.trim()));
    const top = stack ? stack.getBoundingClientRect().top + window.scrollY : 0;
    let scroller = stack;
    while (scroller && scroller !== document.documentElement) {
      const o = getComputedStyle(scroller).overflowY;
      if ((o === "auto" || o === "scroll") && scroller.scrollHeight > scroller.clientHeight) break;
      scroller = scroller.parentElement;
    }
    const content = stack ? stack.getBoundingClientRect().height : 0;
    const mealsTop = heading ? heading.getBoundingClientRect().top : null;
    const firstAdd = document.querySelector(".mike-meal-add")?.getBoundingClientRect().bottom ?? null;
    return { contentHeight: Math.round(content), scrollerHeight: scroller ? scroller.scrollHeight : null, mealsTop: mealsTop && Math.round(mealsTop), firstMealAddBottom: firstAdd && Math.round(firstAdd), stackTop: Math.round(top) };
  });
  report[scheme] = m;
  await page.setViewportSize({ width: w, height: Math.max(FOLD, Math.min(m.contentHeight + 220, 3400)) });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${prefix}-${scheme}.png` });
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify({ prefix, report }));
