/** Phone pictures of every chart in Mike, in the square or row and in what it opens, light and dark, on made-up local data.
 *
 *  1. npx vite build --outDir <dist>
 *  2. npx vite-node qa/dither/graphs.mts -- <outDir> <dist> [groups=all] [themes=dark,light] [engine=chrome|webkit]
 *
 *  No server: the build is answered from disk and every other request is blocked. Three pages at a time. */
import { existsSync, mkdirSync } from "node:fs";
import { resolve, sep } from "node:path";
import { chromium, devices, webkit, type Locator, type Page } from "@playwright/test";
import { addGlucose } from "../../tests/e2e/glucoseSeed.ts";
import { openSleepDetails } from "../../tests/e2e/sleepDetailsSeed.ts";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";

const [out = "test-results/graphs", dist = "dist", only = "all", themes = "dark,light", engine = "chrome"] = process.argv.slice(2);
const root = resolve(dist), origin = "http://localhost";
mkdirSync(out, { recursive: true });

type Snap = (name: string, of?: Locator) => Promise<void>;
type Group = (page: Page, dark: boolean, snap: Snap) => Promise<void>;
const PROFILE = { "bloom:nutrition-profile:v1": { version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } } };
const trends = async (page: Page, dark: boolean, glucose = false) => {
  await openMike(page, { dark, storage: PROFILE });
  if (glucose) { await addGlucose(page); await page.reload(); await page.locator(".cold-start-splash").waitFor({ state: "detached", timeout: 20_000 }); }
  await openTab(page, "Trends");
};
const open = async (page: Page, id: string) => { await page.getByTestId(id).first().click(); await page.getByTestId(`${id}-expanded`).waitFor(); await page.waitForTimeout(1100); };
const close = async (page: Page) => { await page.keyboard.press("Escape"); await page.locator(".tt-overlay").waitFor({ state: "detached" }); };
const card = async (page: Page, snap: Snap, id: string, name: string) => { await open(page, id); await snap(name, page.getByTestId(`${id}-expanded`)); await close(page); };
const behind = async (page: Page, id: string, pageId: string) => { await open(page, id); await page.getByTestId(`${id}-details`).click(); await page.getByTestId(pageId).waitFor(); await page.waitForTimeout(1000); };

