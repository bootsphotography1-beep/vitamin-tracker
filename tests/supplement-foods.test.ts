import { describe, expect, it } from "vitest";
import { isSupplementFood } from "../src/components/mascot/earnCoverage";
import { NUTRIENT_MAP } from "../src/data/nutrients";
import { getFoodResolver } from "../src/lib/foods";
import { computeTotals } from "../src/lib/nutrition";
import { supplementDef } from "../src/lib/supplements/catalog";
import {
  buildSupplementEntry,
  draftFromEntry,
  getSupplementFood,
  isSupplementEntry,
  nutrientsAdded,
  supplementDefForFoodId,
  supplementRowDose,
} from "../src/lib/supplements/foods";

describe("getSupplementFood and resolver integration", () => {
  it("builds a complete label food for supp-vitamin-d3 recognised by earnCoverage", () => {
    const food = getSupplementFood("supp-vitamin-d3")!;
    expect(food).toBeDefined();
    expect(food.per100g.vitaminD).toBe(100);
    expect(food.per100g.vitaminC).toBe(0);
    expect(food.per100g.energy).toBe(0);
    expect(food.source).toBe("label");
    expect(food.description).toContain("Dietary supplement");
    expect(isSupplementFood(food)).toBe(true);
  });

  it("returns undefined for unknown supplement ids and non-supplement ids", () => {
    expect(getSupplementFood("supp-nope")).toBeUndefined();
    expect(getSupplementFood("usda-123")).toBeUndefined();
    expect(supplementDefForFoodId("supp-n-notanutrient")).toBeUndefined();
  });

  it("builds manual nutrient foods and an all-zero supp-other food", () => {
    const calcium = getSupplementFood("supp-n-calcium")!;
    expect(calcium).toBeDefined();
    expect(calcium.per100g.calcium).toBe(100);

    const other = getSupplementFood("supp-other")!;
    expect(other).toBeDefined();
    const values = Object.values(other.per100g);
    expect(values.length).toBeGreaterThan(0);
    expect(values.every((v) => v === 0)).toBe(true);
  });

  it("resolves supplement ids via getFoodResolver", () => {
    const resolve = getFoodResolver([]);
    expect(resolve("supp-magnesium-glycinate")).toBeDefined();
  });

  it("contributes totals without breaking completeness for other nutrients", () => {
    const result = computeTotals(
      [{ foodId: "supp-vitamin-d3", grams: 125, meal: "snacks" }],
      getFoodResolver([]),
    );
    expect(result.totals.vitaminD.sum).toBe(125);
    expect(result.totals.vitaminD.complete).toBe(true);
    expect(result.totals.vitaminC.complete).toBe(true);
  });
});

describe("buildSupplementEntry", () => {
  it("builds a valid supplement diary entry preserving logged dose and unit", () => {
    const d3 = supplementDef("vitamin-d3")!;
    const result = buildSupplementEntry(
      { def: d3, name: "Vitamin D3", amount: 5000, unit: "IU", strength: null },
      { date: "2026-12-21", addedAt: 1 },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.countsNutrients).toBe(true);
    expect(result.entry.grams).toBe(125);
    expect(result.entry.amount).toBe(5000);
    expect(result.entry.unit).toBe("IU");
    expect(result.entry.meal).toBe("snacks");
    expect(result.entry.foodId).toBe("supp-vitamin-d3");
  });

  it("rejects blank names", () => {
    const d3 = supplementDef("vitamin-d3")!;
    expect(
      buildSupplementEntry(
        { def: d3, name: "  ", amount: 5000, unit: "IU", strength: null },
        { date: "2026-12-21", addedAt: 1 },
      ),
    ).toEqual({ ok: false, reason: "name" });
  });

  it("fails on missing strength unless withoutNutrients is enabled", () => {
    const mag = supplementDef("magnesium-glycinate")!;
    expect(
      buildSupplementEntry(
        { def: mag, name: "Magnesium glycinate", amount: 5, unit: "ml", strength: null },
        { date: "2026-12-21", addedAt: 1 },
      ),
    ).toEqual({ ok: false, reason: "strength" });

    const fallback = buildSupplementEntry(
      { def: mag, name: "Magnesium glycinate", amount: 5, unit: "ml", strength: null },
      { date: "2026-12-21", addedAt: 1, withoutNutrients: true },
    );
    expect(fallback.ok).toBe(true);
    if (!fallback.ok) return;

    expect(fallback.countsNutrients).toBe(false);
    expect(fallback.entry.foodId).toBe("supp-other");
    expect(fallback.entry.grams).toBe(5);
    expect(fallback.entry.unit).toBe("ml");
  });

  it("keeps options.id when provided", () => {
    const d3 = supplementDef("vitamin-d3")!;
    const result = buildSupplementEntry(
      { def: d3, name: "Vitamin D3", amount: 2000, unit: "IU", strength: null },
      { id: "fixed-id-123", date: "2026-12-21", addedAt: 1 },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry.id).toBe("fixed-id-123");
    }
  });
});

