/** The Today cards from the design argument, on real days in the real app: pictures and reading checks in one go (about a minute).
 *  Serve the preview build first (capture.mts, step 1), then: node qa/canvas/cards.mts <outDir> [variants=now,ring,bar,rider,lanes] [baseUrl]
 *
 *  Seven days, both themes: nothing logged, a light morning, usual, uneven macros, goal reached, far over, no goals. "now" is the shipped card under the new top bar, "today" the app as it ships.
 *  Per card: height, smallest text, weakest text contrast,
 *  smallest target, exact macro colors, text past the card, the screen or the inside of the ring at 390, 375 and 320, and at 320 and 390 with text 30% larger, motion under Reduce Motion, axe (WCAG 2.2 AA).
 *  Boards: full size, at a glance (130 px wide) and every day side by side. */
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { chromium, devices, type Page } from "@playwright/test";
import { openMike, TODAY } from "../../tests/e2e/trainTrendsSeed.ts";
import { COLORS, reach, read } from "./audit.mts";

const [out = "test-results/cards", variantArg = "now,ring,bar,rider,lanes", baseURL = "http://127.0.0.1:5394"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const variants = variantArg.split(","), themes = ["light", "dark"], days = ["empty", "light", "usual", "uneven", "goal", "over", "nogoals"];
const NAMES: Record<string, string> = { now: "Card that ships, new top bar", today: "Today, what ships", bar: "Bar", ring: "Ring", rider: "Rider", lanes: "Lanes", "bar-left": "Bar (left)", "ring-left": "Ring (left)" };
const DAY: Record<string, string> = { empty: "Nothing yet", light: "Breakfast only", usual: "Usual day", uneven: "Uneven macros", goal: "Goal reached", over: "Far over", nogoals: "No goals" };
const browser = await chromium.launch({ channel: "chrome" }), shots = new Map<string, string>(), rows: Record<string, unknown>[] = [], problems: string[] = [];

const seedDay = (page: Page, day: string) => page.evaluate(({ day, TODAY }) => {
  const s = JSON.parse(localStorage.getItem("bloom:v1")!), rest = s.diary.filter((e: { date: string }) => e.date !== TODAY), own = s.diary.filter((e: { date: string; meal: string }) => e.date === TODAY && e.meal !== "dinner");
  const food = (id: string, name: string, grams: number, meal: string) => ({ id: `x-${id}`, date: TODAY, meal, foodId: id, name, grams, addedAt: 1 });
  s.diary = [...rest, ...(day === "empty" ? [] : day === "uneven" ? [food("usda-169704", "Brown rice, cooked", 880, "lunch"), food("usda-171705", "Avocado, raw", 480, "breakfast")]
    : day === "light" ? own.filter((e: { meal: string }) => e.meal === "breakfast") : own.map((e: { grams: number }) => ({ ...e, grams: Math.round(e.grams * (day === "over" ? 2.09 : day === "goal" ? 1.34 : 1)) })))];
  localStorage.setItem("bloom:v1", JSON.stringify(s));
  localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify(day === "nogoals" ? { version: 1, goal: "track-only" } : { version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } }));
}, { day, TODAY });