const GROUPS: Record<string, Group> = {
  trends: async (page, dark, snap) => {
    await trends(page, dark, true);
    await snap("trends-food", page.locator(".cvg-card").first());
    await snap("trends-rows", page.locator(".cvg-card").nth(1));
    await snap("trends-tiles", page.locator(".cvg-tiles"));
    await page.getByRole("radio", { name: "30 days" }).or(page.getByRole("button", { name: "30 days" })).first().click();
    await page.waitForTimeout(900);
    await snap("trends-food-30", page.locator(".cvg-card").first());
    await card(page, snap, "charts-card-macros", "card-macros");
    await card(page, snap, "charts-card-micros", "card-micros");
  },
  body: async (page, dark, snap) => {
    await trends(page, dark, true);
    for (const id of ["weight", "sleep", "glucose"]) await card(page, snap, `charts-card-${id}`, `card-${id}`);
    await card(page, snap, "trends-lifted", "card-training");
  },
  lifts: async (page, dark, snap) => {
    await trends(page, dark);
    await card(page, snap, "trends-consistency", "card-consistency");
    await card(page, snap, "trends-muscle-focus", "card-focus");
    await open(page, "trends-lifts");
    await snap("card-lifts", page.getByTestId("trends-lifts-expanded"));
    await page.locator(".tr-trend-lifts button").first().click();
    await page.getByTestId("lift-trend-page").waitFor(); await page.waitForTimeout(1000);
    await snap("page-lift");
  },
  food: async (page, dark, snap) => {
    await trends(page, dark);
    await behind(page, "charts-card-macros", "macros-detail-page");
    await snap("page-macros-ring", page.locator(".mike-macro-card"));
    await page.locator("[data-view-dot=bars]").click(); await page.waitForTimeout(700);
    await snap("page-macros-bars", page.locator(".mike-macro-card"));
    await page.getByRole("button", { name: "Back", exact: true }).last().click(); await page.waitForTimeout(700); await close(page);
    await behind(page, "charts-card-micros", "micros-detail-page");
    await snap("page-micros");
    const bars = page.locator(".mike-sup-bar-track"); await bars.first().scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
    await snap("page-supplements", page.locator("section, div").filter({ has: bars }).last());
    await page.locator("button[data-nutrient]").first().click(); await page.waitForTimeout(700);
    await page.locator(".micro-unfold[data-open=true] .micro-detail-link").click();
    await page.getByTestId("nutrient-detail").waitFor(); await page.waitForTimeout(1100);
    await snap("page-nutrient-history", page.locator(".phone-trend-charts"));
  },
  pages: async (page, dark, snap) => {
    await trends(page, dark, true);
    await behind(page, "charts-card-weight", "weight-detail-page");
    await snap("page-weight");
    await page.getByRole("button", { name: "Back", exact: true }).last().click(); await page.waitForTimeout(700); await close(page);
    await behind(page, "charts-card-glucose", "glucose-detail-page");
    await snap("page-glucose-day", page.locator(".glu-day-card"));
    await snap("page-glucose-range", page.getByTestId("glucose-summary"));
    await snap("page-glucose-average", page.locator(".chart-detail-chart").last());
  },
  sleep: async (page, dark, snap) => {
    await openSleepDetails(page, { dark }); await page.waitForTimeout(1600);
    await snap("page-sleep");
    await page.getByTestId("sa-full-night").click(); await page.waitForTimeout(1500);
    await snap("page-sleep-night");
  },
  train: async (page, dark, snap) => {
    await openMike(page, { dark }); await openTab(page, "Train");
    await snap("train-week", page.getByTestId("train-week-card"));
    await page.getByTestId("train-week-card").getByRole("button", { name: "Weekly stats" }).click(); await page.waitForTimeout(1100);
    await snap("page-week-stats", page.locator(".tr-stats-volume"));
    await page.locator(".tr-stats-back").click(); await page.waitForTimeout(700);
    await page.locator(".cvg-muscles .tr-week-muscles, .cvg-muscles button").first().click(); await page.getByTestId("muscles-history").waitFor(); await page.waitForTimeout(1100);
    await snap("page-muscles-history", page.getByTestId("muscles-history"));
    await snap("page-muscles-wheel", page.locator(".cvg-wheel"));
    await page.locator(".cvg-table button").first().click(); await page.waitForTimeout(800);
    await page.locator(".cvg-by button").first().click(); await page.locator(".tr-graph").waitFor(); await page.waitForTimeout(1000);
    await snap("page-exercise", page.locator(".tr-graph"));
  },
  detail: async (page, dark, snap) => {
    await openMike(page, { dark, storage: PROFILE });
    await page.getByText("Oatmeal").first().click();
    await page.getByTestId("portion-summary-card").waitFor(); await page.waitForTimeout(1200);
    await snap("food-detail");
  },
  today: async (page, dark, snap) => {
    await openMike(page, { dark, storage: PROFILE }); await addGlucose(page); await page.reload();
    await page.locator(".cold-start-splash").waitFor({ state: "detached", timeout: 20_000 }); await page.waitForTimeout(2500);
    await snap("today");
    const glucose = page.getByTestId("today-glucose"), water = page.getByTestId("widget-card-hydration");
    if (await glucose.count()) await snap("today-glucose", glucose);
    if (await water.count()) await snap("today-water", water);
  },
};

const browser = engine === "webkit" ? await webkit.launch() : await chromium.launch({ channel: "chrome" });
let failed = 0;
async function run(group: string, theme: string) {
  const context = await browser.newContext({ ...devices["iPhone 13"], baseURL: origin, deviceScaleFactor: 3, serviceWorkers: "block" });
  const page = await context.newPage(), problems: string[] = [];
  page.setDefaultTimeout(12_000);
  page.on("pageerror", e => problems.push(e.message.slice(0, 300)));
  await page.route("**/*", route => {
    const url = new URL(route.request().url()), path = resolve(root, url.pathname === "/" ? "index.html" : "." + decodeURIComponent(url.pathname));
    return url.origin === origin && path.startsWith(root + sep) && existsSync(path) ? route.fulfill({ path }) : route.abort();
  });
  const snap: Snap = async (name, of) => {
    if (of) { await of.first().scrollIntoViewIfNeeded(); await page.waitForTimeout(250); }
    await (of ? of.first() : page).screenshot({ path: `${out}/${name}_${theme}.png` });
  };
  try { await GROUPS[group]!(page, theme === "dark", snap); }
  catch (error) { problems.push(String(error).slice(0, 500)); await page.screenshot({ path: `${out}/FAILED_${group}_${theme}.png` }).catch(() => undefined); }
  if (problems.length) { failed++; console.error(`PROBLEM ${group} ${theme}: ${problems.join(" | ")}`); } else console.log(`ok ${group} ${theme}`);
  await context.close();
}
const jobs = (only === "all" ? Object.keys(GROUPS) : only.split(",")).flatMap(group => themes.split(",").map(theme => [group, theme] as const));
await Promise.all(Array.from({ length: 3 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await run(...job); }));
await browser.close();
process.exit(failed ? 1 : 0);
