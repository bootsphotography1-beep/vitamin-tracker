import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardInsights } from "../src/components/DashboardInsights";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { mergeWeightSeries } from "../src/lib/bodyMetrics";
import type { DashboardInsights as InsightsModel } from "../src/lib/dashboardInsights";
import { buildDiaryHistory } from "../src/lib/nutrition";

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


describe("phone trend chart integration", () => {
  it("shows shared energy and macro charts while preserving incomplete days as gaps", () => {
    const host = mount(createElement(DashboardInsights, {
      model, targetKcal: 2000, weightText: "—", onNavigateNutrients: vi.fn(), onNavigatePreferences: vi.fn(),
    }));
    const charts = host.querySelectorAll(".phone-trend-charts .mike-trend");
    expect(charts).toHaveLength(4);
    expect([...charts].map((chart) => chart.getAttribute("aria-label"))).toEqual([
      "Energy trend", "Protein trend", "Carbs trend", "Fat trend",
    ]);
    expect(charts[0].querySelector(".mike-trend__plot")).not.toBeNull();
    expect(charts[2].querySelector(".mike-trend__plot")).not.toBeNull();
    expect(model.days.at(-1)?.energyComplete).toBe(false);
    expect(model.days.at(-1)?.carbsComplete).toBe(false);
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

  it("uses older logged meals to enable longer chart ranges", () => {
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
    const energy = host.querySelector('[aria-label="Energy trend"]');
    const month = [...(energy?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "1M");
    expect(month?.getAttribute("aria-pressed")).toBe("true");
    expect(month?.hasAttribute("aria-disabled")).toBe(false);
  });
});
