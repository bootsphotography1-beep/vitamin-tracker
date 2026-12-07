import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardInsights } from "../src/components/DashboardInsights";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { mergeWeightSeries } from "../src/lib/bodyMetrics";
import type { DashboardInsights as InsightsModel } from "../src/lib/dashboardInsights";
import { buildDiaryHistory } from "../src/lib/nutrition";

/* Phone Trends. The Charts tab is the round 10 bento (tests/charts-bento.test.tsx
 * covers its layout and detail pages); what is pinned here is the wiring that
 * predates it: the charts read the shared series, incomplete days stay gaps,
 * and older logged meals enable longer ranges. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;
function mount(node: ReactNode) {
  const host = document.createElement("div");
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

const days = Array.from({ length: 10 }, (_, index) => {
  const date = new Date(2026, 10, 23 + index);
  const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const partial = index === 9;
  return {
    dateKey, energy: 1800 - index * 40, protein: 80 - index, carbs: 210 - index * 2, fat: 60 - index,
    hasEntries: true, energyComplete: !partial, proteinComplete: true, carbsComplete: !partial, fatComplete: true,
  };
});
const model: InsightsModel = { days, selectedDay: days[days.length - 1] };

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
/** The pushed page's TrendChart for a metric. */
const detailChart = (label: string) =>
  [...(document.body.querySelectorAll('[data-testid="chart-detail-page"] .mike-trend') ?? [])].find((el) => el.getAttribute("aria-label") === label);
const lastRow = (chart: Element | undefined) => [...(chart?.querySelectorAll("table.mike-trend__sr tbody tr") ?? [])].at(-1);

/** Let PushedPage's two-frame push start painting. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
}

describe("phone trend chart integration", () => {
  it("charts energy and each macro from the bento, keeping incomplete days as gaps", async () => {
    const host = mount(createElement(DashboardInsights, {
      model, targetKcal: 2000, weightText: "—", onNavigateNutrients: vi.fn(), onNavigatePreferences: vi.fn(),
    }));
    const cards = host.querySelectorAll<HTMLButtonElement>(".phone-trend-charts .chart-bento-card");
    expect([...cards].map((card) => card.getAttribute("data-metric"))).toEqual(["calories", "protein", "carbs", "fat", "balance"]);

    act(() => cards[0].click());
    await settle();
    const energy = detailChart("Calories trend");
    expect(energy).toBeDefined();
    expect(energy?.querySelector(".mike-trend__plot")).not.toBeNull();
    expect(energy?.querySelector(".mike-trend__target")).not.toBeNull();
    // The selected day's energy is partial, so it is a gap, never a zero.
    expect(model.days.at(-1)?.energyComplete).toBe(false);
    expect(text(lastRow(energy))).toContain("Not logged");
    expect(text(energy?.querySelector(".mike-trend__stat-value"))).not.toMatch(/\b0 kcal/);
    act(() => mounted!.root.unmount());
    mounted = undefined;
    document.body.innerHTML = "";

    const again = mount(createElement(DashboardInsights, {
      model, targetKcal: 2000, weightText: "—", onNavigateNutrients: vi.fn(), onNavigatePreferences: vi.fn(),
    }));
    act(() => again.querySelectorAll<HTMLButtonElement>(".chart-bento-card")[2].click());
    await settle();
    const carbs = detailChart("Carbs trend");
    expect(carbs?.querySelector(".mike-trend__plot")).not.toBeNull();
    expect(model.days.at(-1)?.carbsComplete).toBe(false);
    expect(text(lastRow(carbs))).toContain("Not logged");
  });

  it("keeps the phone weight card free of a daily chart (owner feedback); the card itself opens the weight log", () => {
    const series = mergeWeightSeries(
      [{ date: "2026-12-01", kg: 75, recordedAtIso: "2026-12-01T07:00:00Z" }],
      [{ id: "manual-2", date: "2026-12-02", kg: 74.5, recordedAt: "2026-12-02T08:00:00Z" }],
    );
    const onLog = vi.fn();
    const host = mount(createElement(BodyTiles, {
      appleHealthConnected: true, onConnect: vi.fn(), weightSeries: series, latestWeightKg: 74.5, onOpenWeightLog: onLog,
    }));
    // The Trends page still plots merged weight; the Today weight card carries no chart.
    expect(host.querySelector('[data-tile="weight"] .mike-trend__plot')).toBeNull();
    const log = host.querySelector<HTMLButtonElement>('[data-testid="body-tile-weight"]')!;
    expect(log.closest(".mike-trend")).toBeNull();
    act(() => log.click());
    expect(onLog).toHaveBeenCalledOnce();
  });

  it("uses older logged meals to enable longer chart ranges", async () => {
    const history = buildDiaryHistory(
      [{ date: "2026-10-01", foodId: "food", grams: 100, meal: "lunch" }],
      () => ({ id: "food", name: "Food", source: "label", per100g: { energy: 1500 }, servings: [] }),
      model.selectedDay.dateKey,
    );
    const lastDay = { ...model.selectedDay, energyComplete: true };
    const host = mount(createElement(DashboardInsights, {
      model: { ...model, selectedDay: lastDay }, history, targetKcal: 2000, weightText: "—",
      onNavigateNutrients: vi.fn(), onNavigatePreferences: vi.fn(),
    }));
    // The shared row offers 1M because a meal was logged on Oct 1...
    const row = host.querySelector('[aria-label="Charts range"]')!;
    const month = [...row.querySelectorAll("button")].find((button) => button.firstChild?.textContent === "1M");
    expect(month?.getAttribute("aria-pressed")).toBe("true");
    expect(month?.hasAttribute("aria-disabled")).toBe(false);
    // ...and the pushed energy chart, which starts on that range, offers it too.
    act(() => host.querySelector<HTMLButtonElement>('.chart-bento-card[data-metric="calories"]')!.click());
    await settle();
    const energy = detailChart("Calories trend");
    const detailMonth = [...(energy?.querySelectorAll(".mike-trend__range button") ?? [])].find((button) => button.textContent === "1M");
    expect(detailMonth?.getAttribute("aria-pressed")).toBe("true");
    expect(detailMonth?.hasAttribute("aria-disabled")).toBe(false);
  });
});
