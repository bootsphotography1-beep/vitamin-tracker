/** Phone screenshots of the three dither directions and of what ships now, light and dark, on made-up local data.
 *
 *  1. npx vite build --mode dither-preview --outDir <tmp>
 *  2. npx vite preview --outDir <tmp> --port 5394
 *  3. node qa/dither/capture.mts <outDir> [variants=now,a,b,c] [themes=dark,light] [surfaces=empty,chart,loader] [baseUrl]
 *
 *  Every combination is its own page, six at a time. A wrong selector fails after nine seconds. */
import { mkdirSync } from "node:fs";
import { chromium, devices, type Page } from "@playwright/test";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";

const [out = "test-results/dither", variants = "now,a,b,c", themes = "dark,light", surfaces = "empty,chart,loader", baseURL = "http://localhost:5394"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SURFACES: Record<string, (page: Page, dark: boolean) => Promise<void>> = {
  empty: async (page, dark) => { await openMike(page, { dark, empty: true }); await openTab(page, "Train"); await page.getByText("Start workout").first().click(); await page.getByTestId("workout-add-exercise").waitFor(); },
  chart: async (page, dark) => { await openMike(page, { dark }); await openTab(page, "Trends"); await page.getByTestId("charts-card-weight").click(); await page.locator(".trends-plot .sl").waitFor(); },
  lifts: async (page, dark) => { await openMike(page, { dark }); await openTab(page, "Trends"); await page.getByTestId("trends-lifts").click(); await page.locator(".tr-big-line .sl").waitFor(); },
  // The online databases never answer, so the wait stays on screen.
  loader: async (page, dark) => {
    await openMike(page, { dark });
    await page.route(url => url.hostname !== "localhost", () => undefined);
    await page.getByRole("button", { name: /^Add food to/ }).first().click();
    await page.locator("#food-search").fill("zzqxwv bar");
    await page.getByTestId("search-pending").waitFor();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  },
};
const jobs = surfaces.split(",").flatMap(surface => themes.split(",").flatMap(theme => variants.split(",").map(variant => ({ surface, theme, variant }))));
const browser = await chromium.launch({ channel: "chrome" });
let failed = 0;
const queue = [...jobs];
await Promise.all(Array.from({ length: Math.min(6, jobs.length) }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { surface, theme, variant } = job, context = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, baseURL });
    const page = await context.newPage(), problems: string[] = [];
    page.setDefaultTimeout(9000); page.setDefaultNavigationTimeout(20_000);
    page.on("pageerror", error => problems.push(String(error).slice(0, 300)));
    try {
      await page.addInitScript(v => { sessionStorage.setItem("mike:dither-preview", v); sessionStorage.setItem("mike:dither-preview:bare", "1"); }, variant);
      await SURFACES[surface]!(page, theme === "dark");
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${out}/${surface}_${variant}_${theme}.png` });
    } catch (error) { problems.push(String(error).slice(0, 400)); await page.screenshot({ path: `${out}/FAILED_${surface}_${variant}_${theme}.png` }).catch(() => undefined); }
    if (problems.length) { failed++; console.error(`PROBLEM ${surface} ${variant} ${theme}: ${problems.join(" | ")}`); }
    await context.close();
  }
}));
await browser.close();
console.log(`${jobs.length - failed} of ${jobs.length} captured cleanly`);
process.exitCode = failed ? 1 : 0;
