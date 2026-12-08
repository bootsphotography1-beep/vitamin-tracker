import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import axe from "axe-core";
import { TrendChart, TrendInsights, evenDateTicks, type TrendChartProps } from "../src/components/charts/TrendChart";
import { buildDaily, dayNumber, keyFromDay, windowDaily, type TrendPoint } from "../src/components/charts/trendChartModel";

const END = "2026-11-30";
function series(count: number, f: (i: number) => number | null): TrendPoint[] {
  const endDay = dayNumber(END);
  return Array.from({ length: count }, (_, i) => ({ date: keyFromDay(endDay - (count - 1 - i)), value: f(i) }));
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function mount(props: Partial<TrendChartProps> & Pick<TrendChartProps, "points">) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const full: TrendChartProps = { label: "Energy", unit: "kcal", ...props };
  act(() => root.render(<TrendChart {...full} />));
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return host;
}

const q = (host: Element, sel: string) => host.querySelector(sel) as HTMLElement;
const qa = (host: Element, sel: string) => Array.from(host.querySelectorAll(sel)) as HTMLElement[];
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

function key(host: Element, k: string, init: KeyboardEventInit = {}) {
  act(() => {
    q(host, ".mike-trend__plot").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
  });
}
function focusPlot(host: Element) {
  act(() => {
    const plot = q(host, ".mike-trend__plot");
    plot.focus();
    plot.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  });
}
function pointer(host: Element, type: string, clientX: number, init: MouseEventInit = {}, pointerType = "mouse") {
  act(() => {
    const ev = new MouseEvent(type, { bubbles: true, clientX, ...init });
    Object.defineProperty(ev, "pointerType", { value: pointerType });
    q(host, ".mike-trend__plot").dispatchEvent(ev);
  });
}

describe("header", () => {
  it("shows Average and signed Difference with units and the date range", () => {
    const host = mount({ points: series(40, (i) => 2800 + i * 4) });
    const stats = qa(host, ".mike-trend__stat");
    expect(text(stats[0].querySelector(".mike-trend__stat-label"))).toBe("Average");
    expect(text(stats[0].querySelector(".mike-trend__stat-value"))).toMatch(/^2,\d{3} kcal$/);
    expect(text(stats[1].querySelector(".mike-trend__stat-label"))).toBe("Difference");
    // 1M window of a steady climb: positive, signed with +.
    expect(text(stats[1].querySelector(".mike-trend__stat-value"))).toMatch(/^\+\d+ kcal$/);
    expect(text(stats[0].querySelector(".mike-trend__caption"))).toBe("Nov 1 – Nov 30, 2026");
  });

  it("uses a true minus for a falling series", () => {
    const host = mount({ points: series(40, (i) => 200 - i), unit: "lbs" });
    expect(text(q(host, ".mike-trend__stat--end .mike-trend__stat-value"))).toMatch(/^−\d+ lbs$/);
  });
});