describe("draftFromEntry and supplementRowDose", () => {
  it("reconstructs a counted entry draft with inferred strength", () => {
    const draft = draftFromEntry({
      foodId: "supp-vitamin-d3",
      name: "Vitamin D3",
      grams: 250,
      amount: 2,
      unit: "softgel",
    });
    expect(draft).not.toBeNull();
    expect(draft?.unit).toBe("softgel");
    expect(draft?.amount).toBe(2);
    expect(draft?.strength).toEqual({ amount: 5000, unit: "IU" });
  });

  it("reconstructs a synced row using the basis unit", () => {
    const draft = draftFromEntry({
      foodId: "supp-vitamin-d3",
      name: "Vitamin D3",
      grams: 125,
      amount: 125,
      unit: "g",
    });
    expect(draft).not.toBeNull();
    expect(draft?.unit).toBe("mcg");
    expect(draft?.amount).toBe(125);
    expect(draft?.strength).toBeNull();
  });

  it("returns null for unknown food ids", () => {
    expect(
      draftFromEntry({ foodId: "usda-1", name: "Apple", grams: 100, amount: 100, unit: "g" }),
    ).toBeNull();
  });

  it("formats logged and synced supplement doses", () => {
    expect(
      supplementRowDose({ foodId: "supp-vitamin-d3", grams: 125, amount: 5000, unit: "IU" }),
    ).toBe("5,000 IU");
    expect(
      supplementRowDose({ foodId: "supp-vitamin-d3", grams: 250, amount: 2, unit: "softgel" }),
    ).toBe("2 softgels");
    expect(
      supplementRowDose({ foodId: "supp-magnesium-glycinate", grams: 100, amount: 1, unit: "capsule" }),
    ).toBe("1 capsule");
    expect(
      supplementRowDose({ foodId: "supp-cod-liver-oil", grams: 1, amount: 5, unit: "ml" }),
    ).toBe("5 mL");
    expect(
      supplementRowDose({ foodId: "supp-vitamin-d3", grams: 125, amount: 125, unit: "g" }),
    ).toBe("125 mcg");
  });
});

describe("nutrientsAdded and isSupplementEntry", () => {
  it("lists micronutrients first with positive amounts for multivitamin", () => {
    const added = nutrientsAdded(supplementDef("multivitamin")!, 1);
    expect(added.length).toBeGreaterThan(0);
    const firstCategory = NUTRIENT_MAP[added[0].id].category;
    expect(firstCategory === "vitamins" || firstCategory === "minerals").toBe(true);
    expect(added.every((item) => item.amount > 0)).toBe(true);
  });

  it("returns exact vitamin D3 nutrient summary and empty list for creatine", () => {
    const d3Added = nutrientsAdded(supplementDef("vitamin-d3")!, 50);
    expect(d3Added).toHaveLength(1);
    expect(d3Added[0]).toMatchObject({ id: "vitaminD", amount: 50, dvPct: 250 });

    expect(nutrientsAdded(supplementDef("creatine")!, 1)).toEqual([]);
  });

  it("identifies supplement diary entries", () => {
    expect(isSupplementEntry({ foodId: "supp-x" })).toBe(true);
    expect(isSupplementEntry({ foodId: "usda-1" })).toBe(false);
    expect(isSupplementEntry(null)).toBe(false);
  });
});