async function run(v: string, theme: string, day: string) {
  const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 3, baseURL }), page = await context.newPage(), at = `${v} ${day} ${theme}`;
  page.on("pageerror", e => problems.push(`${at}: ${String(e).slice(0, 200)}`));
  try {
    await page.addInitScript(v => { sessionStorage.setItem("mike:canvas-preview", v); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, v === "now" ? "top" : v === "today" ? "off" : v);
    await openMike(page, { dark: theme === "dark", reduced: true });
    await seedDay(page, day); await page.reload();
    const shipped = v === "now" || v === "today", card = shipped ? ".mike-bento-score" : ".cv-card";
    await page.locator(card).waitFor({ timeout: 20_000 }); await page.locator(".cold-start-splash").waitFor({ state: "detached" }); await page.waitForTimeout(1200);
    await page.setViewportSize({ width: 390, height: 844 });
    shots.set(`${v}_${day}_${theme}`, (await page.screenshot({ path: `${out}/${v}_${day}_${theme}.png` })).toString("base64"));
    const found = { ...await page.evaluate(read, { scope: card, COLORS }), ...await page.evaluate(() => ({ meal: Math.round(document.querySelector(".mike-meal")?.getBoundingClientRect().y ?? 0), capsule: Math.round(document.querySelector(".dc-bar")?.getBoundingClientRect().bottom ?? 0), mealWide: document.querySelector(".mike-meal")!.getBoundingClientRect().width })) };
    const small = Math.min(...found.text.map(t => t.size)), faint = Math.min(...found.text.map(t => t.ratio)), target = found.targets.length ? Math.min(...found.targets.map(t => Math.min(t.w, t.h))) : 0;
    const row: Record<string, unknown> = { card: at, height: found.height, "smallest text": small, contrast: +faint.toFixed(1), target: Math.round(target), "first meal": found.meal, top: found.top, "top bar ends": found.capsule, "card/meal width": `${found.wide}/${found.mealWide}` };
    if (!shipped) {
      const past = () => page.evaluate(reach, ".cv-card");
      const spill = [await past()], tall = [found.height], height = () => page.evaluate(() => Math.round(document.querySelector(".cv-card")!.getBoundingClientRect().height));
      await page.setViewportSize({ width: 375, height: 812 }); await page.waitForTimeout(200); spill.push(await past()); tall.push(await height()); if (theme === "light") await page.screenshot({ path: `${out}/iphone375_${v}_${day}.png` });
      await page.setViewportSize({ width: 320, height: 700 }); await page.waitForTimeout(200); spill.push(await past()); if (theme === "light") await page.screenshot({ path: `${out}/narrow_${v}_${day}.png` });
      const style = await page.addStyleTag({ content: "html{font-size:130%!important}" }); await page.waitForTimeout(200); spill.push(await past()); if (theme === "light") await page.screenshot({ path: `${out}/narrowlarge_${v}_${day}.png` });
      await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200); spill.push(await past()); if (theme === "light") await page.screenshot({ path: `${out}/large_${v}_${day}.png` });
      await style.evaluate(e => (e as Element).remove());
      const axe = await new AxeBuilder({ page }).include(".cv-card").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      Object.assign(row, { "height at 375": tall[1], "past edge": spill.map(n => Math.max(0, n)).join("/"), moving: found.moving, axe: axe.violations.length });
      if (small < 15) problems.push(`${at}: ${small}px text`); if (faint < 4.5) problems.push(`${at}: contrast ${faint.toFixed(2)}`); if (target && target < 43.5) problems.push(`${at}: target ${JSON.stringify(found.targets)}`);
      if (found.height > 180) problems.push(`${at}: ${found.height}px tall`); if (spill.some(n => n > 0)) problems.push(`${at}: past the edge ${spill}`); if (found.moving) problems.push(`${at}: moving`);
      for (const t of found.text) if (t.out) problems.push(`${at}: outside the card "${t.say}"`); for (const w of found.wrong) problems.push(`${at}: wrong color ${w}`);
      for (const x of axe.violations) problems.push(`${at}: axe ${x.id} ${x.nodes.slice(0, 2).map(n => n.target.join(" ")).join(" | ")}`);
      if (theme === "light") console.log(`${v} ${day}: ${found.say}`);
    }
    rows.push(row);
  } catch (error) { problems.push(`${at}: ${String(error).slice(0, 400)}`); }
  await context.close();
}
const queue = variants.flatMap(v => themes.flatMap(t => days.map(d => [v, t, d] as const)));
await Promise.all(Array.from({ length: 8 }, async () => { for (let job = queue.shift(); job; job = queue.shift()) await run(...job); }));

for (const theme of themes) {
  const dark = theme === "dark", pic = (key: string, width: number, extra = "") => `<img src="data:image/png;base64,${shots.get(key)}" style="width:${width}px;display:block;${extra}">`;
  const page = await browser.newPage({ deviceScaleFactor: 2 });
  const board = async (name: string, body: string) => { await page.setContent(`<!doctype html><meta charset=utf-8><style>body{margin:0;width:max-content;padding:40px;background:${dark ? "#1b1b1c;color:#fff" : "#d9dadc;color:#111"};font:600 22px Inter,"Segoe UI",sans-serif}section{display:flex;gap:32px}h2{margin:0 0 12px 4px;font:inherit}h3{margin:0 0 8px 4px;font:500 17px Inter,"Segoe UI",sans-serif;opacity:.7}</style>${body}`); await page.waitForTimeout(250); await page.locator("body").screenshot({ path: `${out}/board_${name}_${theme}.png` }); };
  await board("full", `<section>${variants.map(v => `<div><h2>${NAMES[v]}</h2>${pic(`${v}_usual_${theme}`, 390, "border-radius:40px")}</div>`).join("")}</section>`);
  await board("glance", `<section>${variants.map(v => `<div><h2 style="font-size:15px">${NAMES[v]}</h2>${pic(`${v}_usual_${theme}`, 130, "border-radius:14px")}</div>`).join("")}</section>`);
  await board("days", variants.filter(v => !["now", "today"].includes(v)).map(v => `<h2>${NAMES[v]}</h2><section style="margin-bottom:28px;gap:16px">${days.map(d => `<div><h3>${DAY[d]}</h3><div style="height:${v.endsWith("-left") ? 216 : 252}px;overflow:hidden;border-radius:16px">${pic(`${v}_${d}_${theme}`, 390, v.endsWith("-left") ? "margin-top:-192px" : "")}</div></div>`).join("")}</section>`).join(""));
  await page.close();
}
await browser.close();
console.table(rows.sort((a, b) => String(a.card).localeCompare(String(b.card))));
console.log(problems.length ? `${problems.length} problems\n${[...new Set(problems)].join("\n")}` : "No problems");
process.exitCode = problems.length ? 1 : 0;
