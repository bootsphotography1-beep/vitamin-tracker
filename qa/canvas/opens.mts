/** Opens every tile on Trends in the shipped app and in Ring, and checks that both say the same. Pictures of what opens go to <outDir>.
 *  npx vite build --mode canvas-preview, serve it, then: node qa/canvas/opens.mts <outDir> [baseUrl] */
import { chromium, devices, type Page } from "@playwright/test";
import { addGlucose } from "../../tests/e2e/glucoseSeed.ts";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";

const [out, baseURL = "http://127.0.0.1:5394"] = process.argv.slice(2);
const TILES = [["macros", "charts-card-macros"], ["micros", "charts-card-micros"], ["weight", "charts-card-weight"], ["sleep", "charts-card-sleep"], ["glucose", "charts-card-glucose"], ["lifted", "trends-lifted"]] as const;
const browser = await chromium.launch({ channel: "chrome" });
async function open(canvas: "off" | "ring", theme: "light" | "dark"): Promise<Page> {
  const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 2, baseURL }), page = await context.newPage();
  await page.addInitScript(canvas => { sessionStorage.setItem("mike:canvas-preview", canvas); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, canvas);
  await openMike(page, { dark: theme === "dark", reduced: true });
  await addGlucose(page);
  await page.reload();
  await page.locator(".cold-start-splash").waitFor({ state: "detached" });
  await openTab(page, "Trends");
  return page;
}
const words = (page: Page, id: string) => page.getByTestId(`${id}-expanded`).evaluate(el => { const copy = el.cloneNode(true) as HTMLElement; copy.querySelectorAll(".tt-grid--ghost, .cvg-when, .tr-trend-title").forEach(x => x.remove()); return copy.textContent!; });
let wrong = 0;
await Promise.all((["light", "dark"] as const).flatMap(theme => [async () => {
  const [now, ring] = await Promise.all([open("off", theme), open("ring", theme)]);
  await ring.screenshot({ path: `${out}/page_${theme}.png`, fullPage: true });
  for (const [name, id] of TILES) {
    const said: string[] = [];
    for (const [which, page] of [["now", now], ["ring", ring]] as const) {
      if (which === "now" && name === "lifted") { said.push("Training and your body" + await page.getByTestId("trends-training-overlay").evaluate(el => { const copy = el.cloneNode(true) as HTMLElement; copy.querySelector(".tr-trend-title")!.remove(); return copy.textContent!; })); continue; }
      await page.getByTestId(id).click();
      await page.getByTestId(`${id}-expanded`).waitFor();
      await page.waitForTimeout(600);
      said.push(await words(page, id));
      await page.screenshot({ path: `${out}/${which}_${name}_${theme}.png` });
      await page.keyboard.press("Escape");
      await page.getByTestId(`${id}-expanded`).waitFor({ state: "detached" });
    }
    if (said[0] !== said[1]) { wrong++; console.log(`${theme} ${name} differs\n  now:  ${said[0]}\n  ring: ${said[1]}`); }
  }
}].map(run => run())));
console.log(wrong ? `${wrong} differ` : `All ${TILES.length} open to the same words as the shipped app, light and dark`);
await browser.close();
process.exit(wrong ? 1 : 0);
