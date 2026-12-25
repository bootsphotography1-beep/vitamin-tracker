/** Phone screenshots of the canvas directions, in Chrome.
 *
 *  1. npx vite build --mode canvas-preview --outDir <tmp> && npx vite preview --outDir <tmp> --port 5394
 *  2. node qa/canvas/capture.mts <outDir> [variants=now,a,b,c] [themes=dark,light] [screens=today,trends,train] [baseUrl]
 *  3. node qa/canvas/boards.mts <outDir>
 *
 *  Every variant, theme and tab is its own page, a few at a time, with the shared made-up diary and training log. The
 *  diary gets real times of day, three glasses of water, and no dinner yet, because it is 5:30 PM. "Now" gets the same. */
import { mkdirSync } from "node:fs";
import { chromium, devices, type Page } from "@playwright/test";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";

const [out = "test-results/canvas", variantArg = "now,a,b,c", themeArg = "dark,light", screenArg = "today,trends,train", baseURL = "http://127.0.0.1:5394"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });

const settle = async (page: Page) => {
  await page.waitForTimeout(250);
  await page.evaluate(() => Promise.race([new Promise(done => setTimeout(done, 3000)),
    Promise.allSettled(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime !== Infinity).map(a => a.finished))]).then(() => undefined));
  await page.waitForTimeout(250);
};
const scrollTo = async (page: Page, top: number) => {
  await page.locator(".mike-refresh-surface > .scroll-viewport").evaluate((el, top) => { el.scrollTop = top; }, top);
  await page.waitForTimeout(500);
};
/** Moves a dial or playhead the way a finger would, by a share of its width. */
const drag = async (page: Page, target: string, from: number, to: number) => {
  const box = (await page.locator(target).first().boundingBox())!, y = box.y + 40;
  await page.mouse.move(box.x + box.width * from, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width * (from + (to - from) * i / 10), y);
  await page.waitForTimeout(150);
  await page.mouse.up();
  await settle(page);
};
/** One thing being used, so the boards show what each direction can do in place. */
const USE: Record<string, (page: Page) => Promise<void>> = {
  "a-today": async page => { await page.locator('[aria-controls="lg-protein"]').click(); },
  "a-trends": async page => { await page.locator('[aria-controls="lg-m-calories"]').click(); await page.waitForTimeout(500); await page.locator("#lg-m-calories .sl").click({ position: { x: 180, y: 60 } }); },
  "a-train": async page => { await page.locator(".lg-lift .cv-round").nth(1).click(); await page.locator(".lg-lift .cv-round").nth(4).click(); },
  "b-today": page => drag(page, ".dl-dial", .4, .75),
  "b-trends": async page => { await page.getByRole("radio", { name: "Protein" }).click(); await drag(page, ".dl-dial", .3, .75); },
  "b-train": page => drag(page, ".dl-dial", .75, .25),
  "c-today": page => drag(page, ".tl-wave", .66, .42),
  "c-trends": page => drag(page, ".tl-plot", .95, .6),
  "d-today": async page => { await page.locator('[aria-controls="hl-protein"]').click(); },
  "d-trends": async page => { await page.locator(".hl-story-head").nth(2).click(); await page.waitForTimeout(600); await drag(page, ".hl-story[data-open] .hl-number", .9, .4); },
  "d-train": async page => { await page.locator(".hl-bill .cv-round").nth(1).click(); await page.locator(".hl-bill .cv-round").nth(4).click(); },
  "e-today": async page => { await page.locator(".mz-name").nth(2).click(); await page.waitForTimeout(500); await page.locator('[aria-label="Bigger portion"]').click(); },
  "e-trends": page => drag(page, ".mz-columns", .9, .5),
  "e-train": async page => { await page.locator(".mz-more").nth(0).click(); await page.locator(".mz-wall section").nth(2).locator("button").nth(2).click(); },
  "f-today": async page => { await page.locator(".bd-hero").click(); },
  "f-trends": async page => { await page.locator(".bd-picks button").nth(2).click(); await drag(page, ".bd-grid", .9, .55); },
  "f-train": async page => { await page.locator(".bd-lifts section").nth(0).locator("button").nth(4).click(); await page.locator(".bd-lifts section").nth(2).locator("button").nth(1).click(); },
  "g-today": async page => { await scrollTo(page, 1200); await page.locator('[aria-label="Higher"]').click(); },
  "g-trends": async page => { await page.locator(".pl-list button").nth(1).click(); await drag(page, ".pl-plot", .9, .45); },
  "g-train": async page => { await page.locator(".pl-list button").first().click(); await page.waitForTimeout(500); await page.locator('.pl-list [aria-label^="More sets"]').first().click(); },
  "h-today": async page => { await scrollTo(page, 1100); await page.locator('[aria-label="Higher"]').click(); },
  "h-trends": async page => { await page.locator('[aria-controls="nb-calories"]').click(); await page.waitForTimeout(500); await drag(page, "#nb-calories .pl-plot", .9, .45); },
  "j-today": async page => { await scrollTo(page, 760); await page.locator('[aria-controls="nx-breakfast"]').click(); },
  "j-trends": page => drag(page, ".pl-plot", .9, .45),
  "k-today": async page => { await page.locator(".ez-week button").nth(3).click(); await page.waitForTimeout(400); await page.getByRole("radio", { name: "Left" }).click(); },
  "k-trends": async page => { await page.getByRole("radio", { name: "Protein" }).click(); await page.locator(".ez-week button").nth(2).click(); },
  "c-train": async page => { await page.locator(".tl-rail--steps .tl-lift").nth(1).click(); },
};

