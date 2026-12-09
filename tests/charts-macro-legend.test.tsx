import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";
import { macroEnergyShares } from "../src/lib/nutritionTargets";
import { buildMacroSplit, type MacroSplitModel } from "../src/components/macroTotalsModel";
import { MacrosRingCard, macroLegendPercents } from "../src/components/ChartsRingCards";

/* The Macros card legend on the Charts page (owner request: "have the
 * percentage of macros makeup on the macros card beside each of the colors").
 *
 *  Pinned here:
 *   - each share is 4 kcal/g for protein and carbs and 9 kcal/g for fat;
 *   - the three whole-number shares always add up to exactly 100;
 *   - the legend rows carry the donut's own colour classes, in donut order;
 *   - with nothing logged, every row reads an em dash and the caption holds;
 *   - the accessible label names the same percentages the legend shows. */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mounted: { root: Root; host: HTMLElement } | undefined;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  if (mounted) act(() => mounted!.root.unmount());
  mounted = undefined;
  document.body.innerHTML = "";
});

/** A day's totals from grams per macro (energy is their kcal sum). */
function dayFromGrams(grams: { protein: number | null; carbohydrates: number | null; totalFat: number | null }) {
  const kcal = (g: number | null, perGram: number) => (g == null ? null : g * perGram);
  const parts = [
    kcal(grams.protein, 4),
    kcal(grams.carbohydrates, 4),
    kcal(grams.totalFat, 9),
  ];
  const energy = parts.every((p) => p != null) ? parts.reduce((a, b) => a! + b!, 0) : null;
  const total = (id: NutrientId, sum: number | null, unit: "g" | "kcal"): NutrientTotal => ({
    id, label: id, unit, sum, complete: sum != null,
  });
  return {
    energy: total("energy", energy, "kcal"),
    protein: total("protein", grams.protein, "g"),
    carbohydrates: total("carbohydrates", grams.carbohydrates, "g"),
    totalFat: total("totalFat", grams.totalFat, "g"),
  } as unknown as Record<NutrientId, NutrientTotal>;
}

function splitFor(totals: Record<NutrientId, NutrientTotal>): MacroSplitModel {
  return buildMacroSplit(totals, macroEnergyShares(totals), null);
}

describe("macroLegendPercents", () => {
  it("uses 4 kcal/g for protein and carbs and 9 kcal/g for fat", () => {
    // 30 g protein = 120 kcal, 40 g carbs = 160 kcal, 15 g fat = 135 kcal; total 415.
    const split = splitFor(dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 }));
    expect(split.shares!.protein).toBeCloseTo((120 / 415) * 100, 6);
    expect(split.shares!.carbohydrates).toBeCloseTo((160 / 415) * 100, 6);
    expect(split.shares!.totalFat).toBeCloseTo((135 / 415) * 100, 6);
  });

  it("rounds by largest remainder so the three whole numbers add up to 100", () => {
    // Shares are 28.92 / 38.55 / 32.53. Plain rounding gives 29 / 39 / 33 = 101,
    // so the largest-remainder rule gives the fat's point back: 29 / 39 / 32.
    const split = splitFor(dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 }));
    const percents = macroLegendPercents(split);
    expect(percents).toEqual({ protein: 29, carbohydrates: 39, totalFat: 32 });
    expect(percents.protein! + percents.carbohydrates! + percents.totalFat!).toBe(100);
  });

  it("sums to 100 for every day shape it is given", () => {
    const days = [
      { protein: 1, carbohydrates: 1, totalFat: 1 },
      { protein: 80, carbohydrates: 12, totalFat: 3 },
      { protein: 7.3, carbohydrates: 91.2, totalFat: 44.4 },
      { protein: 0, carbohydrates: 50, totalFat: 20 },
    ];
    for (const grams of days) {
      const percents = macroLegendPercents(splitFor(dayFromGrams(grams)));
      expect(percents.protein! + percents.carbohydrates! + percents.totalFat!).toBe(100);
    }
  });

  it("is null for every macro when nothing is logged or a macro is partial", () => {
    expect(macroLegendPercents(splitFor(dayFromGrams({ protein: null, carbohydrates: null, totalFat: null })))).toEqual({
      protein: null, carbohydrates: null, totalFat: null,
    });
    const partial = dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 });
    (partial as unknown as Record<string, NutrientTotal>).totalFat = { ...partial.totalFat, complete: false };
    expect(macroLegendPercents(splitFor(partial))).toEqual({ protein: null, carbohydrates: null, totalFat: null });
  });
});

describe("Macros card legend", () => {
  const mountCard = (split: MacroSplitModel, hasEntries: boolean) => {
    const host = document.createElement("div");
    host.className = "phone-shell";
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(MacrosRingCard, { split, hasEntries, onOpen: () => {} })));
    mounted = { root, host };
    return host.querySelector<HTMLButtonElement>('[data-testid="charts-card-macros"]')!;
  };

  const legendRows = (card: HTMLElement) =>
    Array.from(card.querySelectorAll<HTMLElement>(".charts-macro-legend-row")).map((row) => ({
      name: row.querySelector(".charts-macro-name")!.textContent,
      pct: row.querySelector(".charts-macro-pct")!.textContent,
      dot: row.querySelector(".charts-macro-dot")!.className,
    }));

  it("shows one row per macro in donut order, each with its donut colour and share", () => {
    const card = mountCard(splitFor(dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 })), true);
    expect(legendRows(card)).toEqual([
      { name: "Protein", pct: "29%", dot: "charts-macro-dot is-protein" },
      { name: "Carbs", pct: "39%", dot: "charts-macro-dot is-carbohydrates" },
      { name: "Fat", pct: "32%", dot: "charts-macro-dot is-total-fat" },
    ]);
    // The dots use the same colours as the donut arcs of the same macro.
    expect(card.querySelectorAll(".charts-ring-arc")).toHaveLength(3);
    expect(card.querySelector(".charts-ring-arc.is-protein")).not.toBeNull();
    expect(card.querySelector(".charts-ring-arc.is-carbohydrates")).not.toBeNull();
    expect(card.querySelector(".charts-ring-arc.is-total-fat")).not.toBeNull();
  });

  it("reads an em dash on every row when nothing is logged, and keeps its caption", () => {
    const card = mountCard(splitFor(dayFromGrams({ protein: null, carbohydrates: null, totalFat: null })), false);
    expect(legendRows(card).map((row) => row.pct)).toEqual(["—", "—", "—"]);
    expect(card.querySelector(".chart-bento-foot-target")!.textContent).toBe("Log food to see macros");
  });

  it("puts the same percentages in the accessible label", () => {
    const card = mountCard(splitFor(dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 })), true);
    const label = card.querySelector('[role="img"]')!.getAttribute("aria-label");
    expect(label).toBe("Share of macro calories: Protein 29%, Carbs 39%, Fat 32%");
    expect(card.querySelector(".sr-only")!.textContent).toContain("Protein 29%, Carbs 39%, Fat 32%");
  });
});
