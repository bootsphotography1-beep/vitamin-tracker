/** Train in the Ring language: checks every state against the design's own rules and takes the pictures.
 *  npx vite build --mode canvas-preview, serve it, then: node qa/canvas/train.mts <outDir> [baseUrl] */
import AxeBuilder from "@axe-core/playwright";
import { chromium, devices, type Page } from "@playwright/test";
import { openMike, openTab, type SeedOptions } from "../../tests/e2e/trainTrendsSeed.ts";

const [out, baseURL = "http://127.0.0.1:5394"] = process.argv.slice(2);
const RUNNING: SeedOptions = { lifts: [{ exerciseId: "barbell-bench-press", sets: 4 }, { exerciseId: "incline-dumbbell-press" }, { exerciseId: "machine-shoulder-press" }], draft: { id: "draft-1" } };
interface State { name: string; seed?: SeedOptions; width?: number; size?: string; canvas?: string; /** Picked in Plans. */ plan?: string; act?: (page: Page) => Promise<void> }
const weekBack = async (page: Page) => { await page.getByRole("button", { name: "Previous week" }).click(); };
const STATES: State[] = [
  { name: "usual" }, { name: "month", act: async p => { await p.getByTestId("train-week").click(); } }, { name: "lastweek", act: weekBack },
  { name: "exercises", plan: "upper-lower", act: async p => { await p.locator(".cvg-fold").click(); } },
  { name: "running", seed: RUNNING }, { name: "new", seed: { empty: true } }, { name: "startfirst", canvas: "ring-start" },
  { name: "w375", width: 375 }, { name: "w320", width: 320, plan: "upper-lower", act: async p => { await p.locator(".cvg-fold").click(); } }, { name: "large", width: 320, size: "130%" }, { name: "off", canvas: "off" },
];
const browser = await chromium.launch({ channel: "chrome" }), problems: string[] = [];
async function shoot(state: State, theme: "light" | "dark") {
  const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 2, baseURL }), page = await context.newPage(), at = `${state.name} ${theme}`;
  page.on("pageerror", e => problems.push(`${at}: ${e}`));
  await page.addInitScript(canvas => { sessionStorage.setItem("mike:canvas-preview", canvas); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, state.canvas ?? "ring");
  await openMike(page, { dark: theme === "dark", reduced: true, ...state.seed });
  if (state.plan) { await page.evaluate(planId => { const key = "mike:coach:v1"; localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), planId })); }, state.plan); await page.reload(); }
  await openTab(page, "Train");
  await page.setViewportSize({ width: state.width ?? 390, height: 844 });
  if (state.size) await page.evaluate(size => { document.documentElement.style.fontSize = size; }, state.size);
  await page.waitForTimeout(700);
  await state.act?.(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${state.name}_glance_${theme}.png` });
  if (state.canvas !== "off") {
    const seen = await page.evaluate(() => {
      const root = document.querySelector("[data-testid=canvas-train]")!, say: string[] = [], shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !e.closest("[inert]"); };
      const panel = document.querySelector(".dc[data-open] .cvg-month"), parts = [...root.querySelectorAll("*"), ...panel?.querySelectorAll("*") ?? []].filter(shown);
      for (const e of parts) if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15) say.push(`small text ${getComputedStyle(e).fontSize} "${e.textContent!.slice(0, 30)}"`);
      for (const card of root.querySelectorAll(".cv-card")) { const c = card.getBoundingClientRect(); for (const e of card.querySelectorAll("*")) if (shown(e) && !e.closest("svg") && (e.getBoundingClientRect().right > c.right + 1 || e.getBoundingClientRect().left < c.left - 1)) say.push(`out of its card: ${e.className} "${e.textContent!.slice(0, 30)}"`); }
      for (const b of parts.filter(e => e.matches("button"))) { const r = b.getBoundingClientRect(), x = parseFloat(getComputedStyle(b, "::before").height) || 0; if (Math.max(r.height, x) < 43.5) say.push(`hard to touch: ${Math.round(Math.max(r.height, x))} px "${b.textContent!.slice(0, 24)}"`); }
      for (const cell of ["b", "small"]) { const ends = new Set([...root.querySelectorAll(`.cvg-week .cvg-grid ${cell}`)].filter(e => e.textContent).map(e => Math.round(e.getBoundingClientRect().right))); if (ends.size > 1) say.push(`${cell} column does not line up: ${[...ends]}`); }
      if (/NaN|undefined|null|Infinity/.test(root.textContent!)) say.push("broken text: " + root.textContent);
      if (document.documentElement.scrollWidth > innerWidth) say.push("the page scrolls sideways");
      return { say: [...new Set(say)], sizes: [...root.querySelectorAll(".cv-card")].map(c => { const r = c.getBoundingClientRect(); return `${Math.round(r.top)}-${Math.round(r.bottom)}`; }), go: Math.round(root.querySelector(".cvg-go")!.getBoundingClientRect().bottom) };
    });
    if (theme === "light") console.log(state.name.padEnd(11), "cards", seen.sizes.join(" "), "| Start ends at", seen.go);
    problems.push(...seen.say.map(s => `${at}: ${s}`));
    const axe = await new AxeBuilder({ page }).include(state.name === "month" ? ".dc" : "[data-testid=canvas-train]").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    // Two names are right as they are: "Muscle map" is the shipped button's own, and a week of the calendar says its dates and lifting days, not seven loose numbers.
    for (const x of axe.violations) x.nodes = x.nodes.filter(n => !(x.id === "label-content-name-mismatch" && /tr-week-muscles|data-week/.test(n.target.join(" "))));
    for (const x of axe.violations.filter(x => x.nodes.length)) problems.push(`${at}: axe ${x.id} ${x.nodes.slice(0, 3).map(n => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join(" | ")}`);
  }
  await page.setViewportSize({ width: state.width ?? 390, height: 1240 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${state.name}_full_${theme}.png` });
  await context.close();
}
const jobs = STATES.flatMap(s => (["light", "dark"] as const).map(theme => () => shoot(s, theme)));
await Promise.all(Array.from({ length: 4 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); }));
await browser.close();
console.log(problems.length ? problems.join("\n") : "No problems");
