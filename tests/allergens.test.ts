import { describe, expect, it } from "vitest";
import { effectiveExclusionTags, inferFoodExclusionTags, matchingExclusionLabels } from "../src/lib/allergens";
import { computeRecommendations } from "../src/lib/recommendations";
import { FOOD_MAP } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";

function stubFood(name: string, extra: Partial<Food> = {}): Food {
  return {
    id: `stub-${name.toLowerCase().replace(/\W+/g, "-")}`,
    name,
    source: "usda",
    per100g: { energy: 200 },
    servings: [{ label: "100 g", grams: 100 }],
    ...extra,
  };
}

describe("allergen safety detection (R49)", () => {
  it("flags dairy foods even when bundled catalog metadata omits the dairy tag", () => {
    expect(matchingExclusionLabels(stubFood("Candies, milk chocolate"), ["dairy"])).toEqual(["Dairy"]);
    expect(matchingExclusionLabels(stubFood("Crackers, milk"), ["dairy"])).toEqual(["Dairy"]);
    expect(matchingExclusionLabels(stubFood("Milk and cereal bar"), ["dairy"])).toEqual(["Dairy"]);
    expect(matchingExclusionLabels(stubFood("Cheese, mozzarella, whole milk"), ["dairy"])).toEqual(["Dairy"]);
  });

  it("avoids false positives on plant milks, nut butters, and safe homonyms", () => {
    expect(matchingExclusionLabels(stubFood("Oat milk, unsweetened"), ["dairy"])).toEqual([]);
    expect(matchingExclusionLabels(stubFood("Almond milk, original"), ["dairy"])).toEqual([]);
    expect(matchingExclusionLabels(stubFood("Peanut butter, smooth"), ["dairy"])).toEqual([]);
    expect(matchingExclusionLabels(stubFood("Butternut squash, raw"), ["dairy"])).toEqual([]);
    expect(matchingExclusionLabels(stubFood("Eggplant, raw"), ["eggs"])).toEqual([]);
    expect(matchingExclusionLabels(stubFood("Buckwheat groats"), ["gluten"])).toEqual([]);
  });

  it("still flags real tree nuts, peanuts, eggs, fish, and gluten", () => {
    expect(inferFoodExclusionTags("Ferrero Nutella Hazelnut Spread", "hazelnuts, skimmed milk powder")).toEqual(
      expect.arrayContaining(["dairy", "treeNuts"]),
    );
    expect(effectiveExclusionTags(stubFood("Peanut butter, smooth"))).toContain("peanuts");
    expect(effectiveExclusionTags(stubFood("Egg, hard-boiled"))).toContain("eggs");
    expect(effectiveExclusionTags(stubFood("Salmon, chinook, smoked"))).toContain("fish");
  });

  it("de-duplicates food additions so Eat better never suggests the same food twice", () => {
    const entries = [
      { foodId: "usda-173944", grams: 120, meal: "breakfast" as const }, // Banana
    ];
    const recs = computeRecommendations(entries, (id) => FOOD_MAP[id], [], "none", []);
    const ids = recs.additions.map((a) => a.food.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
