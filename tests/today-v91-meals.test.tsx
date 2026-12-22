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
 * right, and under them the whole meal's protein, carbs and fat (Fin, 2026-12-22); a meal with no food reads "Not logged yet". "+N micros" counts only nutrients that reached their daily target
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
    const sub = small.querySelector('[data-testid="meal-sub-breakfast"]')?.textContent ?? "";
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

  it("the head sums the whole meal's protein, carbs and fat, in the same colours as the rows, before '+N micros'", () => {
    const getFood = (id: string) => FOODS.find((f) => f.id === id);
    const { totals } = computeTotals([oats, banana], getFood);
    const h = mount([oats, banana]);
    const line = h.querySelector('.mike-meal-head [data-testid="meal-macros-breakfast"]')!;
    expect([...line.querySelectorAll(".halo-grams")].map((n) => n.textContent)).toEqual(
      [totals.protein.sum, totals.carbohydrates.sum, totals.totalFat.sum].map((g) => `${Math.round(g!)}\u00A0g`),
    );
    expect([...line.querySelectorAll(".halo-macros > span")].map((n) => n.className)).toEqual(["is-protein", "is-carbs", "is-fat"]);
    // VoiceOver hears the whole word, never the bare letter.
    expect([...line.querySelectorAll(".halo-macros .sr-only")].map((n) => n.textContent?.trim())).toEqual(["Protein", "Carbs", "Fat"]);
  });

  it("an empty meal has no totals line", () => {
    expect(mount([]).querySelector(".halo-meal-totals")).toBeNull();
  });

  it("each food carries its own kcal and whole-gram macros (no shared column head on Today), and '+N micros' shows only when that food alone reaches targets", () => {
    const h = mount([oats, banana]);
    // Today dropped the shared header strip: every row shows its own figures around the halo ring.
    expect(h.querySelector(".food-cols-head")).toBeNull();
    expect([...h.querySelectorAll(".mike-food-name")].map((n) => n.textContent)).toEqual(["Rolled oats, dry", "Banana"]);
    const rows = h.querySelectorAll(".mike-food-row");
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.querySelector(".halo-kcal-value")?.textContent).toMatch(/^\d+$/);
      const grams = [...r.querySelectorAll(".halo-grams")].map((c) => c.textContent);
      expect(grams).toHaveLength(3);
      for (const g of grams) expect(g).toMatch(/^\d+\u00A0g$/);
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
