import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { MealGroup } from "../src/components/DiaryScreen";
import { AppStateProvider } from "../src/state/AppStateContext";
import { countMicrosAtTarget } from "../src/components/diaryNutrientPreviewModel";
import { loadProfile } from "../src/lib/nutrientReference";
import { computeTotals } from "../src/lib/nutrition";
import { FOODS } from "../src/data/foods";
import type { DiaryEntry } from "../src/lib/storage";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/* Today v9.1 (Figma 183:458): each meal is one card. Its head reads the meal name, "+N micros" under it and the kcal at the
 * right; a meal with no food reads "Not logged yet". "+N micros" counts only nutrients that reached their daily target
 * (the same rule as the "N of 28 micros" header line) and is left out when N is 0. */

const DAY = "2026-12-12";
const entry = (id: string, foodId: string, name: string, grams: number, meal: string): DiaryEntry =>
  ({ id, date: DAY, foodId, name, grams, meal, addedAt: 1 }) as DiaryEntry;
const oats = entry("oats", "usda-173904", "Rolled oats, dry", 60, "breakfast");
const banana = entry("banana", "usda-173944", "Banana", 118, "breakfast");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(entries: DiaryEntry[], meal = "breakfast", label = "Breakfast") {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<AppStateProvider><MealGroup meal={meal as never} label={label} date={DAY} entries={entries} /></AppStateProvider>));
  return host;
}

describe("Today meal cards (v9.1)", () => {
  it("a meal shows '+N micros' only when it brings N nutrients to their daily target, and never an any-amount count", () => {
    const getFood = (id: string) => FOODS.find((f) => f.id === id);
    const small = mount([oats, banana]);
    const smallN = countMicrosAtTarget(computeTotals([oats, banana], getFood).totals, loadProfile());
    const sub = small.querySelector('[data-testid="meal-sub-breakfast"]')?.textContent;
    expect(sub).toBe(smallN > 0 ? `+${smallN} micros` : "");
    // The any-amount number (every reported nutrient) was +20 or more for these foods: it must not show.
    expect(sub).not.toMatch(/^\+(1\d|2\d) micros$/);
    expect(small.querySelector(".mike-meal-subtotal")?.textContent).toMatch(/\d kcal/);
  });

  it("a big enough meal shows its target count", () => {
    const big = { ...oats, grams: 3000, id: "big" };
    const h = mount([big]);
    const getFood = (id: string) => FOODS.find((f) => f.id === id);
    const n = countMicrosAtTarget(computeTotals([big], getFood).totals, loadProfile());
    expect(n).toBeGreaterThan(0);
    expect(h.querySelector('[data-testid="meal-sub-breakfast"]')?.textContent).toBe(`+${n} micros`);
  });

  it("each food row carries its kcal at the right, and '+N micros' only when that food alone reaches targets", () => {
    const h = mount([oats, banana]);
    const rows = h.querySelectorAll(".mike-food-measures");
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.querySelector(".mike-food-kcal-right")?.textContent).toMatch(/^\d+ kcal$/);
      const m = r.querySelector(".mike-food-micros")?.textContent;
      if (m != null) expect(m).toMatch(/^\+[1-9]\d* micros$/);
    }
  });

  it("the Meals header carries kcal only: no '+N micros' for the day", () => {
    const h = mount([oats]);
    expect(h.textContent).not.toMatch(/·\s*\+\d+ micros/);
  });

  it("an empty meal reads 'Not logged yet'", () => {
    const h = mount([], "dinner", "Dinner");
    expect(h.querySelector('[data-testid="meal-sub-dinner"]')?.textContent).toBe("Not logged yet");
  });
});
