import { describe, expect, it } from "vitest";
import { barcodeSourceRank, energyConflicts, mergeBarcodeFoods } from "../src/lib/barcodeMerge";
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

describe("energyConflicts", () => {
  it("detects a 63 vs 90 kcal difference per 100 g across sources", () => {
    const usda = food("usda-cherry", { per100g: { energy: 63 } });
    const off = food("off-cherry", { per100g: { energy: 90 } });
    expect(energyConflicts(usda, off)).toBe(true);
  });

  it("detects a 70 vs 90 kcal gap (absolute threshold)", () => {
    const a = food("a", { per100g: { energy: 70 } });
    const b = food("b", { per100g: { energy: 90 } });
    expect(energyConflicts(a, b)).toBe(true);
  });

  it("detects a ratio conflict below the absolute threshold (50 vs 40 kcal)", () => {
    const a = food("a", { per100g: { energy: 40 } });
    const b = food("b", { per100g: { energy: 50 } });
    // diff = 10 (< 15 absolute), but 10/50 = 0.2 >= 0.2 ratio
    expect(energyConflicts(a, b)).toBe(true);
  });

  it("does not flag normal label rounding (40 vs 42 kcal)", () => {
    const a = food("a", { per100g: { energy: 40 } });
    const b = food("b", { per100g: { energy: 42 } });
    expect(energyConflicts(a, b)).toBe(false);
  });

  it("does not flag when either side has no energy value", () => {
    const withEnergy = food("a", { per100g: { energy: 40 } });
    const without = food("b", { per100g: {} });
    expect(energyConflicts(withEnergy, without)).toBe(false);
    expect(energyConflicts(without, withEnergy)).toBe(false);
  });

  it("does not flag identical values", () => {
    const a = food("a", { per100g: { energy: 40 } });
    const b = food("b", { per100g: { energy: 40 } });
    expect(energyConflicts(a, b)).toBe(false);
  });
});

describe("mergeBarcodeFoods — energy conflict surfacing", () => {
  it("surfaces both sources as choices when energy conflicts (cherries: 70 vs 90 kcal)", () => {
    const usda = food("usda-cherry", { dataset: "branded", per100g: { energy: 70, protein: 1, carbohydrates: 16, totalFat: 0.2 } });
    const off = food("off-cherry", { dataset: "openfoodfacts", sharedSource: "openfoodfacts", per100g: { energy: 90, protein: 1.1, carbohydrates: 20, totalFat: 0.3 } });
    const merged = mergeBarcodeFoods([usda, off]);
    expect(merged.foods.map((f) => f.id)).toEqual(["usda-cherry", "off-cherry"]);
    expect(merged.fallbacks).toEqual([]);
  });

  it("still merges when energy values are close (normal rounding)", () => {
    const usda = food("usda-1", { dataset: "branded", per100g: { energy: 40 } });
    const off = food("off-1", { dataset: "openfoodfacts", sharedSource: "openfoodfacts", per100g: { energy: 42 } });
    const merged = mergeBarcodeFoods([usda, off]);
    expect(merged.foods.map((f) => f.id)).toEqual(["usda-1"]);
    expect(merged.fallbacks.map((f) => f.id)).toEqual(["off-1"]);
  });

  it("a custom food still wins outright even when its energy conflicts with a database source", () => {
    const own = food("custom-1", { custom: true, source: "label", per100g: { energy: 90 } });
    const usda = food("usda-1", { dataset: "branded", per100g: { energy: 40 } });
    const merged = mergeBarcodeFoods([usda, own]);
    expect(merged.foods.map((f) => f.id)).toEqual(["custom-1"]);
    expect(merged.fallbacks.map((f) => f.id)).toEqual(["usda-1"]);
  });

  it("surfaces only the conflicting fallbacks, keeping non-conflicting ones as fallbacks", () => {
    const usda = food("usda-1", { dataset: "branded", per100g: { energy: 40 } });
    const offConflict = food("off-conflict", { dataset: "openfoodfacts", sharedSource: "openfoodfacts", per100g: { energy: 90 } });
    const offClose = food("off-close", { dataset: "openfoodfacts", sharedSource: "openfoodfacts", per100g: { energy: 41 } });
    const merged = mergeBarcodeFoods([usda, offConflict, offClose]);
    expect(merged.foods.map((f) => f.id)).toEqual(["usda-1", "off-conflict"]);
    expect(merged.fallbacks.map((f) => f.id)).toEqual(["off-close"]);
  });
});
