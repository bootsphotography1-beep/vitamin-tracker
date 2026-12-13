import { describe, expect, it } from "vitest";
import { barcodeSourceRank, mergeBarcodeFoods } from "../src/lib/barcodeMerge";
import type { Food } from "../src/data/foodTypes";

/* Hits for one barcode are one product: a USDA branded label and an Open Food Facts entry for the same code merge into
 * one food (the better source), the other kept as a fallback. Build 152 showed the same papaya twice. */

function food(id: string, over: Partial<Food> = {}): Food {
  return {
    id,
    name: "Signature Select Papaya Chunks",
    source: "usda",
    gtinUpc: "021130094141",
    per100g: { energy: 40, protein: 0.5, carbohydrates: 10, totalFat: 0.1 },
    servings: [{ label: "1 serving (140 g)", grams: 140 }],
    ...over,
  } as Food;
}

const usdaBranded = food("usda-1", { dataset: "branded" });
const offEntry = food("off-021130094141", { dataset: "openfoodfacts", sharedSource: "openfoodfacts", name: "Signature Select Papaya chunks" });

describe("mergeBarcodeFoods", () => {
  it("merges a USDA branded hit and an Open Food Facts hit for the same barcode into one food", () => {
    const merged = mergeBarcodeFoods([offEntry, usdaBranded]);
    expect(merged.foods.map((f) => f.id)).toEqual(["usda-1"]);
    expect(merged.fallbacks.map((f) => f.id)).toEqual(["off-021130094141"]);
  });

  it("does not depend on the order the sources answered in", () => {
    expect(mergeBarcodeFoods([usdaBranded, offEntry]).foods[0].id).toBe("usda-1");
    expect(mergeBarcodeFoods([offEntry, usdaBranded]).foods[0].id).toBe("usda-1");
  });

  it("ranks the person's own food first, then USDA branded, other USDA, then Open Food Facts", () => {
    const own = food("custom-1", { custom: true, source: "label" });
    const sr = food("usda-2", { dataset: "sr-legacy" });
    expect([offEntry, sr, usdaBranded, own].map(barcodeSourceRank)).toEqual([4, 2, 1, 0]);
    expect(mergeBarcodeFoods([offEntry, sr, usdaBranded, own]).foods[0].id).toBe("custom-1");
  });

  it("uses the next source when the best one reports no calories", () => {
    const noEnergy = food("usda-1", { dataset: "branded", per100g: {} });
    const merged = mergeBarcodeFoods([noEnergy, offEntry]);
    expect(merged.foods.map((f) => f.id)).toEqual(["off-021130094141"]);
    expect(merged.fallbacks.map((f) => f.id)).toEqual(["usda-1"]);
  });

  it("keeps a single hit as it is, with no fallbacks", () => {
    expect(mergeBarcodeFoods([usdaBranded])).toEqual({ foods: [usdaBranded], fallbacks: [] });
    expect(mergeBarcodeFoods([])).toEqual({ foods: [], fallbacks: [] });
  });

  it("never merges two of the person's own foods saved under one barcode", () => {
    const a = food("custom-a", { custom: true, source: "label" });
    const b = food("custom-b", { custom: true, source: "label" });
    const merged = mergeBarcodeFoods([a, offEntry, b]);
    expect(merged.foods.map((f) => f.id)).toEqual(["custom-a", "custom-b"]);
    expect(merged.fallbacks.map((f) => f.id)).toEqual(["off-021130094141"]);
  });
});
