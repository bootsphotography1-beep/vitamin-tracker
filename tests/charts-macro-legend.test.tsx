import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";
import { macroEnergyShares } from "../src/lib/nutritionTargets";
import { buildMacroSplit, type MacroSplitModel } from "../src/components/macroTotalsModel";
import { MacrosMeter, macroLegendPercents } from "../src/components/ChartsRingCards";

/* Each macro's share of the day on Trends (owner request: "have the percentage
 * of macros makeup on the macros card beside each of the colors"). Since Build
 * 180 round 2 the square is the tick ring: the three shares are read in its
 * label, and in the card it grows into each macro's row says its share.
 *
 *  Pinned here:
 *   - each share is 4 kcal/g for protein and carbs and 9 kcal/g for fat;
 *   - the three whole-number shares always add up to exactly 100;
 *   - the ring fills in macro order with the macro colour tokens;
 *   - with nothing logged, no share is invented and the words say so;
 *   - the accessible label names the same percentages. */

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

describe("Macros square", () => {
  const mountSquare = (split: MacroSplitModel, hasEntries: boolean) => {
    const host = document.createElement("div");
    host.className = "phone-shell";
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(MacrosMeter, { split, hasEntries, onOpen: () => {} })));
    mounted = { root, host };
    return host.querySelector<HTMLButtonElement>('[data-testid="charts-card-macros"]')!;
  };

  /** The tick colours in ring order, each run of one colour once. */
  const colours = (square: HTMLElement) => Array.from(square.querySelectorAll<SVGElement>('.ring-meter-tick[data-owner="part"]'))
    .map((tick) => tick.style.getPropertyValue("--tick-color"))
    .filter((colour, i, all) => colour !== all[i - 1]);

  it("fills the 48-tick ring in macro order with the macro colours", () => {
    const square = mountSquare(splitFor(dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 })), true);
    expect(square.querySelectorAll(".ring-meter-tick")).toHaveLength(48);
    expect(colours(square)).toEqual(["var(--mike-protein)", "var(--mike-carbs)", "var(--mike-fat)"]);
  });

  it("invents no share when nothing is logged, and says so", () => {
    const square = mountSquare(splitFor(dayFromGrams({ protein: null, carbohydrates: null, totalFat: null })), false);
    expect(square.querySelectorAll('.ring-meter-tick[data-owner="part"]')).toHaveLength(0);
    expect(square.querySelector(".ring-meter-pct")!.textContent).toBe("—");
    expect(square.querySelector(".tt-note")!.textContent).toBe("Nothing logged yet");
    expect(square.getAttribute("aria-label")).toBe("Macros. Log food to see macros");
  });

  it("puts the same percentages in the accessible label", () => {
    const square = mountSquare(splitFor(dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 })), true);
    expect(square.getAttribute("aria-label")).toContain("Protein 29%, Carbs 39%, Fat 32%");
  });

  it("says each share on its row in the open card", () => {
    const square = mountSquare(splitFor(dayFromGrams({ protein: 30, carbohydrates: 40, totalFat: 15 })), true);
    act(() => square.click());
    const words = () => document.body.querySelector(".tt-scroll .rm-words")!.textContent;
    const pick = (id: string) => act(() => document.body.querySelector<HTMLButtonElement>(`[data-testid="charts-card-macros-row-${id}"]`)!.click());
    for (const [id, name] of [["protein", "Protein"], ["carbohydrates", "Carbs"], ["total-fat", "Fat"]] as const) {
      pick(id);
      expect(words()).toMatch(new RegExp(`^${name} · .+ of calories$`));
    }
  });
});
