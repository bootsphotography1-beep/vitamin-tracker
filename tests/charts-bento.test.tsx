import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChartDetailPage, type ChartDetailPageProps } from "../src/components/ChartDetailPage";
import { DashboardInsights } from "../src/components/DashboardInsights";
import { CHART_METRIC_TITLE, WHY_IT_MATTERS } from "../src/lib/chartInsights";
import type { DashboardInsightDay, DashboardInsights as InsightsModel } from "../src/lib/dashboardInsights";
import type { TrendPoint } from "../src/components/charts/TrendChart";
import { dayNumber, keyFromDay } from "../src/components/charts/trendChartModel";

/* Build 180 round 2 removed the phone Calories card, its range row and the push
 *  it opened: Trends is a grid of squares (tests/charts-unified-page.test.tsx).
 *
 *  Pinned here:
 *   - DashboardInsights draws none of the old bento, and its two hidden desktop
 *     cards keep working;
 *   - ChartDetailPage itself (the page that card pushed) still reads its series
 *     honestly: its range row, "What this means", "Why it matters", the change
 *     table, and sparse data never inventing a change. */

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

/** `count` logged days of energy ending on END. `f(age)` gives the day's kcal;
 *  null is a day whose energy is partial. */
function energy(count: number, f: (age: number) => number | null): TrendPoint[] {
  return Array.from({ length: count }, (_, i) => ({ date: dateKey(count - 1 - i), value: f(count - 1 - i) }));
}

/** Seven quiet days ending on END. */
function quietModel(): InsightsModel {
  const day = (age: number): DashboardInsightDay => ({
    dateKey: dateKey(age), energy: null, protein: null, carbs: null, fat: null, hasEntries: false,
    energyComplete: false, proteinComplete: false, carbsComplete: false, fatComplete: false,
  });
  const days = Array.from({ length: 7 }, (_, i) => day(6 - i));
  return { days, selectedDay: days[6] };
}

const steady = () => 1842;

function mountDetail(options: Partial<ChartDetailPageProps> = {}) {
  const onClose = vi.fn();
  const host = mount(createElement(ChartDetailPage, {
    metric: "calories", points: energy(120, steady), initialRange: "1M", target: 2100, onClose, ...options,
  }));
  return { host, onClose };
}

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const detail = () => document.body.querySelector<HTMLElement>('[data-testid="chart-detail-page"]');
const detailRangeRow = () => detail()?.querySelector(".mike-trend__range") ?? null;
const pressed = (row: Element | null) =>
  row ? Array.from(row.querySelectorAll<HTMLButtonElement>('[aria-pressed="true"]')).map((button) => button.firstChild?.textContent) : [];
function click(el: Element) {
  act(() => (el as HTMLElement).click());
}

describe("the Calories card is gone", () => {
  it("draws no bento card and no range row, and keeps the hidden desktop cards working", () => {
    const onNavigateNutrients = vi.fn();
    const onNavigatePreferences = vi.fn();
    const host = mount(createElement(DashboardInsights, {
      model: quietModel(), targetKcal: 2100, weightText: "—", onNavigateNutrients, onNavigatePreferences,
    }));
    expect(host.querySelector('[aria-label="Charts range"]')).toBeNull();
    expect(host.querySelector(".chart-bento, .chart-bento-grid, .chart-bento-card, .chart-bento-notice")).toBeNull();
    expect(host.querySelector('[data-metric="calories"]')).toBeNull();

    const desktop = host.querySelectorAll<HTMLButtonElement>(".mike-insight-card");
    expect(desktop).toHaveLength(2);
    click(desktop[0]);
    click(desktop[1]);
    expect(onNavigateNutrients).toHaveBeenCalledOnce();
    expect(onNavigatePreferences).toHaveBeenCalledOnce();
    expect(detail()).toBeNull();
    expect(document.body.querySelector('[data-testid="pushed-page"]')).toBeNull();
  });
});