describe("drawing", () => {
  it("draws a trend line, faint raw line, grid, labels and date ticks", () => {
    const host = mount({ points: series(60, (i) => 2800 + (i % 7) * 20 + i) });
    expect(qa(host, ".mike-trend__line:not(.mike-trend__line--sample)").length).toBe(1);
    expect(qa(host, ".mike-trend__raw:not(.mike-trend__raw--sample)").length).toBe(1);
    const grid = qa(host, ".mike-trend__grid");
    expect(grid.length).toBeGreaterThanOrEqual(4);
    expect(grid.length).toBeLessThanOrEqual(5);
    // Axis labels sit on the right edge, right-aligned.
    const yLabels = qa(host, "text.mike-trend__axis[text-anchor='end']").filter((t) => t.getAttribute("dy") === "0.32em");
    expect(yLabels).toHaveLength(grid.length);
    const svg = q(host, ".mike-trend__svg");
    for (const t of yLabels) expect(Number(t.getAttribute("x"))).toBeGreaterThan(Number(svg.getAttribute("width")) - 6);
    expect(qa(host, ".mike-trend__tick").length).toBe(6);
    expect(q(host, ".mike-trend__line").getAttribute("pathLength")).toBe("1");
  });

  it("shows point markers only when there are 45 points or fewer", () => {
    const few = mount({ points: series(45, (i) => 100 + i), defaultRange: "All" });
    expect(qa(few, ".mike-trend__svg .mike-trend__marker")).toHaveLength(45);
    cleanup?.();
    const many = mount({ points: series(46, (i) => 100 + i), defaultRange: "All" });
    expect(qa(many, ".mike-trend__svg .mike-trend__marker")).toHaveLength(0);
  });

  it("draws target and band only when asked, and legends them", () => {
    const plain = mount({ points: series(30, () => 100) });
    expect(q(plain, ".mike-trend__target")).toBeNull();
    expect(q(plain, ".mike-trend__svg .mike-trend__band")).toBeNull();
    cleanup?.();
    const host = mount({ points: series(30, (i) => 100 + i), target: 120, band: { min: 110, max: 130 } });
    expect(q(host, ".mike-trend__target")).not.toBeNull();
    expect(text(q(host, ".mike-trend__target-label"))).toBe("Target");
    expect(q(host, ".mike-trend__svg .mike-trend__band")).not.toBeNull();
    const legend = text(q(host, ".mike-trend__legend"));
    for (const word of ["Trend", "Daily", "Target", "Range"]) expect(legend).toContain(word);
  });

  it("with smoothing off draws only the value line (plus the best fit) and legends 'Daily'", () => {
    const host = mount({ points: series(20, (i) => 10 + i), smoothing: "none", unit: "mg" });
    expect(q(host, ".mike-trend__svg .mike-trend__raw")).toBeNull();
    expect(text(q(host, ".mike-trend__legend"))).toBe("DailyBest fit");
  });

  it("draws a dashed best-fit curve through the logged values, and none when turned off", () => {
    const host = mount({ points: series(20, (i) => 10 + i + (i % 3)), smoothing: "none", unit: "mg" });
    expect(host.querySelectorAll(".mike-trend__svg .mike-trend__fit").length).toBe(1);
    cleanup?.();
    const off = mount({ points: series(20, (i) => 10 + i), smoothing: "none", unit: "mg", showFit: false });
    expect(q(off, ".mike-trend__svg .mike-trend__fit")).toBeNull();
    expect(text(q(off, ".mike-trend__legend"))).toBe("Daily");
  });

  it("leaves gaps for unlogged days and never turns them into zeros", () => {
    const pts = series(30, (i) => (i >= 10 && i <= 14 ? null : 100 + i));
    const host = mount({ points: pts });
    expect(qa(host, ".mike-trend__svg .mike-trend__raw")).toHaveLength(2);
    expect(qa(host, ".mike-trend__svg .mike-trend__marker")).toHaveLength(25);
    const rows = qa(host, "table.mike-trend__sr tbody tr");
    expect(rows).toHaveLength(30);
    const missing = rows.filter((r) => text(r).includes("Not logged"));
    expect(missing).toHaveLength(5);
    for (const r of missing) expect(text(r)).not.toMatch(/\b0 kcal/);
    // average ignores the gap rather than counting it as 0
    const avg = Number(text(q(host, ".mike-trend__stat-value")).replace(/[^\d]/g, "").slice(0, 3));
    expect(avg).toBeGreaterThan(100);
  });
});

