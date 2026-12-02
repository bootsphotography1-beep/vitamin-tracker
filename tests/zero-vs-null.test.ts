import { describe, expect, it } from "vitest";
import { FOOD_MAP } from "../src/data/foods";
import { computeTotals, scaleFood } from "../src/lib/nutrition";
import { customToFood } from "../src/lib/foods";
import type { CustomFood } from "../src/lib/storage";

/** zero and null are different facts: 0 = the food was measured and the
 *  amount is zero; null = the source does not report the nutrient. */
describe("zero vs null semantics", () => {
  it("tuna vitaminD is null (source does not report it), not 0", () => {
    const tuna = FOOD_MAP["usda-171986"];
    expect(tuna.per100g.vitaminD).toBeUndefined();
    const scaled = scaleFood(tuna, 100);
    expect(scaled.vitaminD).toBeNull();
  });

  it("oats vitaminD is 0 (reported as zero), scaled to exactly 0", () => {
    const oats = FOOD_MAP["usda-173904"];
    expect(oats.per100g.vitaminD).toBe(0);
    expect(scaleFood(oats, 40).vitaminD).toBe(0);
  });

  it("totals treat unknown as absent, known zero as a contribution", () => {
    const getFood = (id: string) => FOOD_MAP[id];
    // One entry with unknown vitaminD + one entry with known 0 → sum 0 but incomplete.
    const totals = computeTotals(
      [
        { foodId: "usda-171986", grams: 100, meal: "lunch" },
        { foodId: "usda-173904", grams: 100, meal: "breakfast" },
      ],
      getFood,
    );
    expect(totals.totals.vitaminD.sum).toBe(0);
    expect(totals.totals.vitaminD.complete).toBe(false);
  });

  it("custom food blanks stay unknown, entered values become known", () => {
    const custom: CustomFood = {
      id: "custom-test",
      name: "My drink",
      servingGrams: 240,
      servingLabel: "1 serving",
      perServing: { energy: 160, calcium: 350, vitaminD: 3 },
      createdAt: 0,
    };
    const food = customToFood(custom);
    expect(food.per100g.energy).toBeCloseTo((160 / 240) * 100, 5);
    expect(food.per100g.protein).toBeUndefined(); // blank = unknown
    const scaled = scaleFood(food, 240);
    expect(scaled.energy).toBeCloseTo(160, 5);
    expect(scaled.protein).toBeNull();
    expect(scaled.calcium).toBeCloseTo(350, 5);
  });
});
