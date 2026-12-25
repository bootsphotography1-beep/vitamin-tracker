/** Trends and the page behind "Score & vitamins" in the Ring design, on real days in the real app: pictures and reading checks (under a minute).
 *  Serve the preview build first (capture.mts, step 1), then: node qa/canvas/trends.mts <outDir> [baseUrl]
 *
 *  Both themes: 7 days, one day picked, 30 days, 12 weeks, two days logged, nothing logged, no goals, no Apple Health, blood glucose on, and the score page. "now" is Trends as it ships.
 *  Same checks as cards.mts: smallest text, contrast, targets, macro colors, text past its card or into the ring at 390, 375 and 320 and with text 30% larger, motion, axe. */
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { chromium, devices, type Page } from "@playwright/test";
import { addGlucose } from "../../tests/e2e/glucoseSeed.ts";
import { openMike, openTab, TODAY } from "../../tests/e2e/trainTrendsSeed.ts";
import { COLORS, reach, read } from "./audit.mts";

const [out = "test-results/trends", baseURL = "http://127.0.0.1:5394"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const themes = ["light", "dark"], views = ["now", "week", "picked", "month", "weeks", "few", "empty", "nogoals", "nohealth", "glucose", "score", "noscore"];
const NAMES: Record<string, string> = { now: "What ships", week: "Ring", picked: "One day picked", month: "30 days", weeks: "12 weeks", few: "Two days logged", empty: "Nothing logged", nogoals: "No goals", nohealth: "No Apple Health", glucose: "Blood glucose on", score: "Behind the tap", noscore: "Behind the tap, empty day" };
const browser = await chromium.launch({ channel: "chrome" }), shots = new Map<string, string>(), rows: Record<string, unknown>[] = [], problems: string[] = [];

/** Rows whose words run into the next column. */
const ROWS = () => [...document.querySelectorAll(".cvg-trends .cvg-line")].filter(row => { const at = [...row.children].flatMap(c => { const r = document.createRange(); r.selectNodeContents(c); const box = c.tagName === "svg" ? c.getBoundingClientRect() : r.getBoundingClientRect(); return box.width ? [box] : []; }); return at.some((box, i) => i && box.left < at[i - 1]!.right - .5); }).map(row => row.textContent!);
const seed = (page: Page, view: string) => page.evaluate(({ view, TODAY }) => {
  const s = JSON.parse(localStorage.getItem("bloom:v1")!), days = [...new Set<string>(s.diary.map((e: { date: string }) => e.date))].sort();
  s.diary = s.diary.filter((e: { date: string; meal: string }) => view === "empty" || view === "noscore" ? false : view === "few" ? days.slice(-3, -1).includes(e.date) : e.date !== TODAY || e.meal !== "dinner");
  localStorage.setItem("bloom:v1", JSON.stringify(s));
  localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify(view === "nogoals" ? { version: 1, goal: "track-only" } : { version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } }));
}, { view, TODAY });