describe("range control", () => {
  it("offers 1W 1M 3M 6M 1Y All in a pill and disables ranges longer than the history", () => {
    const host = mount({ points: series(20, (i) => 100 + i) });
    const btns = qa(host, ".mike-trend__range-btn");
    expect(btns.map((b) => b.firstChild?.textContent)).toEqual(["1W", "1M", "3M", "6M", "1Y", "All"]);
    const disabled = btns.filter((b) => b.getAttribute("aria-disabled") === "true");
    expect(disabled.map((b) => b.firstChild?.textContent)).toEqual(["1M", "3M", "6M", "1Y"]);
    for (const b of disabled) {
      expect(b.getAttribute("data-tip")).toBe("Only 20 days logged");
      expect(text(b)).toContain("unavailable. Only 20 days logged");
    }
    // 1M is the default but not available, so the chart honestly shows All.
    expect(btns.find((b) => b.getAttribute("aria-pressed") === "true")?.firstChild?.textContent).toBe("All");
  });

  it("does nothing but explain when a disabled range is pressed", () => {
    const host = mount({ points: series(20, (i) => 100 + i) });
    const onThreeMonths = qa(host, ".mike-trend__range-btn")[2];
    act(() => onThreeMonths.click());
    expect(text(q(host, "[role='status'].mike-trend__note"))).toBe("Only 20 days logged");
    expect(qa(host, ".mike-trend__range-btn").find((b) => b.getAttribute("aria-pressed") === "true")?.firstChild?.textContent).toBe("All");
  });

  it("switches range, narrows the window and reports the change", () => {
    const onRangeChange = vi.fn();
    const host = mount({ points: series(200, (i) => 100 + (i % 11)), onRangeChange, defaultRange: "6M" });
    expect(text(q(host, ".mike-trend__caption"))).toBe("Jun 4 – Nov 30, 2026");
    act(() => qa(host, ".mike-trend__range-btn")[0].click());
    expect(onRangeChange).toHaveBeenCalledWith("1W");
    expect(text(q(host, ".mike-trend__caption"))).toBe("Nov 24 – Nov 30, 2026");
    expect(qa(host, "table.mike-trend__sr tbody tr")).toHaveLength(7);
    // Past a week the x ticks cover the right dates and the line is redrawn.
    expect(qa(host, ".mike-trend__svg .mike-trend__line")).toHaveLength(1);
  });

  it("is controllable", () => {
    const onRangeChange = vi.fn();
    const host = mount({ points: series(100, (i) => i), range: "3M", onRangeChange });
    act(() => qa(host, ".mike-trend__range-btn")[1].click());
    expect(onRangeChange).toHaveBeenCalledWith("1M");
    // controlled: the parent did not change `range`, so the chart still shows 3M
    expect(qa(host, ".mike-trend__range-btn").find((b) => b.getAttribute("aria-pressed") === "true")?.firstChild?.textContent).toBe("3M");
  });

  it("can be hidden (compact weight card)", () => {
    const host = mount({ points: series(20, (i) => i), compact: true, showRange: false });
    expect(q(host, ".mike-trend__range")).toBeNull();
    expect(q(host, ".mike-trend__legend")).toBeNull();
    expect(q(host, ".mike-trend-insights")).toBeNull();
    expect(Number(q(host, ".mike-trend__svg").getAttribute("height"))).toBeLessThan(200);
  });
});

describe("honest short and empty history", () => {
  it("says there is nothing yet and shows dashes, not zeros", () => {
    const host = mount({ points: [] });
    expect(text(q(host, ".mike-trend__note--empty"))).toContain("No entries yet");
    expect(q(host, ".mike-trend__svg")).toBeNull();
    expect(q(host, ".mike-trend__range")).toBeNull();
    expect(text(q(host, ".mike-trend__stats"))).toContain("—");
    expect(text(q(host, ".mike-trend__stats"))).not.toMatch(/\b0 kcal/);
  });

  it("treats all-null points as empty", () => {
    const host = mount({ points: series(10, () => null) });
    expect(q(host, ".mike-trend__note--empty")).not.toBeNull();
  });

  it("says so when only one day is logged, and has no difference", () => {
    const host = mount({ points: series(1, () => 2100) });
    expect(text(host)).toContain("One day logged so far");
    expect(q(host, ".mike-trend__svg .mike-trend__marker")).not.toBeNull();
    expect(q(host, ".mike-trend__svg .mike-trend__line")).toBeNull();
    expect(text(q(host, ".mike-trend__stat--end .mike-trend__stat-value"))).toContain("—");
  });

  it("flags an early read below a week", () => {
    const host = mount({ points: series(4, (i) => 100 + i) });
    expect(text(host)).toContain("Early read: only 4 days logged");
  });

  it("stays silent about history once a week is logged", () => {
    const host = mount({ points: series(7, (i) => 100 + i) });
    expect(text(host)).not.toContain("Early read");
  });
});

