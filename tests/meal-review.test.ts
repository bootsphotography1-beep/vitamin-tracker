import { describe, expect, it, vi } from "vitest";
import { ingredient, noteRows, scaleMeal, summarize } from "../src/components/train/mealReviewModel";
import { FOODS } from "../src/data/foods";
import { localFoodFor, photoReview } from "../src/lib/gatewayFoods";
import { readMeal } from "../src/lib/localMeal";
import { computeTotals } from "../src/lib/nutrition";

describe("editable meal estimates", () => {
  it("never applies pure dressing nutrition to the full salad on a gateway miss", async () => {
    const items = ["salad caesar", "Caesar salad", "salad greens raw", "caesar dressing"].map(name => ({
      name, usda_query: name, preparation: "", estimated_grams: 150, confidence: .9, portion_hint: "1 bowl", food: null, macros: null,
    }));
    const { rows } = await photoReview({ items, hidden: [], captionItems: [],
      totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, model: "test", escalated: false, latencyMs: 1 });
    expect(rows.slice(0, 3).map(r => r.food.id)).toEqual(["usda-2709591", "usda-2709591", "usda-2709792"]);
    expect(rows[0].food.per100g.energy).toBe(77);
    expect(rows[0].food.name).toContain("no dressing");
    expect(rows[3].food.name).toMatch(/dressing/i);
  });
  const first = ingredient({ food: FOODS[0], selected: true, grams: "91.25" }, "first");
  it("scales selected weights without rounding subsequent steps or changing excluded foods", () => {
    const rows = [first, { ...first, selected: false }];
    expect(scaleMeal(rows, .5).map(row => row.grams)).toEqual(["45.63", "91.25"]);
    expect(scaleMeal(rows, 2).map(row => row.grams)).toEqual(["182.5", "91.25"]);
    expect(scaleMeal(rows, 1)).toBe(rows);
    expect(rows[0].grams).toBe("91.25");
  });
  it("uses only the selected, valid grams and the diary calculation", () => {
    const next = { ...first, grams: "114.06" };
    const result = summarize([next, { ...first, selected: false }, { ...first, grams: "" }], "dinner");
    expect(result.invalid).toBe(true);
    const diary = computeTotals([{ foodId: first.food.id, grams: Number(next.grams), meal: "dinner" }], () => first.food);
    expect(result.nutrition.calories).toEqual(Math.round(diary.kcal!));
    expect(summarize([], "lunch").nutrition.calories).toBeNull();
  });

  it("preserves edited and deleted rows when a note grows, including duplicate foods", () => {
    const before = noteRows([first, first]);
    const after = noteRows([first, first, { ...first, grams: "90" }], [{ ...before[0], grams: "30" }], [before[1]]);
    expect(after.map(row => row.grams)).toEqual(["30", "90"]);
  });

  it("leaves missing nutrition unknown instead of showing zero", () => {
    const row = { ...first, food: { ...first.food, per100g: { energy: 120 } } };
    const { nutrition } = summarize([row], "snacks");
    expect(nutrition.fiber).toBeNull();
    expect(nutrition.fat).toBeNull();
    expect(nutrition.coverage.percents.every(value => value == null)).toBe(true);
  });

  it("never sends partial notes to the gateway", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      await expect(readMeal("2 qxzpqzl", [], true)).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it("matches ordinary scrambled eggs in a note and a photo, reserving frozen mixture for an explicit request", async () => {
    const note = await readMeal("2 scrambled eggs for breakfast", [], true);
    expect(note.items[0].food.name).toMatch(/scrambled/i);
    expect(note.items[0].food.name).not.toMatch(/frozen/i);
    const photo = await photoReview({ items: [{ name: "Scrambled eggs", usda_query: "egg scrambled",
      preparation: "scrambled", estimated_grams: 100, confidence: .9, portion_uncertain: true, portion_hint: "2 eggs", food: null, macros: null }],
      hidden: [], captionItems: [], totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }, model: "test", escalated: false, latencyMs: 1 });
    expect(photo.rows[0].food.id).toBe("usda-172187");
    expect(photo.rows[0]).toMatchObject({ confidence: .9, portionUncertain: true, grams: "100" });
    expect((await localFoodFor("eggs scrambled frozen mixture"))?.id).toBe("usda-169904");
  });
});
