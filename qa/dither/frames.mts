/** Frame rate with the weight chart open, motion on, one page at a time in alternating order: node qa/dither/frames.mts [webkit|chrome] [baseUrl]
 *  Compares each variant with today's app ("now"). Only the difference matters: a desktop browser is not an iPhone. */
import { chromium, devices, webkit } from "@playwright/test";
import { openMike } from "../../tests/e2e/trainTrendsSeed.ts";
const [engine = "webkit", baseURL = "http://localhost:5394"] = process.argv.slice(2);
const browser = await (engine === "webkit" ? webkit.launch() : chromium.launch({ channel: "chrome" }));
for (const variant of ["now", "a", "b", "c", "a", "now"]) {
  const context = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, baseURL, colorScheme: "dark" }), page = await context.newPage();
  page.setDefaultTimeout(8_000);
  try {
    await page.addInitScript(v => { sessionStorage.setItem("mike:dither-preview", v); sessionStorage.setItem("mike:dither-preview:bare", "1"); }, variant);
    await openMike(page, {});
    const tap = (selector: string) => page.locator(selector).first().evaluate((node: HTMLElement) => node.click());
    const rate = () => page.evaluate(() => new Promise<number>(done => {
      let n = 0; const start = performance.now();
      const frame = () => { const t = performance.now() - start; if (t < 1200) { n++; requestAnimationFrame(frame); } else done(Math.round(n / t * 10_000) / 10); };
      requestAnimationFrame(frame);
    }));
    await tap('[data-testid="nav-tab-nutrients"]'); await page.waitForTimeout(500); const trends = await rate();
    await tap('[data-testid="charts-card-weight"]'); await page.locator(".trends-plot").first().waitFor({ state: "attached" });
    const opening = await rate(); await page.waitForTimeout(500); const rest = await rate();
    console.log(`${variant.padEnd(3)} frames/s: Trends ${trends}, chart opening ${opening}, chart at rest ${rest}`);
  } catch (error) { console.log(variant, String(error).slice(0, 160)); } finally { await context.close(); }
}
await browser.close();