describe("crosshair", () => {
  it("follows the pointer and shows date, daily and trend values", () => {
    const host = mount({ points: series(30, (i) => 100 + i), defaultRange: "All" });
    expect(q(host, ".mike-trend__cross")).toBeNull();
    pointer(host, "pointermove", 10_000);
    expect(q(host, ".mike-trend__cross-line")).not.toBeNull();
    const tip = text(q(host, ".mike-trend__tip"));
    expect(tip).toContain("Mon, Nov 30, 2026");
    expect(tip).toMatch(/Daily\s*129 kcal/);
    expect(tip).toMatch(/Trend\s*\d+ kcal/);
    pointer(host, "pointermove", -10_000);
    expect(text(q(host, ".mike-trend__tip"))).toContain("Sun, Nov 1, 2026");
    pointer(host, "pointerout", 0); // React derives onPointerLeave from pointerout
    expect(q(host, ".mike-trend__cross")).toBeNull();
  });

  it("says 'Not logged' for a gap day instead of a number", () => {
    const host = mount({ points: series(30, (i) => (i === 29 ? null : 100 + i)), defaultRange: "All" });
    pointer(host, "pointermove", 10_000);
    expect(text(q(host, ".mike-trend__tip"))).toContain("Not logged");
  });

  it("scrubs with a finger and lets go when the finger lifts", () => {
    const host = mount({ points: series(30, (i) => 100 + i), defaultRange: "All" });
    pointer(host, "pointerdown", 300, { buttons: 1 }, "touch");
    expect(q(host, ".mike-trend__cross")).not.toBeNull();
    pointer(host, "pointerup", 300, {}, "touch");
    // pointerType is read from the synthetic event; a touch pointerup ends the scrub
    expect(q(host, ".mike-trend__cross")).toBeNull();
  });

  it("is reachable and operable by keyboard, and announces what it shows", () => {
    const host = mount({ points: series(30, (i) => 100 + i), defaultRange: "All" });
    const plot = q(host, ".mike-trend__plot");
    expect(plot.getAttribute("tabindex")).toBe("0");
    expect(plot.getAttribute("role")).toBe("group");
    expect(plot.getAttribute("aria-label")).toBe("Energy chart");
    const hint = document.getElementById(plot.getAttribute("aria-describedby") ?? "");
    expect(text(hint)).toContain("arrow keys");
    focusPlot(host);
    expect(q(host, ".mike-trend__cross")).not.toBeNull();
    key(host, "ArrowLeft");
    expect(text(q(host, "[aria-live='polite']"))).toContain("Sun, Nov 29, 2026");
    key(host, "ArrowLeft", { shiftKey: true });
    expect(text(q(host, "[aria-live='polite']"))).toContain("Sun, Nov 22, 2026");
    key(host, "Home");
    expect(text(q(host, "[aria-live='polite']"))).toContain("Nov 1, 2026");
    expect(text(q(host, "[aria-live='polite']"))).toMatch(/Daily 100 kcal/);
    key(host, "Escape");
    expect(q(host, ".mike-trend__cross")).toBeNull();
  });

  it("drops the crosshair when the range changes", () => {
    const host = mount({ points: series(60, (i) => 100 + i), defaultRange: "3M" });
    pointer(host, "pointermove", 300);
    expect(q(host, ".mike-trend__cross")).not.toBeNull();
    act(() => qa(host, ".mike-trend__range-btn")[0].click());
    expect(q(host, ".mike-trend__cross")).toBeNull();
  });
});

