/** Phone screenshots of Mike's dither, light and dark, on made-up local data, plus two checks of the workout picture:
 *  it never changes while the screen is open, and opening the workout again rolls a new one.
 *
 *  1. npx vite build --outDir <tmp>
 *  2. npx vite preview --outDir <tmp> --port 5394
 *  3. node qa/dither/capture.mts <outDir> [surfaces=workout,chart,lifts,search] [baseUrl] */
import { mkdirSync } from "node:fs";
import { chromium, devices, type Page } from "@playwright/test";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";

const [out = "test-results/dither", surfaces = "workout,chart,lifts,search", baseURL = "http://localhost:5394"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const PICTURES = ["dumbbell", "kettlebell", "barbell"];

type Shot = (name: string) => Promise<unknown>;
const SURFACES: Record<string, (page: Page, dark: boolean, shot: Shot) => Promise<string | void>> = {
  workout: async (page, dark, shot) => {
    await openMike(page, { dark, empty: true });
    await openTab(page, "Train");
    await page.getByText("Start workout").first().click();
    const blank = page.getByTestId("workout-blank"), seen: string[] = [], picture = async () => (await blank.getAttribute("data-picture"))!;
    while (PICTURES.some(id => !seen.includes(id)) && seen.length < 30) {
      await blank.waitFor();
      await page.waitForTimeout(700);
      const now = await picture();
      if (!seen.includes(now)) {
        await shot(`workout_${now}`);
        // The workout's clock draws the logger again twice a second.
        await page.waitForTimeout(1500);
        if (await picture() !== now) throw new Error("the picture changed while the screen was open");
      }
      seen.push(now);
      await page.getByRole("button", { name: "Minimize", exact: true }).click();
      await page.waitForTimeout(600);
      if (await picture() !== now) throw new Error("the picture changed while the screen closed");
      await page.locator(".tr-hub-dock-main").click();
    }
    if (PICTURES.some(id => !seen.includes(id))) throw new Error(`only saw ${seen.join()}`);
    return seen.join(", ");
  },
  chart: async (page, dark, shot) => { await openMike(page, { dark }); await openTab(page, "Trends"); await page.getByTestId("charts-card-weight").click(); await page.locator(".trends-plot .dth-fill").waitFor(); await page.waitForTimeout(900); await shot("chart"); },
  // Another chart on the same line, which keeps its soft fill.
  lifts: async (page, dark, shot) => {
    await openMike(page, { dark }); await openTab(page, "Trends"); await page.getByTestId("trends-lifts").click(); await page.locator(".tr-big-line .sl").waitFor(); await page.waitForTimeout(900); await shot("lifts");
    if (!await page.locator(".tr-big-line .dth-fill canvas").count()) throw new Error("the lifts chart is not dithered");
  },
  // The online databases never answer, so the wait stays on screen.
  search: async (page, dark, shot) => {
    await openMike(page, { dark });
    await page.route(url => url.hostname !== "localhost", () => undefined);
    await page.getByRole("button", { name: /^Add food to/ }).first().click();
    await page.locator("#food-search").fill("zzqxwv bar");
    await page.locator("[data-testid=search-pending] .dth-rows").waitFor();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    // Mike gives up on a silent search after about two seconds, so the page's clock stops once the rows have arrived.
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 600);
    await shot("search");
    if (!await page.locator("[data-testid=search-pending] .dth-rows").isVisible()) throw new Error("the search gave up before the picture was taken");
  },
};
const browser = await chromium.launch({ channel: "chrome" });
let failed = 0;
const capture = async (surface: string, theme: string) => {
  const context = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, baseURL });
  const page = await context.newPage(), problems: string[] = [];
  page.setDefaultTimeout(9000); page.setDefaultNavigationTimeout(20_000);
  page.on("pageerror", error => problems.push(String(error).slice(0, 300)));
  const shot: Shot = name => page.screenshot({ path: `${out}/${name}_${theme}.png` });
  try { const note = await SURFACES[surface]!(page, theme === "dark", shot); if (note) console.log(`${surface} ${theme}: ${note}`); }
  catch (error) { problems.push(String(error).slice(0, 400)); await shot(`FAILED_${surface}`).catch(() => undefined); }
  if (problems.length) { failed++; console.error(`PROBLEM ${surface} ${theme}: ${problems.join(" | ")}`); }
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
};
const jobs = surfaces.split(",").flatMap(surface => ["dark", "light"].map(theme => [surface, theme] as const));
// Four pages at a time: more and the app is too slow to click on.
await Promise.all(Array.from({ length: 4 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await capture(...job); }));
console.log(failed ? `${failed} failed` : "all captured cleanly");
// Not browser.close(): it waits for the search requests that never answer.
process.exit(failed ? 1 : 0);
