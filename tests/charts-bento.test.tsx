import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardInsights } from "../src/components/DashboardInsights";
import { CHART_METRIC_TITLE, WHY_IT_MATTERS } from "../src/lib/chartInsights";
import type { DashboardInsightDay, DashboardInsights as InsightsModel } from "../src/lib/dashboardInsights";
import type { buildDiaryHistory } from "../src/lib/nutrition";
import type { NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";
import type { MacroTargets } from "../src/lib/chartInsights";
import { dayNumber, keyFromDay } from "../src/components/charts/trendChartModel";

/* The phone Charts bento and its detail page (round 10 E, AC15–AC17; reshaped
 * 2026-12-07 into the unified Charts page).
 *
 *  The unified page keeps one bento card — Calories (today's macros and micros
 *  sit in the Macros and Micros ring cards above, so the per-macro cards are
 *  not repeated). Pinned here:
 *   - one shared range row drives the Calories card;
 *   - the card is a real button that pushes ChartDetailPage inside PushedPage;
 *   - the detail page starts on the shared range and has its own range row;
 *   - it shows "What this means", the verbatim "Why it matters", and the
 *     existing 3/7/14/30-day change table below both;
 *   - Back and Escape leave through PushedPage's pop, never an instant unmount;
 *   - sparse data says so and never invents a change. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode) {
  const host = document.createElement("div");
  host.className = "phone-shell";
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted = { root, host };
  return host;
}
afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

const END = "2026-12-07";
const END_DAY = dayNumber(END);
const dateKey = (age: number) => keyFromDay(END_DAY - age);

/** One diary day for the history: complete energy and macros unless a field is null. */
function historyDay(date: string, kcal: number | null, protein: number | null, carbs: number | null, fat: number | null) {
  const total = (id: NutrientId, sum: number | null): NutrientTotal =>
    ({ id, label: id, unit: "", sum, complete: sum !== null }) as NutrientTotal;
  return {
    energy: total("energy", kcal),
    protein: total("protein", protein),
    carbohydrates: total("carbohydrates", carbs),
    totalFat: total("totalFat", fat),
  } as unknown as Record<NutrientId, NutrientTotal>;
}

/** `count` logged days ending on END. `f(age)` gives the day's numbers; a null
 *  field makes that macro partial for the day. */
function history(count: number, f: (age: number) => [number | null, number | null, number | null, number | null]) {
  const out = new Map<string, Record<NutrientId, NutrientTotal>>();
  for (let age = count - 1; age >= 0; age -= 1) {
    const [kcal, protein, carbs, fat] = f(age);
    out.set(dateKey(age), historyDay(dateKey(age), kcal, protein, carbs, fat));
  }
  return out as unknown as ReturnType<typeof buildDiaryHistory>;
}

/** Seven quiet days ending on END; the history carries the data. */
function quietModel(): InsightsModel {
  const day = (age: number): DashboardInsightDay => ({
    dateKey: dateKey(age), energy: null, protein: null, carbs: null, fat: null, hasEntries: false,
    energyComplete: false, proteinComplete: false, carbsComplete: false, fatComplete: false,
  });
  const days = Array.from({ length: 7 }, (_, i) => day(6 - i));
  return { days, selectedDay: days[6] };
}

const steady = () => [1842, 92, 214, 63] as const;

function mountBento(options: { history?: ReturnType<typeof buildDiaryHistory>; macroTargets?: MacroTargets | null; targetKcal?: number } = {}) {
  const onNavigateNutrients = vi.fn();
  const onNavigatePreferences = vi.fn();
  const host = mount(createElement(DashboardInsights, {
    model: quietModel(), history: options.history ?? history(120, steady), targetKcal: options.targetKcal ?? 2100,
    weightText: "—", macroTargets: options.macroTargets ?? null, onNavigateNutrients, onNavigatePreferences,
  }));
  return { host, onNavigateNutrients, onNavigatePreferences };
}

const cards = (host: Element) => Array.from(host.querySelectorAll<HTMLButtonElement>(".chart-bento-card"));
const card = (host: Element) => host.querySelector<HTMLButtonElement>('.chart-bento-card[data-metric="calories"]')!;
const rangeRow = (host: Element) => host.querySelector('[aria-label="Charts range"]')!;
const rangeButton = (row: Element, id: string) =>
  Array.from(row.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.firstChild?.textContent === id)!;
const pressed = (row: Element | null) =>
  row ? Array.from(row.querySelectorAll<HTMLButtonElement>('[aria-pressed="true"]')).map((button) => button.firstChild?.textContent) : [];
const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();

const detail = () => document.body.querySelector<HTMLElement>('[data-testid="pushed-page"] [data-testid="chart-detail-page"]');
const pushedScreen = () => document.body.querySelector<HTMLElement>('[data-testid="pushed-page-screen"]');
const detailRangeRow = () => detail()?.querySelector(".mike-trend__range") ?? null;

/** Let PushedPage's two-frame push start painting. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}
function endPop() {
  const el = pushedScreen();
  expect(el).not.toBeNull();
  act(() => {
    const event = new Event("transitionend", { bubbles: true });
    Object.assign(event, { propertyName: "transform" });
    el!.dispatchEvent(event);
  });
}
function click(el: Element) {
  act(() => (el as HTMLElement).click());
}

describe("the Charts bento", () => {
  it("is one shared range row and the Calories card, wide over both columns", () => {
    const { host } = mountBento();
    const row = rangeRow(host);
    expect(row.getAttribute("role")).toBe("group");
    expect(Array.from(row.querySelectorAll("button")).map((button) => button.firstChild?.textContent)).toEqual(["1W", "1M", "3M", "6M", "1Y", "All"]);
    expect(cards(host).map((c) => c.getAttribute("data-metric"))).toEqual(["calories"]);
    expect(card(host).classList.contains("chart-bento-card--wide")).toBe(true);
    // The per-macro cards are not repeated next to the Macros ring card.
    expect(host.querySelectorAll(".chart-bento-card--balance")).toHaveLength(0);
    // The card is a real button with an accessible name and a description of where it leads.
    const c = card(host);
    expect(c.tagName).toBe("BUTTON");
    expect(c.getAttribute("type")).toBe("button");
    expect(c.getAttribute("aria-haspopup")).toBe("dialog");
    expect(text(c)).toContain("Opens details.");
  });

  it("starts on 1M and draws the card from that range", () => {
    const { host } = mountBento();
    expect(pressed(rangeRow(host))).toEqual(["1M"]);
    expect(card(host).getAttribute("data-range")).toBe("1M");
    expect(text(card(host).querySelector(".chart-bento-val"))).toBe("1,842kcal avg");
  });

  it("the shared range row drives the Calories card", () => {
    const { host } = mountBento({
      // The last thirty days at the new numbers, the ninety before them at the old ones.
      history: history(120, (age) => (age < 30 ? [2000, 120, 260, 80] : [1500, 60, 150, 40])),
    });
    click(rangeButton(rangeRow(host), "1W"));
    expect(pressed(rangeRow(host))).toEqual(["1W"]);
    expect(card(host).getAttribute("data-range")).toBe("1W");
    expect(text(card(host).querySelector(".chart-bento-val"))).toBe("2,000kcal avg");

    click(rangeButton(rangeRow(host), "3M"));
    expect(pressed(rangeRow(host))).toEqual(["3M"]);
    expect(card(host).getAttribute("data-range")).toBe("3M");
    // Ninety days: thirty at the new numbers and sixty at the old ones.
    expect(text(card(host).querySelector(".chart-bento-val"))).toBe("1,667kcal avg");
  });

  it("hides the charts from the desktop layout and keeps the desktop cards working", () => {
    const { host, onNavigateNutrients, onNavigatePreferences } = mountBento();
    const desktop = host.querySelectorAll<HTMLButtonElement>(".mike-insight-card");
    expect(desktop).toHaveLength(2);
    click(desktop[0]);
    click(desktop[1]);
    expect(onNavigateNutrients).toHaveBeenCalledOnce();
    expect(onNavigatePreferences).toHaveBeenCalledOnce();
    expect(detail()).toBeNull();
  });

  it("offers a range only when some series is long enough, and explains the rest", () => {
    const { host } = mountBento({ history: history(10, steady) });
    const row = rangeRow(host);
    const month = rangeButton(row, "1M");
    expect(month.getAttribute("aria-disabled")).toBe("true");
    expect(text(month)).toContain("1 month unavailable. Only 10 days logged");
    expect(pressed(row)).toEqual(["All"]);
    expect(rangeButton(row, "All").hasAttribute("aria-disabled")).toBe(false);
    click(month);
    expect(text(host.querySelector('[role="status"].chart-bento-notice'))).toBe("Only 10 days logged");
    expect(pressed(row)).toEqual(["All"]);
  });

  it("shows the goal and the change", () => {
    const { host } = mountBento();
    expect(text(card(host).querySelector(".chart-bento-foot-target"))).toBe("Goal 2,100 kcal · 88%");
  });

  it("reads the change against the prior period, or says steady", () => {
    const { host } = mountBento({
      history: history(90, (age) => (age < 30 ? [1842, 92, 214, 63] : [2000, 92, 214, 63])),
    });
    expect(text(card(host).querySelector(".chart-bento-change"))).toBe("▼ 8% vs prior month");
    expect(card(host).querySelector(".chart-bento-change")?.classList.contains("is-down")).toBe(true);
  });
});

describe("the Calories card opens its detail page in PushedPage", () => {
  it("pushes ChartDetailPage, with the existing TrendChart, onto the body", async () => {
    const { host } = mountBento();
    expect(detail()).toBeNull();
    click(card(host));
    await settle();
    const page = detail()!;
    expect(page).not.toBeNull();
    expect(pushedScreen()?.contains(page)).toBe(true);
    expect(page.getAttribute("role")).toBe("dialog");
    expect(page.getAttribute("aria-modal")).toBe("true");
    expect(page.getAttribute("data-metric")).toBe("calories");
    expect(text(page.querySelector(".chart-detail-title"))).toBe(CHART_METRIC_TITLE.calories);
    const trend = page.querySelector(".mike-trend")!;
    expect(trend.getAttribute("aria-label")).toBe("Calories trend");
    expect(trend.querySelector(".mike-trend__plot")).not.toBeNull();
    expect(trend.querySelector(".mike-trend__target")).not.toBeNull();
  });

  it("starts the detail page's own range row on the shared range", async () => {
    const { host } = mountBento();
    click(rangeButton(rangeRow(host), "3M"));
    click(card(host));
    await settle();
    expect(pressed(detailRangeRow())).toEqual(["3M"]);
    expect(text(detail()?.querySelector(".chart-detail-caption"))).toBe("Average · Sep 9 – Dec 7, 2026");

    // Its row is its own: changing it does not move the shared one.
    click(detailRangeRow()!.querySelectorAll(".mike-trend__range-btn")[0]);
    expect(pressed(detailRangeRow())).toEqual(["1W"]);
    expect(pressed(rangeRow(host))).toEqual(["3M"]);
    expect(text(detail()?.querySelector(".chart-detail-caption"))).toBe("Average · Dec 1 – Dec 7, 2026");
  });

  it("shows the big average, its unit and the change against the prior period", async () => {
    const { host } = mountBento({
      history: history(90, (age) => (age < 30 ? [1842, 92, 214, 63] : [1700, 80, 200, 60])),
    });
    click(card(host));
    await settle();
    expect(text(detail()?.querySelector(".chart-detail-big"))).toBe("1,842");
    expect(text(detail()?.querySelector(".chart-detail-unit"))).toBe("kcal a day");
    expect(text(detail()?.querySelector(".chart-detail-change"))).toBe("▲ 8% vs prior month");
  });

  it("shows 'What this means' with the three rows", async () => {
    const { host } = mountBento();
    click(card(host));
    await settle();
    const page = detail()!;
    expect(text(page.querySelector("#chart-detail-means"))).toBe("What this means");
    const rows = Array.from(page.querySelectorAll(".chart-detail-row"));
    expect(rows).toHaveLength(3);
    expect(text(rows[0])).toMatch(/^88% of your 2,100 kcal goal/);
    expect(text(rows[0])).toMatch(/under it on 30 of 30 logged days/);
    expect(text(rows[1])).toMatch(/^Steady vs the prior month/);
    expect(text(rows[2])).toMatch(/^Highest day: .* · 1,842 kcal/);
    expect(text(rows[2])).toMatch(/Lowest: .* · 1,842 kcal/);
  });

  it("shows the verbatim 'Why it matters' copy", async () => {
    const { host } = mountBento();
    click(card(host));
    await settle();
    const page = detail()!;
    expect(text(page.querySelector("#chart-detail-why"))).toBe("Why it matters");
    expect(text(page.querySelector(".chart-detail-why"))).toBe(WHY_IT_MATTERS.calories);
  });

  it("puts the existing 3/7/14/30-day change table below both cards", async () => {
    const { host } = mountBento();
    click(card(host));
    await settle();
    const page = detail()!;
    const periods = Array.from(page.querySelectorAll(".chart-detail-insights .mike-trend-insights__period")).map(text);
    expect(periods).toEqual(["3-day", "7-day", "14-day", "30-day"]);
    // The table is rendered once, below "Why it matters", which follows "What this means".
    expect(page.querySelectorAll(".mike-trend-insights")).toHaveLength(1);
    const means = page.querySelector("#chart-detail-means")!;
    const why = page.querySelector("#chart-detail-why")!;
    const table = page.querySelector(".chart-detail-insights")!;
    expect(means.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(why.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(table.querySelector(".mike-trend-insights__subtitle")?.textContent).toBe("Calories changes");
  });
});

describe("closing the detail page", () => {
  it("Back plays PushedPage's pop, then unmounts and returns focus to the card", async () => {
    const { host } = mountBento();
    const target = card(host);
    click(target);
    await settle();
    expect(detail()).not.toBeNull();
    click(detail()!.querySelector(".chart-detail-back")!);
    // Still mounted: the 260 ms pop is playing, not an instant unmount.
    expect(detail()).not.toBeNull();
    expect(pushedScreen()!.style.transition).toContain("260ms");
    expect(pushedScreen()!.style.transform).toBe("translateX(100%)");
    endPop();
    expect(detail()).toBeNull();
    expect(pushedScreen()).toBeNull();
    expect(document.activeElement).toBe(target);
    // The next open starts from a fresh page.
    click(card(host));
    await settle();
    expect(detail()?.getAttribute("data-metric")).toBe("calories");
  });

  it("Escape closes the same way", async () => {
    const { host } = mountBento();
    const target = card(host);
    click(target);
    await settle();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(pushedScreen()!.style.transition).toContain("260ms");
    endPop();
    expect(detail()).toBeNull();
    expect(document.activeElement).toBe(target);
  });

  it("stays mounted until the pop lands when the 320 ms backstop fires", async () => {
    const { host } = mountBento();
    click(card(host));
    await settle();
    click(detail()!.querySelector(".chart-detail-back")!);
    expect(detail()).not.toBeNull();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    expect(detail()).toBeNull();
  });
});

describe("sparse data stays honest in the bento", () => {
  it("shows the value it has and says a trend needs three days", () => {
    const { host } = mountBento({ history: history(1, () => [1900, 95, 220, 61]) });
    expect(text(card(host).querySelector(".chart-bento-val"))).toBe("1,900kcal avg");
    expect(text(card(host).querySelector(".chart-bento-change"))).toBe("1 day logged · trends need 3");
    expect(text(card(host))).not.toMatch(/[▲▼]/);
  });

  it("says so with two days, and with nothing logged", () => {
    const two = mountBento({ history: history(2, steady) });
    expect(text(card(two.host).querySelector(".chart-bento-change"))).toBe("2 days logged · trends need 3");
    act(() => mounted!.root.unmount());
    mounted = undefined;
    document.body.innerHTML = "";

    const none = mountBento({ history: new Map() as unknown as ReturnType<typeof buildDiaryHistory> });
    expect(text(card(none.host).querySelector(".chart-bento-val"))).toBe("—");
    expect(text(card(none.host).querySelector(".chart-bento-change"))).toBe("No days logged yet · trends need 3");
  });

  it("leaves a partial energy day out of the count and the average", () => {
    const { host } = mountBento({
      history: history(4, (age) => (age === 0 ? [null, 110, 220, 70] : [1800, 90, 200, 60])),
    });
    // Today's energy is partial: the average comes from the other three days.
    expect(text(card(host).querySelector(".chart-bento-val"))).toBe("1,800kcal avg");
  });

  it("keeps the detail page honest too", async () => {
    const { host } = mountBento({ history: history(1, () => [1900, 95, 220, 61]) });
    click(card(host));
    await settle();
    const page = detail()!;
    expect(text(page.querySelector(".chart-detail-change"))).toBe("1 day logged · trends need 3");
    expect(text(page.querySelector(".chart-detail-rows"))).toMatch(/No comparison yet\s*1 day logged · trends need 3/);
    expect(text(page.querySelector(".chart-detail-rows"))).not.toMatch(/[▲▼]/);
  });
});

describe("accessibility", () => {
  it("has no axe violations on the bento or the detail page (contrast is checked on the tokens)", async () => {
    const { host } = mountBento({ macroTargets: { protein: 80, carbohydrates: 250, totalFat: 70 } });
    const opts = { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } };
    const bento = await axe.run(host.querySelector(".chart-bento")!, opts);
    expect(bento.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(" | ")}`)).toEqual([]);
    click(card(host));
    await settle();
    const page = await axe.run(detail()!, opts);
    expect(page.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(" | ")}`)).toEqual([]);
  });
});
