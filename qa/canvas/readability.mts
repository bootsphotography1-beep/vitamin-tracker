/** Measures how easy the canvas dashboards are to read, in Chrome, on the running preview build (see capture.mts step 1).
 *  node qa/canvas/readability.mts [variants=h,j,k] [baseUrl]
 *
 *  For every design, tab and theme: the smallest text, the weakest text contrast, the weakest bar contrast, the smallest
 *  target, sideways scroll at 390 and 320 px and with text 30% larger, whether anything moves under Reduce Motion, and axe
 *  (WCAG 2.2 AA). The line chart's own hidden marker (.sl) is left out of the width check. Only what the design draws is measured (.ez, .pl); the app's own cards below it are not. */
import AxeBuilder from "@axe-core/playwright";
import { chromium, devices } from "@playwright/test";
import { openMike, openTab } from "../../tests/e2e/trainTrendsSeed.ts";

const [variantArg = "h,j,k", baseURL = "http://127.0.0.1:5394"] = process.argv.slice(2);
const LIMITS = { text: 14, textContrast: 4.5, barContrast: 3, target: 44 };
const jobs = variantArg.split(",").flatMap(v => ["light", "dark"].flatMap(theme => ["today", "trends"].map(screen => ({ v, theme, screen }))));
const browser = await chromium.launch({ channel: "chrome" });
const rows: Record<string, unknown>[] = [], problems: string[] = [];

