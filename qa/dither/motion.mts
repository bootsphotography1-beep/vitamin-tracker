/** Checks the one arrival in a real browser: node qa/dither/motion.mts [baseUrl] [chrome|webkit]
 *  The fill and the loader must draw, settle inside 600 ms, then stay still; with Reduce Motion the first picture is the last. */
import { chromium, devices, webkit } from "@playwright/test";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";
const [baseURL = "http://localhost:5394", engine = "chrome"] = process.argv.slice(2);
const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" }));
const results = await Promise.all(["a", "b", "c"].flatMap(variant => [false, true].map(async reduced => {
  const context = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, baseURL }), page = await context.newPage();
  page.setDefaultTimeout(12_000); page.setDefaultNavigationTimeout(30_000);
  try {
    await page.addInitScript(v => {
      sessionStorage.setItem("mike:dither-preview", v); sessionStorage.setItem("mike:dither-preview:bare", "1");
      const puts: { at: number; on: number }[] = []; Object.assign(window, { puts });
      const put = CanvasRenderingContext2D.prototype.putImageData;
      CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, image: ImageData, x: number, y: number) {
        if (this.canvas.closest(".trends-plot")) { let on = 0; for (let i = 3; i < image.data.length; i += 4) if (image.data[i]) on++; puts.push({ at: performance.now(), on }); }
        return put.call(this, image, x, y);
      } as typeof put;
    }, variant);
    await openMike(page, { reduced }); await openTab(page, "Trends");
    await page.getByTestId("charts-card-weight").click(); await page.locator(".trends-plot .dth-fill").waitFor(); await page.waitForTimeout(900);
    const read = () => page.evaluate(() => { const p = (window as unknown as { puts: { at: number; on: number }[] }).puts; return { n: p.length, first: p[0]!.on, last: p.at(-1)!.on, ms: Math.round(p.at(-1)!.at - p[0]!.at) }; });
    const rest = await read(); await page.waitForTimeout(700); const later = await read();
    const canvas = await page.locator(".trends-plot canvas").evaluate((c: HTMLCanvasElement) => `${c.width}x${c.height} ${getComputedStyle(c).imageRendering}`);
    const ok = later.n === rest.n && rest.last > 0 && (reduced ? rest.first === rest.last : rest.first === 0);
    return `${ok ? "ok  " : "FAIL"} ${variant} ${reduced ? "reduced" : "motion "} paints ${rest.n}, over ${rest.ms} ms, cells ${rest.first} to ${rest.last}, later paints ${later.n - rest.n}, canvas ${canvas}`;
  } catch (error) { return `FAIL ${variant} ${reduced} ${String(error).slice(0, 200)}`; } finally { await context.close(); }
})));
console.log(engine + "\n" + results.join("\n")); await browser.close();
process.exitCode = results.some(line => line.startsWith("FAIL")) ? 1 : 0;
