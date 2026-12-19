import { describe, expect, it } from "vitest";
import { draftFromFood } from "../src/lib/barcodeMiss";
import type { Food } from "../src/data/foodTypes";

/* draftFromFood pre-fills the custom food form from a scanned food so the
 * person only corrects what is wrong. The barcode is preserved as gtinUpc so
 * the saved custom food wins future scans of the same code. */

function scannedFood(over: Partial<Food> = {}): Food {
  return {
    id: "usda-cherry-1",
    name: "Dark Sweet Cherries",
    source: "usda",
    dataset: "branded",
    brand: "Example Farms",
    gtinUpc: "012345678905",
    per100g: {
      energy: 70,
      protein: 1.1,
      carbohydrates: 16,
      fiber: 2.1,
      totalFat: 0.2,
      sugar: 12.8,
    },
    servings: [
      { label: "1 cup (138 g)", grams: 138 },
      { label: "100 g", grams: 100 },
    ],
    ...over,
  };
}

describe("draftFromFood", () => {
  it("pre-fills name, brand, barcode and serving from the scanned food", () => {
    const draft = draftFromFood(scannedFood(), "012345678905");
    expect(draft.name).toBe("Dark Sweet Cherries");
    expect(draft.brand).toBe("Example Farms");
    expect(draft.gtinUpc).toBe("012345678905");
    expect(draft.servingGrams).toBe("138");
    expect(draft.servingUnitId).toBe("g");
  });

  it("converts per-100g nutrients to per-serving amounts", () => {
    const draft = draftFromFood(scannedFood(), "012345678905");
    // 70 kcal/100g * 138g/100 = 96.6 kcal per serving
    expect(draft.values.energy).toBe("96.6");
    // 1.1g protein/100g * 138/100 = 1.518 → 1.52
    expect(draft.values.protein).toBe("1.52");
    // 16g carbs/100g * 138/100 = 22.08
    expect(draft.values.carbohydrates).toBe("22.08");
    // 2.1g fiber/100g * 138/100 = 2.898 → 2.9
    expect(draft.values.fiber).toBe("2.9");
  });

  it("strips non-digits from the barcode", () => {
    const draft = draftFromFood(scannedFood(), "0 12345 67890 5");
    expect(draft.gtinUpc).toBe("012345678905");
  });

  it("sets submitToDb to false (personal correction, not a new submission)", () => {
    const draft = draftFromFood(scannedFood(), "012345678905");
    expect(draft.submitToDb).toBe(false);
  });

  it("never pre-fills netCarbs (derived from carbs + fiber on save)", () => {
    const food = scannedFood({
      per100g: { energy: 70, carbohydrates: 16, fiber: 2.1, netCarbs: 13.9 },
    });
    const draft = draftFromFood(food, "012345678905");
    expect(draft.values.netCarbs).toBeUndefined();
    expect(draft.values.carbohydrates).toBeDefined();
    expect(draft.values.fiber).toBeDefined();
  });

  it("leaves unknown nutrients blank (never zero)", () => {
    const food = scannedFood({
      per100g: { energy: 70, protein: 1.1 },
    });
    const draft = draftFromFood(food, "012345678905");
    expect(draft.values.energy).toBeDefined();
    expect(draft.values.protein).toBeDefined();
    expect(draft.values.carbohydrates).toBeUndefined();
    expect(draft.values.totalFat).toBeUndefined();
    expect(draft.values.fiber).toBeUndefined();
  });

  it("falls back to 100g serving when the food has no servings", () => {
    const food = scannedFood({ servings: [] });
    const draft = draftFromFood(food, "012345678905");
    expect(draft.servingGrams).toBe("100");
    // per-100g values pass through unchanged at 100g serving
    expect(draft.values.energy).toBe("70");
  });

  it("omits brand when the food has none", () => {
    const food = scannedFood({ brand: undefined });
    const draft = draftFromFood(food, "012345678905");
    expect(draft.brand).toBeUndefined();
  });

  it("skips non-finite nutrient values", () => {
    const food = scannedFood({
      per100g: { energy: 70, protein: NaN, carbohydrates: Infinity },
    });
    const draft = draftFromFood(food, "012345678905");
    expect(draft.values.energy).toBe("96.6");
    expect(draft.values.protein).toBeUndefined();
    expect(draft.values.carbohydrates).toBeUndefined();
  });
});
