/** Checks the one arrival in a real browser: node qa/dither/motion.mts [baseUrl]
 *  The weight fill and the search's rows must draw once and then stay still; with Reduce Motion the first picture is the last. */
import { chromium, devices } from "@playwright/test";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";
const [baseURL = "http://localhost:5394"] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chrome" });
const results = await Promise.all(["chart", "search"].flatMap(surface => [false, true].map(async reduced => {
  const context = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, baseURL }), page = await context.newPage();
  page.setDefaultTimeout(12_000); page.setDefaultNavigationTimeout(30_000);
  try {
    await page.addInitScript(() => {
      const puts: { at: number; on: number }[] = []; Object.assign(window, { puts });
      const put = CanvasRenderingContext2D.prototype.putImageData;
      // One canvas is enough: the fill, or the first row's picture.
      let first: HTMLCanvasElement | undefined;
      CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, image: ImageData, x: number, y: number) {
        if (this.canvas.closest(".dth-fill, .dth-rows") && (first ??= this.canvas) === this.canvas) { let on = 0; for (let i = 3; i < image.data.length; i += 4) if (image.data[i]) on++; puts.push({ at: performance.now(), on }); }
        return put.call(this, image, x, y);
      } as typeof put;
    });
    await openMike(page, { reduced });
    if (surface === "chart") { await openTab(page, "Trends"); await page.getByTestId("charts-card-weight").click(); await page.locator(".dth-fill").waitFor(); }
    else {
      await page.route(url => url.hostname !== "localhost", () => undefined);
      await page.getByRole("button", { name: /^Add food to/ }).first().click(); await page.locator("#food-search").fill("zzqxwv bar"); await page.locator(".dth-rows").waitFor();
    }
    await page.waitForTimeout(900);
    const read = () => page.evaluate(() => { const p = (window as unknown as { puts: { at: number; on: number }[] }).puts; return { n: p.length, first: p[0]!.on, last: p.at(-1)!.on, ms: Math.round(p.at(-1)!.at - p[0]!.at) }; });
    const rest = await read(); await page.waitForTimeout(700); const later = await read();
    const ok = later.n === rest.n && rest.last > 0 && (reduced ? rest.first === rest.last : rest.first === 0);
    return `${ok ? "ok  " : "FAIL"} ${surface} ${reduced ? "reduced" : "motion "} paints ${rest.n}, over ${rest.ms} ms, cells ${rest.first} to ${rest.last}, later paints ${later.n - rest.n}`;
  } catch (error) { return `FAIL ${surface} ${reduced} ${String(error).slice(0, 200)}`; } finally { await page.unrouteAll({ behavior: "ignoreErrors" }); await context.close(); }
})));
console.log(results.join("\n"));
// Not browser.close(): it waits for the search requests that never answer.
process.exit(results.some(line => line.startsWith("FAIL")) ? 1 : 0);
