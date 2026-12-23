import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardInsights } from "../src/components/DashboardInsights";
import { BodyTiles } from "../src/components/DiaryNutrientPreview";
import { mergeWeightSeries } from "../src/lib/bodyMetrics";
import type { DashboardInsights as InsightsModel } from "../src/lib/dashboardInsights";

/* Phone Trends. It is a grid of squares (tests/charts-unified-page.test.tsx);
 * what is pinned here is wiring that predates it: the Calories card and its
 * range row are gone, incomplete days stay gaps in what is left, and the Today
 * weight card carries no chart. */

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
describe("phone trend chart integration", () => {
  const mountInsights = (shown: InsightsModel) => mount(createElement(DashboardInsights, {
    model: shown, targetKcal: 2000, weightText: "—", onNavigateNutrients: vi.fn(), onNavigatePreferences: vi.fn(),
  }));

  it("has no Calories card or range row, and keeps incomplete days as gaps", () => {
    const host = mountInsights(model);
    expect(host.querySelector(".chart-bento-card")).toBeNull();
    expect(host.querySelector('[aria-label="Charts range"]')).toBeNull();
    // The selected day's energy is partial, so it is a gap, never a zero.
    const partial = model.days.at(-1)!;
    expect(partial.energyComplete).toBe(false);
    const dots = [...host.querySelectorAll(".mike-insight-chart circle")].map((dot) => dot.getAttribute("data-date"));
    expect(dots).toHaveLength(model.days.length - 1);
    expect(dots).not.toContain(partial.dateKey);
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
});
