/** The muscle map page and the workout screen under Ring: checks every state against the design's own rules and takes the pictures.
 *  npx vite build --mode canvas-preview, serve it, then: node qa/canvas/workout.mts <outDir> [baseUrl] */
import AxeBuilder from "@axe-core/playwright";
import { chromium, devices, type Page } from "@playwright/test";
import { openMike, openTab, type SeedOptions } from "../../tests/e2e/trainTrendsSeed.ts";

const [out, baseURL = "http://127.0.0.1:5394", only] = process.argv.slice(2);
interface State { name: string; screen: "muscles" | "logger"; seed?: SeedOptions; width?: number; size?: string; canvas?: string; act?: (page: Page) => Promise<void> }
const RUNNING: SeedOptions = { lifts: [{ exerciseId: "barbell-bench-press", sets: 4 }, { exerciseId: "incline-dumbbell-press" }] };
const view = (name: string) => async (p: Page) => { await p.getByRole("radio", { name }).click(); };
const muscle = async (p: Page) => { await p.locator('[data-muscle="chest"][role=button]').first().click(); };
const log = async (p: Page) => { for (const n of [1, 2]) await p.getByRole("button", { name: `Complete set ${n}` }).first().click(); await p.clock.runFor(26_000); };
const cell = (p: Page, kind: string, n: number) => p.getByRole("textbox", { name: new RegExp(`Bench Press ${kind} ${n}`, "i") });
const STATES: State[] = [
  { name: "muscles-week", screen: "muscles" }, { name: "muscles-month", screen: "muscles", act: view("Month") }, { name: "muscles-workout", screen: "muscles", act: view("Workout") },
  { name: "muscles-chest", screen: "muscles", act: async p => { await p.getByRole("button", { name: "Previous week" }).click(); await muscle(p); } },
  { name: "muscles-new", screen: "muscles", seed: { empty: true } }, { name: "muscles-w320", screen: "muscles", width: 320, act: view("Month") }, { name: "muscles-large", screen: "muscles", width: 320, size: "130%", act: async p => { await view("Month")(p); await muscle(p); } },
  { name: "muscles-off", screen: "muscles", canvas: "off" },
  { name: "logger-timer", screen: "logger", seed: RUNNING, act: log },
  { name: "logger-logged", screen: "logger", seed: RUNNING, act: async p => { await log(p); await cell(p, "weight", 1).click(); } },
  { name: "logger-reps", screen: "logger", seed: RUNNING, act: async p => { await log(p); await cell(p, "reps", 2).click(); } },
  { name: "logger-gray", screen: "logger", seed: RUNNING, act: async p => { await log(p); await cell(p, "weight", 3).click(); } },
  { name: "logger-typed", screen: "logger", seed: RUNNING, act: async p => { await cell(p, "weight", 1).click(); await p.getByTestId("keypad-key-8").click(); await p.getByTestId("keypad-key-5").click(); await p.getByTestId("keypad-next").click(); await cell(p, "weight", 1).click(); } },
  { name: "logger-off-timer", screen: "logger", seed: RUNNING, canvas: "off", act: log },
  { name: "logger-off-logged", screen: "logger", seed: RUNNING, canvas: "off", act: async p => { await log(p); await cell(p, "weight", 1).click(); } },
];
const browser = await chromium.launch({ channel: "chrome" }), problems: string[] = [];
async function shoot(state: State, theme: "light" | "dark") {
  const context = await browser.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 2, baseURL }), page = await context.newPage(), at = `${state.name} ${theme}`, ring = state.canvas !== "off";
  page.setDefaultTimeout(8000);
  page.on("pageerror", e => problems.push(`${at}: ${e}`));
  try {
    await page.addInitScript(canvas => { sessionStorage.setItem("mike:canvas-preview", canvas); sessionStorage.setItem("mike:canvas-preview:bare", "1"); }, state.canvas ?? "ring");
    await openMike(page, { dark: theme === "dark", reduced: true, ...state.seed });
    await openTab(page, "Train");
    await page.setViewportSize({ width: state.width ?? 390, height: 844 });
    if (state.size) await page.evaluate(size => { document.documentElement.style.fontSize = size; }, state.size);
    await page.getByRole("button", { name: state.screen === "muscles" ? "Muscle map" : "Resume workout", exact: true }).click();
    await page.waitForTimeout(900);
    await state.act?.(page);
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/${state.name}_glance_${theme}.png` });
    const root = state.screen === "muscles" ? "[data-testid=canvas-muscles]" : ".tr-logger .tr-scroll";
    if (ring && state.screen === "muscles") problems.push(...(await page.evaluate(root => {
      const host = document.querySelector(root)!, say: string[] = [], shown = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !e.closest("[inert]"); };
      const parts = [...host.querySelectorAll("*")].filter(shown);
      for (const e of parts) if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15) say.push(`small text ${getComputedStyle(e).fontSize} "${e.textContent!.slice(0, 30)}"`);
      for (const card of host.querySelectorAll(".cv-card")) { const c = card.getBoundingClientRect(); for (const e of card.querySelectorAll("*")) if (shown(e) && !e.closest("svg") && (e.getBoundingClientRect().right > c.right + 1 || e.getBoundingClientRect().left < c.left - 1)) say.push(`out of its card: ${e.className} "${e.textContent!.slice(0, 30)}"`); }
      for (const b of parts.filter(e => e.matches("button"))) { const r = b.getBoundingClientRect(), x = parseFloat(getComputedStyle(b, "::before").height) || 0; if (Math.max(r.height, x) < 43.5) say.push(`hard to touch: ${Math.round(Math.max(r.height, x))} px "${b.textContent!.slice(0, 24)}"`); }
      // Words that run into each other.
      for (const group of [".cvg-wheel > span", ".cvg-hits > span > b", ".cvg-hits > span > small"]) { const all = [...host.querySelectorAll(group)].filter(e => shown(e) && getComputedStyle(e).visibility !== "hidden").map(e => { const range = document.createRange(); range.selectNodeContents(e); return { r: range.getBoundingClientRect(), t: e.textContent }; });
        all.forEach((a, i) => all.slice(i + 1).forEach(b => { if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 3) say.push(`words touch: "${a.t}" "${b.t}"`); })); }
      if (/NaN|undefined|null|Infinity/.test(host.textContent!)) say.push("broken text: " + host.textContent);
      if (document.documentElement.scrollWidth > innerWidth) say.push("the page scrolls sideways");
      return [...new Set(say)];
    }, root)).map(s => `${at}: ${s}`));
    if (ring) { const axe = await new AxeBuilder({ page }).include(root).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      // The bar and plates line is the shipped app's, and so is its name.
      for (const x of axe.violations) x.nodes = x.nodes.filter(n => !(x.id === "label-content-name-mismatch" && /aria-controls/.test(n.target.join(" "))));
      for (const x of axe.violations.filter(x => x.nodes.length)) problems.push(`${at}: axe ${x.id} ${x.nodes.slice(0, 3).map(n => `${n.target.join(" ")} ${n.any[0]?.message ?? ""}`).join(" | ")}`); }
    if (state.screen === "muscles") { await page.setViewportSize({ width: state.width ?? 390, height: 2300 }); await page.waitForTimeout(300); await page.screenshot({ path: `${out}/${state.name}_full_${theme}.png` }); }
  } catch (e) { problems.push(`${at}: ${String(e).slice(0, 300)}`); }
  await context.close();
}
const jobs = STATES.filter(s => !only || s.name.includes(only)).flatMap(s => (["light", "dark"] as const).map(theme => () => shoot(s, theme)));
await Promise.all(Array.from({ length: 5 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); }));
await browser.close();
console.log(problems.length ? problems.join("\n") : "No problems");
