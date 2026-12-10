// Today in light and dark, full height, on the seeded day (qa/seed.mjs).
// Usage: BASE=http://127.0.0.1:5173/ node qa/food-icons-batch1/shoot-today.mjs <outPrefix> [width=393]
import { webkit } from "playwright";
import { seed } from "../seed.mjs";
const [prefix, widthArg = "393"] = process.argv.slice(2);
const BASE = process.env.BASE || "http://127.0.0.1:5173/";
const w = Number(widthArg);
const browser = await webkit.launch();
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 852 }, deviceScaleFactor: 2, colorScheme: scheme, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.route(/posthog/, (r) => r.abort());
  await page.route("**/api/grants", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ grants: [] }) }));
  await seed(page, {});
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const hide = page.getByRole("button", { name: "Hide Get started" });
  if (await hide.count()) { await hide.click(); await page.waitForTimeout(500); }
  const h = await page.evaluate(() => { const e = document.querySelector("[data-scroll-root]"); return e ? e.scrollHeight : document.documentElement.scrollHeight; });
  await page.setViewportSize({ width: w, height: Number(process.env.H || 1700) });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${prefix}-${scheme}.png` });
  await ctx.close();
}
await browser.close();