async function run(view: string, theme: string) {
  const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 3, baseURL }), page = await context.newPage(), at = `${view} ${theme}`, score = view === "score" || view === "noscore";
  page.on("pageerror", e => problems.push(`${at}: ${String(e).slice(0, 200)}`));
  try {
    await page.addInitScript(v => { sessionStorage.setItem("mike:canvas-preview", v); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, view === "now" ? "off" : "ring");
    await openMike(page, { dark: theme === "dark", reduced: true, ...(view === "nohealth" || view === "empty" ? { health: false } : {}) });
    await seed(page, view); if (view === "glucose") await addGlucose(page); await page.reload();
    await page.locator(".cold-start-splash").waitFor({ state: "detached", timeout: 20_000 }); await page.locator(".mike-meal").first().waitFor();
    if (score) await page.getByRole("button", { name: "Score & vitamins" }).click(); else await openTab(page, "Trends");
    if (view === "month") await page.getByRole("radio", { name: "30 days" }).click();
    if (view === "weeks") await page.getByRole("radio", { name: "12 weeks" }).click();
    if (view === "picked") { const bars = (await page.locator(".cvg-bars").boundingBox())!; await page.mouse.click(bars.x + bars.width * 2.5 / 7, bars.y + 40); }
    await page.waitForTimeout(1300);
    shots.set(`${view}_${theme}`, (await page.screenshot({ path: `${out}/${view}_${theme}.png` })).toString("base64"));
    if (view !== "now") {
      const scope = score ? ".cvg-behind" : ".cvg-trends", cards = score ? ".cvg-behind .cv-card" : ".cvg-trends .cv-card", found = await page.evaluate(read, { scope, COLORS });
      const spill: number[] = [], look = async (name: string) => { await page.waitForTimeout(250); spill.push(await page.evaluate(reach, cards));
        for (const name of await page.evaluate(ROWS)) problems.push(`${at} ${page.viewportSize()!.width}: words and chart collide in "${name}"`); if (theme === "light" && ["week", "score", "weeks"].includes(view)) await page.screenshot({ path: `${out}/${name}_${view}.png`, fullPage: false }); };
      await look("full"); await page.setViewportSize({ width: 375, height: 812 }); await look("iphone375"); await page.setViewportSize({ width: 320, height: 700 }); await look("narrow");
      const style = await page.addStyleTag({ content: "html{font-size:130%!important}" }); await look("narrowlarge"); await page.setViewportSize({ width: 390, height: 844 }); await look("large"); await style.evaluate(e => (e as Element).remove());
      const axe = await new AxeBuilder({ page }).include(scope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      const small = Math.min(...found.text.map(t => t.size)), faint = Math.min(...found.text.map(t => t.ratio)), target = found.targets.length ? Math.min(...found.targets.map(t => Math.min(t.w, t.h))) : 99;
      rows.push({ view: at, "ends at": found.bottom, "smallest text": small, contrast: +faint.toFixed(1), target: Math.round(target), "past edge": spill.map(n => Math.max(0, n)).join("/"), moving: found.moving, axe: axe.violations.length });
      if (small < 15) problems.push(`${at}: ${small}px "${found.text.find(t => t.size === small)!.say}"`); if (faint < 4.5) problems.push(`${at}: contrast ${faint.toFixed(2)} "${found.text.find(t => t.ratio === faint)!.say}"`);
      for (const t of found.targets) if (Math.min(t.w, t.h) < 43.5) problems.push(`${at}: target ${JSON.stringify(t)}`);
      if (spill.some(n => n > 0)) problems.push(`${at}: past the edge ${spill}`); if (found.moving) problems.push(`${at}: moving`);
      for (const t of found.text) { if (t.out) problems.push(`${at}: outside "${t.say}"`); if (t.cut) problems.push(`${at}: cut off "${t.say}"`); } for (const w of found.wrong) problems.push(`${at}: wrong color ${w}`);
      if (/NaN|undefined|null|Infinity/.test(found.say)) problems.push(`${at}: ${found.say}`);
      for (const x of axe.violations) problems.push(`${at}: axe ${x.id} ${x.nodes.slice(0, 2).map(n => n.target.join(" ")).join(" | ")}`);
      if (theme === "light") console.log(`${view}: ${found.say}`);
    }
  } catch (error) { problems.push(`${at}: ${String(error).slice(0, 400)}`); }
  await context.close();
}
const queue = themes.flatMap(t => views.map(v => [v, t] as const));
await Promise.all(Array.from({ length: 6 }, async () => { for (let job = queue.shift(); job; job = queue.shift()) await run(...job); }));

for (const theme of themes) {
  const dark = theme === "dark", pic = (view: string, width: number) => `<img src="data:image/png;base64,${shots.get(`${view}_${theme}`)}" style="width:${width}px;display:block;border-radius:${width / 10}px">`, page = await browser.newPage({ deviceScaleFactor: 2 });
  const board = async (name: string, shown: string[], width: number) => { await page.setContent(`<!doctype html><meta charset=utf-8><style>body{margin:0;width:max-content;padding:40px;display:flex;gap:32px;background:${dark ? "#1b1b1c;color:#fff" : "#d9dadc;color:#111"};font:600 ${width > 200 ? 22 : 15}px Inter,"Segoe UI",sans-serif}h2{margin:0 0 12px 4px;font:inherit}</style>${shown.map(v => `<div><h2>${NAMES[v]}</h2>${pic(v, width)}</div>`).join("")}`); await page.waitForTimeout(250); await page.locator("body").screenshot({ path: `${out}/board_${name}_${theme}.png` }); };
  await board("full", ["now", "week", "picked", "score"], 390); await board("glance", ["now", "week", "picked", "score"], 130); await board("more", ["month", "weeks", "few", "empty", "nogoals", "nohealth", "glucose", "noscore"], 390);
  await page.close();
}
await browser.close();
console.table(rows.sort((a, b) => String(a.view).localeCompare(String(b.view))));
console.log(problems.length ? `${problems.length} problems\n${[...new Set(problems)].join("\n")}` : "No problems");
process.exitCode = problems.length ? 1 : 0;