const jobs = variantArg.split(",").flatMap(variant => themeArg.split(",").flatMap(theme => screenArg.split(",").map(screen => ({ variant, theme, screen }))));
const browser = await chromium.launch({ channel: "chrome" });
let failed = 0;
async function run({ variant, theme, screen }: (typeof jobs)[number]) {
  const context = await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, baseURL });
  const page = await context.newPage(), problems: string[] = [];
  page.on("pageerror", error => problems.push(String(error).slice(0, 300)));
  const save = (name: string) => page.screenshot({ path: `${out}/${variant}_${name}_${theme}.png` });
  try {
    await page.addInitScript(v => {
      sessionStorage.setItem("mike:canvas-preview", v);
      sessionStorage.setItem("mike:canvas-preview:bare", "1");
    }, variant === "now" ? "off" : variant);
    await openMike(page, { dark: theme === "dark" });
    await page.evaluate(goals => {
      const saved = JSON.parse(localStorage.getItem("bloom:v1")!), hours: Record<string, number> = { breakfast: 7.75, lunch: 12.4, snacks: 15.6, dinner: 18.75 };
      saved.diary = saved.diary.filter((e: { date: string; meal: string }) => !(e.date === "2026-12-22" && e.meal === "dinner"))
        .map((e: { date: string; meal: string }, i: number) => { const h = hours[e.meal]; return { ...e, addedAt: new Date(`${e.date}T00:00`).getTime() + h * 3_600_000 + i % 8 * 60_000 }; });
      localStorage.setItem("bloom:v1", JSON.stringify(saved));
      // Their own macro split, so protein, carbs and fat have goals to measure against.
      if (goals) localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify({ version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } }));
      const key = Object.keys(localStorage).find(k => k.startsWith("mike:hydration:v1")) ?? "mike:hydration:v1:local";
      localStorage.setItem(key, JSON.stringify({ unit: "oz", goalMl: 1893, entries: [8.2, 11, 14.3].map((h, i) => ({ id: "h" + i, date: "2026-12-22", ml: 354.9, at: new Date("2026-12-22T00:00").getTime() + h * 3_600_000 })) }));
    }, !process.env.CANVAS_NO_GOALS);
    await page.reload();
    await page.locator(".cold-start-splash").waitFor({ state: "detached", timeout: 20_000 });
    await page.locator(variant === "now" ? ".mike-bento-score" : "[data-testid=canvas-today]").first().waitFor();
    if (screen !== "today") await openTab(page, screen === "trends" ? "Trends" : "Train");
    await page.waitForTimeout(900);
    await settle(page);
    await save(screen);
    const wide = await page.locator(".mike-refresh-surface > .scroll-viewport").evaluate(el => el.scrollWidth - el.clientWidth);
    if (wide > 0) problems.push(`page scrolls sideways by ${wide}px`);
    await scrollTo(page, 560);
    await settle(page);
    await save(`${screen}-more`);
    const use = USE[`${variant}-${screen}`];
    if (use) { await scrollTo(page, 0); await use(page); await settle(page); await save(`${screen}-used`); }
  } catch (error) { problems.push(String(error).slice(0, 600)); }
  if (problems.length) { failed++; console.error(`PROBLEM ${variant} ${theme} ${screen}: ${problems.join(" | ")}`); }
  await context.close();
}
const queue = [...jobs];
await Promise.all(Array.from({ length: Math.min(8, jobs.length) }, async () => { for (let job = queue.shift(); job; job = queue.shift()) await run(job); }));
await browser.close();
console.log(`${jobs.length - failed} of ${jobs.length} captured cleanly in ${out}`);
process.exitCode = failed ? 1 : 0;