describe("Insights & data", () => {
  it("lists 3, 7, 14 and 30 days with sparkline, signed change and direction word", () => {
    const host = mount({ points: series(60, (i) => 300 + i * 3), unit: "kcal" });
    expect(text(q(host, ".mike-trend-insights__title"))).toBe("Insights & data");
    const rows = qa(host, ".mike-trend-insights__row");
    expect(rows.map((r) => text(r.querySelector(".mike-trend-insights__period")))).toEqual(["3-day", "7-day", "14-day", "30-day"]);
    for (const r of rows) {
      expect(r.querySelector("svg.mike-trend-spark")?.getAttribute("width")).toBe("64");
      expect(r.querySelector("svg.mike-trend-spark")?.getAttribute("height")).toBe("16");
      expect(text(r.querySelector(".mike-trend-insights__change"))).toMatch(/^\+\d+ kcal$/);
      expect(text(r.querySelector(".mike-trend-insights__dir"))).toBe("Up");
      expect(r.querySelector(".mike-trend-insights__glyph svg")).not.toBeNull();
    }
    expect(text(q(host, ".mike-trend-insights__through"))).toBe("Through Nov 30, 2026");
  });

  it("reads Down for a falling series and Steady for a flat one", () => {
    const down = mount({ points: series(60, (i) => 300 - i * 3) });
    expect(qa(down, ".mike-trend-insights__dir").map((d) => text(d))).toEqual(["Down", "Down", "Down", "Down"]);
    cleanup?.();
    const flat = mount({ points: series(60, () => 300) });
    expect(qa(flat, ".mike-trend-insights__dir").map((d) => text(d))).toEqual(["Steady", "Steady", "Steady", "Steady"]);
    expect(text(q(flat, ".mike-trend-insights__change"))).toMatch(/^0 kcal$/);
  });

  it("says 'Not enough data' for a period longer than the history, with no glyph", () => {
    const host = mount({ points: series(10, (i) => 100 + i) });
    const rows = qa(host, ".mike-trend-insights__row");
    expect(text(rows[2].querySelector(".mike-trend-insights__dir"))).toBe("Not enough data");
    expect(rows[2].querySelector(".mike-trend-insights__glyph")).toBeNull();
    expect(text(rows[3].querySelector(".mike-trend-insights__change"))).toContain("—");
  });

  it("works on its own and honours a custom steady threshold", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<TrendInsights points={series(60, (i) => 80 + i * 0.1)} label="Weight" unit="lbs" steadyBelow={5} headingLevel={2} />));
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };
    expect(q(host, "h2.mike-trend-insights__title")).not.toBeNull();
    expect(text(q(host, ".mike-trend-insights__subtitle"))).toBe("Weight changes");
    expect(qa(host, ".mike-trend-insights__dir").every((d) => text(d) === "Steady")).toBe(true);
  });
});

