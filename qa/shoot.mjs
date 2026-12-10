// Usage: node qa/shoot.mjs <url> <outPrefix> [widths=375,430] [fullPage=1] [setup.js path]
import { webkit } from "playwright";
import { pathToFileURL } from "node:url";
const [url, prefix, widthsArg = "375,430", full = "1", setupPath] = process.argv.slice(2);
const widths = widthsArg.split(",").map(Number);
const setup = setupPath ? (await import(pathToFileURL(setupPath).href)).default : null;
const browser = await webkit.launch();
for (const w of widths) {
  for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: w === 375 ? 667 : 932 }, deviceScaleFactor: 2, colorScheme: scheme, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.addInitScript(() => { try { localStorage.setItem("mike.v7.buddy", JSON.stringify({ buddy: "cap", glp1: null, glp1Schedule: null, introDone: true })); } catch {} });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    if (setup) await setup(page, { w, scheme });
    if (full === "1") {
      const h = await page.evaluate(() => { const e = document.querySelector("[data-scroll-root]"); return e ? e.scrollHeight : document.documentElement.scrollHeight; });
      await page.setViewportSize({ width: w, height: Math.max(h, 600) });
      await page.waitForTimeout(250);
    }
    await page.screenshot({ path: `${prefix}-${w}-${scheme}.png`, fullPage: false });
    await ctx.close();
  }
}
await browser.close();