async function run({ v, theme, screen }: (typeof jobs)[number]) {
  const context = await browser.newContext({ ...devices["iPhone 13"], baseURL }), page = await context.newPage(), at = `${v} ${screen} ${theme}`;
  try {
    await page.addInitScript(v => { sessionStorage.setItem("mike:canvas-preview", v); sessionStorage.setItem("mike:canvas-preview:bare", "1");
      localStorage.setItem("bloom:nutrition-profile:v1", JSON.stringify({ version: 1, macroSplit: { protein: .32, carbohydrates: .43, totalFat: .25 } })); }, v);
    await openMike(page, { dark: theme === "dark", reduced: true });
    if (screen === "trends") await openTab(page, "Trends");
    await page.locator(`[data-testid=canvas-${screen}]`).first().waitFor();
    await page.waitForTimeout(1200);
    // The macro colors are the hard case, so measure the week in green, and every bar still on its way.
    if (v === "k" && screen === "trends") await page.getByRole("radio", { name: "Protein" }).click();
    if (v !== "k" && screen === "today") await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("bloom:v1")!); s.diary = s.diary.filter((e: { date: string; meal: string }) => e.date !== "2026-12-22" || e.meal !== "dinner"); localStorage.setItem("bloom:v1", JSON.stringify(s)); }).then(() => page.reload()).then(() => page.locator("[data-testid=canvas-today]").first().waitFor()).then(() => page.waitForTimeout(1200));
    const found = await page.evaluate(() => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const rgba = (color: string) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = "#000"; canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r!, g!, b!, a! / 255] as const; };
      const over = (top: readonly number[], under: readonly number[]) => [0, 1, 2].map(i => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
      const light = (c: readonly number[]) => { const [r, g, b] = c.map(x => { const s = x / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }); return .2126 * r! + .7152 * g! + .0722 * b!; };
      const ratio = (a: readonly number[], b: readonly number[]) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + .05) / (y! + .05); };
      const behind = (el: Element | null): number[] => { const stack: (readonly number[])[] = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) stack.push(c); if (c[3] > .99) break; } let base = [255, 255, 255]; for (const c of stack.reverse()) base = over(c, base); return base; };
      const faded = (el: Element) => { let o = 1; for (let e: Element | null = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
      const inside = [...document.querySelectorAll(".mike-today, .mike-stats-stack")].flatMap(s => [...s.querySelectorAll(".cv *")]).filter(e => !e.closest("[inert], .ez-hidden") && (e as HTMLElement).getClientRects().length && getComputedStyle(e).visibility !== "hidden");
      const text = inside.filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim())).map(e => { const s = getComputedStyle(e), bg = behind(e), c = rgba(s.color);
        return { what: e.textContent!.trim().slice(0, 32), size: parseFloat(s.fontSize), ratio: ratio(over([c[0], c[1], c[2], c[3] * faded(e)], bg), bg), off: !!e.closest(":disabled") }; });
      // A bar against the track or card it sits on.
      const bars = inside.filter(e => e.matches(".ez-bar, .ez-column > span:not([data-none])")).map(e => { const own = e.matches(".ez-bar"), s = getComputedStyle(e, own ? "::before" : undefined), under = behind(own ? e : e.parentElement), c = rgba(s.backgroundColor); return { what: e.className || "week bar", ratio: ratio(over(c, under), under) }; });
      const targets = inside.filter(e => e.matches("button, [role=slider]")).map(e => { const b = e.getBoundingClientRect(); return { what: (e.getAttribute("aria-label") ?? e.textContent!).slice(0, 32), w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; });
      const clipped = inside.filter(e => { const s = getComputedStyle(e); return (s.overflowX === "hidden" || s.overflowX === "clip") && e.scrollWidth > e.clientWidth + 1 && e.textContent!.trim(); }).map(e => e.textContent!.trim().slice(0, 32));
      const moving = document.getAnimations().filter(a => (a.effect as KeyframeEffect)?.target?.closest(".cv") && a.playState === "running").length + inside.filter(e => /[1-9]/.test(getComputedStyle(e).transitionDuration)).length;
      return { text, bars, targets, clipped, moving };
    });
    const low = <T,>(list: T[], of: (x: T) => number) => [...list].sort((a, b) => of(a) - of(b))[0];
    const small = low(found.text, t => t.size)!, faint = low(found.text.filter(t => !t.off), t => t.ratio)!, bar = low(found.bars, b => b.ratio), target = low(found.targets, t => Math.min(t.w, t.h))!;
    const wide = () => page.locator(".mike-refresh-surface > .scroll-viewport").evaluate(el => { const edge = el.getBoundingClientRect(); return Math.max(el.scrollWidth - el.clientWidth, ...[...el.querySelectorAll(".cv *")].filter(e => !e.closest(".cv-chips, .ez-hidden, svg, .sl, .ez-bar, .pl-bar, [inert]")).map(e => Math.round(e.getBoundingClientRect().right - edge.right))); });
    const spill: Record<string, number> = { "390": await wide() };
    await page.setViewportSize({ width: 320, height: 700 }); await page.waitForTimeout(300); spill["320"] = await wide();
    await page.setViewportSize({ width: 390, height: 844 }); await page.addStyleTag({ content: "html{font-size:130%!important}" }); await page.waitForTimeout(300); spill["390 text+30%"] = await wide();
    await page.evaluate(() => document.querySelectorAll("style").forEach(s => { if (s.textContent!.includes("130%")) s.remove(); }));
    const axe = await new AxeBuilder({ page }).include(".cv").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    rows.push({ design: at, "smallest text": small.size, "text contrast": +faint.ratio.toFixed(1), "bar contrast": bar ? +bar.ratio.toFixed(1) : "-", "smallest target": `${target.w}x${target.h}`, "past the edge": Object.values(spill).map(n => Math.max(0, n)).join("/"), moving: found.moving, axe: axe.violations.length });
    if (small.size < LIMITS.text) problems.push(`${at}: ${small.size}px "${small.what}"`);
    for (const t of found.text) if (!t.off && t.ratio < LIMITS.textContrast) problems.push(`${at}: contrast ${t.ratio.toFixed(2)} "${t.what}"`);
    for (const b of found.bars) if (b.ratio < LIMITS.barContrast) problems.push(`${at}: bar contrast ${b.ratio.toFixed(2)} ${b.what}`);
    for (const t of found.targets) if (Math.min(t.w, t.h) < LIMITS.target) problems.push(`${at}: target ${t.w}x${t.h} "${t.what}"`);
    for (const c of found.clipped) problems.push(`${at}: clipped "${c}"`);
    for (const [size, by] of Object.entries(spill)) if (by > 0) problems.push(`${at}: ${by}px past the edge at ${size}`);
    if (found.moving) problems.push(`${at}: ${found.moving} still moving under Reduce Motion`);
    for (const x of axe.violations) problems.push(`${at}: axe ${x.id} ${x.nodes.slice(0, 3).map(n => n.target.join(" ")).join(" | ")}`);
  } catch (error) { problems.push(`${at}: ${String(error).slice(0, 400)}`); }
  await context.close();
}
const queue = [...jobs];
await Promise.all(Array.from({ length: Math.min(8, jobs.length) }, async () => { for (let job = queue.shift(); job; job = queue.shift()) await run(job); }));
await browser.close();
console.table(rows.sort((a, b) => String(a.design).localeCompare(String(b.design))));
console.log(problems.length ? `${problems.length} problems\n${[...new Set(problems)].join("\n")}` : "No problems");
process.exitCode = problems.length ? 1 : 0;