describe("accessibility", () => {
  it("follows each chart with a visually hidden data table", () => {
    const host = mount({ points: series(14, (i) => 50 + i), label: "Protein", unit: "g" });
    const table = q(host, "table.mike-trend__sr");
    expect(text(table.querySelector("caption"))).toBe("Protein, Nov 17 – Nov 30, 2026");
    expect(qa(table, "thead th").map((h) => text(h))).toEqual(["Date", "Daily", "Trend"]);
    expect(qa(table, "tbody tr")).toHaveLength(14);
    // The table comes after the interactive plot in reading order.
    expect(q(host, ".mike-trend__plot").compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q(host, ".mike-trend__svg").getAttribute("aria-hidden")).toBe("true");
  });

  it("has no axe violations (structure, names, roles; contrast is checked on tokens below)", async () => {
    const host = mount({ points: series(60, (i) => 300 + i * 2 + (i % 5)), target: 380, band: { min: 340, max: 420 } });
    const result = await axe.run(host, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(" | ")}`)).toEqual([]);
  });

  it("has no axe violations in the empty and short states either", async () => {
    for (const pts of [[], series(1, () => 5), series(4, (i) => i + 1)]) {
      const host = mount({ points: pts });
      const result = await axe.run(host, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
      expect(result.violations.map((v) => v.id)).toEqual([]);
      cleanup?.();
    }
  });
});

// ---------- stylesheet audit ----------

const css = readFileSync(resolve(process.cwd(), "src/styles/charts.css"), "utf8");
const appCss = readFileSync(resolve(process.cwd(), "src/styles/app.css"), "utf8");

function rule(selector: string): string {
  const esc = selector.replace(/[.[\]*]/g, "\\$&");
  const m = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css);
  if (!m) throw new Error(`no rule for ${selector}`);
  return m[1];
}

describe("stylesheet follows plan §8.2", () => {
  it("is imported by the chart and uses tokens only (no hex, no violet/lavender, no red/green judgement)", () => {
    expect(readFileSync(resolve(process.cwd(), "src/components/charts/TrendChart.tsx"), "utf8")).toContain('import "../../styles/charts.css"');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/violet|lavender|purple|indigo/i);
    expect(css).not.toMatch(/--mike-(validation|fat|success|coral)/);
    expect(css).not.toMatch(/\brgba?\(/);
  });

  it("types the header at 13/500 labels, 28/700 values, 13/500 caption", () => {
    expect(rule(".mike-trend__stat-label")).toMatch(/font-size: 13px[\s\S]*font-weight: 500[\s\S]*var\(--mike-ink-2\)/);
    expect(rule(".mike-trend__stat-value")).toMatch(/font-size: 28px[\s\S]*font-weight: 700/);
    expect(rule(".mike-trend__stat-value")).toContain("tabular-nums");
    expect(rule(".mike-trend__unit")).toMatch(/font-size: 13px[\s\S]*font-weight: 500[\s\S]*var\(--mike-ink-2\)/);
    expect(rule(".mike-trend__caption")).toMatch(/font-size: 13px[\s\S]*font-weight: 500[\s\S]*var\(--mike-ink-3\)/);
    expect(rule(".mike-trend-insights__title")).toMatch(/font-size: 18px[\s\S]*font-weight: 600/);
  });

  it("styles the lines, band, grid and axis exactly as specified", () => {
    expect(rule(".mike-trend__line")).toMatch(/stroke: var\(--mike-accent\)[\s\S]*stroke-width: 2;/);
    expect(rule(".mike-trend__marker")).toMatch(/fill: var\(--mike-surface\)[\s\S]*stroke: var\(--mike-accent\)[\s\S]*stroke-width: 1\.5/);
    expect(rule(".mike-trend__raw")).toMatch(/stroke: var\(--mike-ink-3\)[\s\S]*stroke-opacity: 0\.45[\s\S]*stroke-width: 1\.5/);
    expect(rule(".mike-trend__band")).toMatch(/fill: var\(--mike-accent\)[\s\S]*fill-opacity: 0\.12/);
    expect(rule(".mike-trend__target")).toMatch(/stroke: var\(--mike-ink-2\)[\s\S]*stroke-width: 1;[\s\S]*stroke-dasharray: 5 4/);
    // R6-WEB: the grid uses ink-3 at 75% in both schemes (the --mike-rule token was about 1.2:1 on the light card).
    expect(rule(".mike-trend__grid")).toMatch(/stroke: var\(--mike-ink-3\)[\s\S]*stroke-opacity: 0\.75[\s\S]*stroke-width: 1;[\s\S]*stroke-dasharray: 2 4/);
    expect(rule(".mike-trend__axis")).toMatch(/fill: var\(--mike-ink-3\)[\s\S]*font-size: 12px[\s\S]*font-weight: 500/);
  });

  it("paints the range pill with cta / on-cta on a sunken track", () => {
    expect(rule(".mike-trend__range")).toContain("background: var(--mike-sunken)");
    expect(rule('.mike-trend__range-btn[aria-pressed="true"]')).toMatch(/background: var\(--mike-cta\)[\s\S]*color: var\(--mike-on-cta\)/);
  });

  it("draws in over 400ms with the standard curve, and not at all under reduced motion", () => {
    expect(rule(".mike-trend__line")).toContain("animation: mike-trend-draw 400ms cubic-bezier(0.2, 0.8, 0.2, 1)");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.mike-trend__line,[\s\S]*\.mike-trend__marker \{[\s\S]*animation: none/);
  });

  it("lets vertical swipes scroll while horizontal drags scrub, and grows hit areas for touch", () => {
    expect(rule(".mike-trend__plot")).toContain("touch-action: pan-y");
    expect(css).toMatch(/@media \(pointer: coarse\) \{[\s\S]*min-height: 44px/);
  });
});

// ---------- token contrast (light + dark) ----------

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--mike-([a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})/g)) out[m[1]] = m[2];
  return out;
}
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const light = tokens(appCss.slice(appCss.indexOf(":root {"), appCss.indexOf("@media (prefers-color-scheme: dark)")));
const darkStart = appCss.indexOf(':root[data-theme="dark"]');
const dark = tokens(appCss.slice(darkStart, appCss.indexOf("}", darkStart)));

describe.each([["light", light], ["dark", dark]] as const)("%s token contrast for the chart", (_name, t) => {
  it("reads the Stone & Tide tokens", () => {
    for (const k of ["surface", "sunken", "ink", "ink-2", "ink-3", "accent", "cta", "on-cta", "rule"]) expect(t[k]).toBeTruthy();
  });
  it("keeps every chart text pair at 4.5:1 or better", () => {
    const pairs: [string, string][] = [
      ["ink", "surface"], ["ink-2", "surface"], ["ink-3", "surface"], ["ink-3", "sunken"], ["ink-2", "sunken"],
      ["on-cta", "cta"], ["accent", "surface"],
    ];
    for (const [fg, bg] of pairs) expect(ratio(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
  it("keeps graphics (trend line, markers, active pill) at 3:1 or better", () => {
    expect(ratio(t.accent, t.surface)).toBeGreaterThanOrEqual(3);
    expect(ratio(t.cta, t.sunken)).toBeGreaterThanOrEqual(3);
  });
});

describe("x-axis date ticks", () => {
  /** One entry per calendar day, ending on END, as windowDaily returns them. */
  const days = (count: number) => series(count, () => 1).map((p) => ({ date: p.date }));

  it.each([7, 14, 30, 90])("uses one constant day step for a %i-day range, on every budget", (count) => {
    for (const max of [3, 4, 5, 6]) {
      const ticks = evenDateTicks(days(count), max);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      expect(ticks.length).toBeLessThanOrEqual(max);
      const dayIdx = ticks.map((t) => dayNumber(days(count)[t.index].date));
      const steps = dayIdx.slice(1).map((d, k) => d - dayIdx[k]);
      expect(new Set(steps).size).toBe(1);
      expect(steps[0]).toBeGreaterThan(0);
      // The newest day always carries a label, and the first tick is aligned to the same step.
      expect(ticks[ticks.length - 1].index).toBe(count - 1);
      expect((count - 1 - ticks[0].index) % steps[0]).toBe(0);
    }
  });

  it("never skips irregularly: Nov 29 to Dec 1 style gaps cannot happen", () => {
    const ticks = evenDateTicks(days(30), 6);
    const labels = ticks.map((t) => t.label);
    expect(labels[labels.length - 1]).toBe("Nov 30");
    const gaps = ticks.slice(1).map((t, k) => t.index - ticks[k].index);
    expect(new Set(gaps).size).toBe(1);
  });

  it("gives 30 days six labels at a five-day step, and 90 days six at fifteen", () => {
    expect(evenDateTicks(days(30), 6).map((t) => t.index)).toEqual([4, 9, 14, 19, 24, 29]);
    expect(evenDateTicks(days(90), 6).map((t) => t.index)).toEqual([14, 29, 44, 59, 74, 89]);
  });

  it("anchors the first label start, the last end, and handles one day", () => {
    const ticks = evenDateTicks(days(60), 6);
    expect(ticks[0].anchor).toBe("start");
    expect(ticks[ticks.length - 1].anchor).toBe("end");
    expect(evenDateTicks(days(1), 6)).toEqual([{ index: 0, label: "Nov 30", anchor: "middle" }]);
    expect(evenDateTicks([], 6)).toEqual([]);
  });

  it("keeps the chart's own ticks on constant steps for the real ranges", () => {
    const daily = buildDaily(series(120, (i) => 100 + i));
    for (const range of ["1W", "1M", "3M"] as const) {
      const win = windowDaily(daily, range);
      const ticks = evenDateTicks(win, 6);
      const gaps = ticks.slice(1).map((t, k) => t.index - ticks[k].index);
      expect(new Set(gaps).size).toBe(1);
    }
  });
});
