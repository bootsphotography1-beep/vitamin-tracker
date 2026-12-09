import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuthProvider } from "../src/state/AuthContext";
import { AppStateProvider } from "../src/state/AppStateContext";
import { ReminderProvider } from "../src/state/ReminderContext";
import { NutrientsScreen } from "../src/components/NutrientsScreen";
import { macroLegendRows } from "../src/components/ChartsRingCards";
import { buildMacroSplit } from "../src/components/macroTotalsModel";
import { macroEnergyShares } from "../src/lib/nutritionTargets";
import { STORAGE_KEY } from "../src/lib/storage";
import { todayKey } from "../src/lib/dates";
import type { NutrientTotal } from "../src/lib/nutrition";
import type { NutrientId } from "../src/data/nutrients";

/* The Macros card's percentage legend (owner request 2026-12-08: "have the
 *  percentage of macros makeup on the macros card beside each of the colors").
 *
 *  Pinned here:
 *   - one row per macro under the donut, in the macro order P, C, F;
 *   - each dot is the same colour token its donut arc uses;
 *   - the three whole percentages always add up to exactly 100;
 *   - nothing logged reads an em dash per row, never a 0%;
 *   - the card's accessible label carries the percentages. */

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

function withProviders(node: ReactNode) {
  return createElement(
    AuthProvider,
    null,
    createElement(AppStateProvider, null, createElement(ReminderProvider, null, node)),
  );
}

const mountCharts = () => mount(withProviders(createElement(NutrientsScreen)));

const text = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const macrosCard = () => document.querySelector<HTMLButtonElement>('[data-testid="charts-card-macros"]')!;
const legend = () => document.querySelector<HTMLElement>('[data-testid="charts-macro-legend"]')!;
const legendRows = () => Array.from(legend().querySelectorAll<HTMLElement>(".charts-macro-legend-row"));

/** A day with one logged custom food: 30 g protein, 40 g carbs, 15 g fat. */
function seedLoggedDay() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
    version: 1,
    diary: [{
      id: "seed-1", foodId: "cf-seed", date: todayKey(), meal: "lunch", grams: 100, name: "Seeded meal", addedAt: 1,
    }],
    customFoods: [{
      id: "cf-seed", name: "Seeded meal", servingGrams: 100, servingLabel: "1 serving", createdAt: 1,
      perServing: { energy: 500, protein: 30, carbohydrates: 40, totalFat: 15, fiber: 4 },
    }],
  }));
}

/** A totals record the macro split can be built from: grams only. */
function gramTotals(protein: number, carbs: number, fat: number): Record<NutrientId, NutrientTotal> {
  const total = (id: NutrientId, sum: number | null): NutrientTotal =>
    ({ id, label: id, unit: "g", sum, complete: sum !== null }) as NutrientTotal;
  return {
    protein: total("protein", protein),
    carbohydrates: total("carbohydrates", carbs),
    totalFat: total("totalFat", fat),
    energy: total("energy", protein * 4 + carbs * 4 + fat * 9),
  } as unknown as Record<NutrientId, NutrientTotal>;
}

function splitOf(protein: number, carbs: number, fat: number) {
  const totals = gramTotals(protein, carbs, fat);
  return buildMacroSplit(totals, macroEnergyShares(totals), null);
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

describe("the Macros card's percentage legend", () => {
  it("keeps an em dash per row and the honest caption when nothing is logged", () => {
    mountCharts();
    expect(legend()).not.toBeNull();
    const rows = legendRows();
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => text(row.querySelector(".charts-macro-legend-label")))).toEqual(["Protein", "Carbs", "Fat"]);
    for (const row of rows) {
      expect(text(row.querySelector(".charts-macro-legend-value"))).toBe("—");
      expect(row.querySelector(".charts-macro-legend-dot")).not.toBeNull();
    }
    expect(text(macrosCard().querySelector(".chart-bento-foot-target"))).toBe("Log food to see macros");
    expect(macrosCard().textContent).toContain("No macros logged today.");
  });

  it("shows each macro's whole share of macro calories beside its own colour", () => {
    seedLoggedDay();
    mountCharts();
    const rows = legendRows();
    // 30 g P / 40 g C / 15 g F at 4/4/9 kcal per gram.
    expect(rows.map((row) => text(row.querySelector(".charts-macro-legend-label")))).toEqual(["Protein", "Carbs", "Fat"]);
    expect(rows.map((row) => text(row.querySelector(".charts-macro-legend-value")))).toEqual(["29%", "39%", "32%"]);
    expect(rows.map((row) => row.dataset.macro)).toEqual(["protein", "carbohydrates", "total-fat"]);
    // The dots carry the classes the donut's arcs are stroked with.
    expect(rows[0].querySelector(".charts-macro-legend-dot")!.classList.contains("is-protein")).toBe(true);
    expect(rows[1].querySelector(".charts-macro-legend-dot")!.classList.contains("is-carbohydrates")).toBe(true);
    expect(rows[2].querySelector(".charts-macro-legend-dot")!.classList.contains("is-total-fat")).toBe(true);
    // The accessible name repeats the same percentages; the visual legend is
    // hidden from assistive tech so the card is not read twice.
    expect(legend().getAttribute("aria-hidden")).toBe("true");
    const name = macrosCard().textContent!.replace(/\s+/g, " ");
    expect(name).toContain("Protein 29%");
    expect(name).toContain("Carbs 39%");
    expect(name).toContain("Fat 32%");
    expect(name).toContain("500 kcal");
  });

  it("rounds so the three shares add up to exactly 100", () => {
    for (const [p, c, f] of [[30, 40, 15], [10, 10, 10], [7, 7, 3], [1, 1, 1], [100, 0, 0], [0, 40, 5]]) {
      const sums = macroLegendRows(splitOf(p, c, f)).map((row) => row.percent ?? 0);
      expect(sums.reduce((a, b) => a + b, 0)).toBe(100);
    }
    // Equal thirds of macro calories (36 kcal each) cannot all be 33: the
    // leftover point goes to first place.
    expect(macroLegendRows(splitOf(9, 9, 4)).map((row) => row.percent)).toEqual([34, 33, 33]);
  });

  it("never invents a share when one macro's total is incomplete", () => {
    const totals = gramTotals(30, 40, 15);
    const partial = { ...totals, totalFat: { ...totals.totalFat, complete: false } };
    const rows = macroLegendRows(buildMacroSplit(partial, macroEnergyShares(partial), null));
    expect(rows.map((row) => row.percent)).toEqual([null, null, null]);
    expect(rows.map((row) => row.text)).toEqual(["—", "—", "—"]);
  });
});
