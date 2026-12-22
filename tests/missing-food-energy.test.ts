import { describe, expect, it } from "vitest";
import { foodEnergy } from "../supabase/functions/_shared/foodEnergy";
import { mapOffRecord } from "../supabase/functions/_shared/food-verify/providers/off";
import { mapOffProduct } from "../supabase/functions/off-barcode/off";
import { compactItem } from "../supabase/functions/usda-barcode/logic";
import { sanitizeBarcodeFood } from "../src/lib/barcodeLookup";
import { customToFood } from "../src/lib/foods";
import { computeTotals, scaleFood } from "../src/lib/nutrition";
import { mapFdcSearchItem, mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";

const macros = { protein: 0, carbohydrates: 3.94, totalFat: 0, fiber: 0 };
const raw = { code: "0096619053988", product_name: "organic coconut water", serving_size: "330 ml",
  nutriments: { "energy-kcal_100g": 5000, "energy-kj_100g": 66.98, carbohydrates_100g: 3.94, proteins_100g: 0, fat_100g: 0 } };

describe("missing energy", () => {
  it("scales the same unrounded estimate in a legacy diary row, edit and day totals", () => {
    const food = sanitizeBarcodeFood({ id: "off-" + raw.code, name: raw.product_name, source: "label",
      dataset: "openfoodfacts", per100g: { energy: null, ...macros }, servings: [] })!;
    expect(food.per100g.energy).toBe(15.76);
    expect(scaleFood({ per100g: macros }, 330).energy).toBe(52.01);
    expect(sanitizeBarcodeFood({ ...food, per100g: { ...macros, energy: 5000 } })?.per100g.energy).toBe(15.76);
    const totals = computeTotals([{ foodId: food.id, grams: 330, meal: "snacks" }], () => food);
    expect(totals.kcal).toBe(52.01);
    expect(totals.totals.carbohydrates.sum).toBe(13);
    expect(macros).not.toHaveProperty("energy");
    const snap = customToFood({ id: "snap-old", name: food.name, servingGrams: 100, servingLabel: "100 g",
      perServing: { ...macros, energy: 5000 }, createdAt: 1 });
    expect(scaleFood(snap, 330).energy).toBe(52.01);
  });

  it("scales custom per-serving grams once and leaves the entered label alone", () => {
    const perServing = { energy: null, protein: 2, carbohydrates: 13, fiber: 3, totalFat: 1 };
    const food = customToFood({ id: "custom-a", name: "Snack", servingGrams: 330, servingLabel: "330 g", perServing, createdAt: 1 });
    expect(scaleFood(food, 330).energy).toBe(57);
    expect(perServing.energy).toBeNull();
  });

  it("keeps kcal including zero, then prefers kJ, then uses only digestible grams", () => {
    expect(foodEnergy({ ...macros, energy: 0, energyKj: 66.98 })).toBe(0);
    expect(foodEnergy({ ...macros, energy: null, energyKj: 66.98 })).toBeCloseTo(16.01, 2);
    expect(foodEnergy({ ...macros, energy: NaN, energyKj: -1 })).toBe(15.76);
    expect(foodEnergy({ protein: 2, totalFat: 1, carbohydrates: 10, fiber: 2, polyols: 5 })).toBe(29);
    expect(foodEnergy({ totalFat: 1 })).toBe(9);
    expect(foodEnergy({ protein: 0, totalFat: 0, carbohydrates: 0 })).toBe(0);
    for (const n of [{}, { protein: 100, fiber: 40 }, { protein: 0 }, { fiber: 10 }, { ...macros, fiber: 5 }, { ...macros, sugarAlcohols: 3.94 }]) {
      expect(foodEnergy(n)).toBeUndefined();
    }
    expect(foodEnergy(macros, "Erythritol sweetener")).toBeUndefined();
    expect(foodEnergy(macros, "Gum", "sorbitol, flavour")).toBeUndefined();
  });

  it("prefers valid kJ on all OFF paths and handles serving-only energy", () => {
    for (const food of [mapOpenFoodFactsItem(raw), mapOffRecord(raw), mapOffProduct(raw, "00096619053988")]) {
      expect(food?.per100g.energy).toBeCloseTo(66.98 / 4.184, 3);
    }
    expect(mapOpenFoodFactsItem({ ...raw, nutriments: { "energy-kj_serving": 221 } })?.per100g.energy).toBeCloseTo(16.007, 2);
    const fiberOnly = mapOffProduct({ ...raw, nutriments: { "energy-kcal_100g": 2880, "energy-kj_100g": 1898.73,
      proteins_100g: 0, fat_100g: 0, carbohydrates_100g: 6, fiber_100g: 7.6 } }, "00096619053988");
    expect(fiberOnly?.per100g.energy).toBeUndefined();
    const eu = mapOffProduct({ ...raw, countries_tags: ["en:france"], nutriments: { carbohydrates_100g: 12, fiber_100g: 3, polyols_100g: 5 } }, "00096619053988");
    expect(eu?.per100g).toMatchObject({ carbohydrates: 15, fiber: 3, energy: 28 });
  });

  it("never recreates 400 kcal from a sugar alcohol cache hit", () => {
    const item = mapOffProduct({ ...raw, nutriments: { proteins_100g: 0, fat_100g: 0, carbohydrates_100g: 100, polyols_100g: 100 } }, "00096619053988")!;
    const food = sanitizeBarcodeFood({ ...item, id: "test", source: "label", servings: [] })!;
    expect(scaleFood(food, 100).energy).toBeNull();
    expect(sanitizeBarcodeFood({ ...food, per100g: { ...food.per100g, energy: 0 } })?.per100g.energy).toBe(0);
  });

  it("preserves USDA kJ on compact writes and direct reads", () => {
    const item = { fdcId: 1, description: "Water", foodMeasures: [], foodNutrients: [
      { nutrientNumber: "268", unitName: "kJ", value: 41.84 }, { nutrientNumber: "205", value: 3 },
    ] };
    expect(compactItem(item)?.n).toMatchObject({ "208": 10 });
    expect(mapFdcSearchItem(item)?.per100g.energy).toBe(10);
  });
});