describe("the Calories detail page", () => {
  it("is a dialog with the existing TrendChart and its goal", () => {
    mountDetail();
    const page = detail()!;
    expect(page.getAttribute("role")).toBe("dialog");
    expect(page.getAttribute("aria-modal")).toBe("true");
    expect(page.getAttribute("data-metric")).toBe("calories");
    expect(text(page.querySelector(".chart-detail-title"))).toBe(CHART_METRIC_TITLE.calories);
    const trend = page.querySelector(".mike-trend")!;
    expect(trend.getAttribute("aria-label")).toBe("Calories trend");
    expect(trend.querySelector(".mike-trend__plot")).not.toBeNull();
    expect(trend.querySelector(".mike-trend__target")).not.toBeNull();
  });

  it("starts its range row on the range it is given, and moves with it", () => {
    mountDetail({ initialRange: "3M" });
    expect(pressed(detailRangeRow())).toEqual(["3M"]);
    expect(text(detail()?.querySelector(".chart-detail-caption"))).toBe("Average · Sep 9 – Dec 7, 2026");
    click(detailRangeRow()!.querySelectorAll(".mike-trend__range-btn")[0]);
    expect(pressed(detailRangeRow())).toEqual(["1W"]);
    expect(text(detail()?.querySelector(".chart-detail-caption"))).toBe("Average · Dec 1 – Dec 7, 2026");
  });

  it("shows the big average, its unit and the change against the prior period", () => {
    mountDetail({ points: energy(90, (age) => (age < 30 ? 1842 : 1700)) });
    expect(text(detail()?.querySelector(".chart-detail-big"))).toBe("1,842");
    expect(text(detail()?.querySelector(".chart-detail-unit"))).toBe("kcal a day");
    expect(text(detail()?.querySelector(".chart-detail-change"))).toBe("▲ 8% vs prior month");
  });

  it("reads a drop as a drop", () => {
    mountDetail({ points: energy(90, (age) => (age < 30 ? 1842 : 2000)) });
    expect(text(detail()?.querySelector(".chart-detail-change"))).toBe("▼ 8% vs prior month");
    expect(detail()?.querySelector(".chart-detail-change")?.classList.contains("is-down")).toBe(true);
  });

  it("shows 'What this means' with the three rows", () => {
    mountDetail();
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

  it("shows the verbatim 'Why it matters' copy", () => {
    mountDetail();
    const page = detail()!;
    expect(text(page.querySelector("#chart-detail-why"))).toBe("Why it matters");
    expect(text(page.querySelector(".chart-detail-why"))).toBe(WHY_IT_MATTERS.calories);
  });

  it("puts the existing 3/7/14/30-day change table below both cards", () => {
    mountDetail();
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

  it("says a trend needs three days, and never invents a change", () => {
    mountDetail({ points: energy(1, () => 1900), initialRange: "All" });
    const page = detail()!;
    expect(text(page.querySelector(".chart-detail-big"))).toBe("1,900");
    expect(text(page.querySelector(".chart-detail-change"))).toBe("1 day logged · trends need 3");
    expect(text(page.querySelector(".chart-detail-rows"))).toMatch(/No comparison yet\s*1 day logged · trends need 3/);
    expect(text(page.querySelector(".chart-detail-rows"))).not.toMatch(/[▲▼]/);
  });

  it("leaves a partial energy day out of the average", () => {
    mountDetail({ points: energy(4, (age) => (age === 0 ? null : 1800)), initialRange: "All" });
    expect(text(detail()?.querySelector(".chart-detail-big"))).toBe("1,800");
  });

  it("Back asks to close", () => {
    const { onClose } = mountDetail();
    click(detail()!.querySelector(".chart-detail-back")!);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("accessibility", () => {
  it("has no axe violations on the detail page (contrast is checked on the tokens)", async () => {
    mountDetail({ macroTargets: { protein: 80, carbohydrates: 250, totalFat: 70 } });
    const opts = { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } };
    const page = await axe.run(detail()!, opts);
    expect(page.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(" | ")}`)).toEqual([]);
  });
});
