/* The quiet labels on an Orbit food row: where the food comes from (shortSource) and what a unit picker
 * value is called (unitName). Expectations are written from the product rules, not from the code:
 *
 *  H. shortSource: custom meal -> "Custom meal", custom food -> "Custom food", Open Food Facts ->
 *     "Open Food Facts", USDA branded with a brand -> the brand, plain USDA -> "Generic".
 *     unitName: grams -> "Grams", "__unit:ml__" -> "Milliliters", a household label is returned
 *     unchanged.
 */
import { describe, expect, it } from "vitest";
import { servingText, shortSource, unitName } from "../src/components/orbit/foodLabels";
import { GRAMS_UNIT_VALUE } from "../src/lib/portionUnits";
import type { Food } from "../src/data/foodTypes";

function food(partial: Partial<Food> & Pick<Food, "id" | "name">): Food {
  return { source: "usda", per100g: { energy: 100 }, servings: [], ...partial } as Food;
}

describe("shortSource (rule H)", () => {
  it("names a custom meal and a custom food", () => {
    expect(shortSource(food({ id: "custom-meal-1", name: "My usual breakfast", customMeal: true }))).toBe("Custom meal");
    expect(shortSource(food({ id: "custom-food-1", name: "My granola", source: "label", custom: true }))).toBe("Custom food");
  });

  it("names Open Food Facts", () => {
    expect(shortSource(food({ id: "off-1", name: "Some snack bar", dataset: "openfoodfacts" }))).toBe("Open Food Facts");
    expect(shortSource(food({ id: "off-2", name: "Some snack bar", sharedSource: "openfoodfacts" }))).toBe("Open Food Facts");
  });

  it("shows the brand for USDA branded, and Generic for plain USDA", () => {
    expect(shortSource(food({ id: "branded-1", name: "Granola bars", dataset: "branded", brand: "Acme Farms" }))).toBe("Acme Farms");
    expect(shortSource(food({ id: "usda-1", name: "Rolled oats, dry" }))).toBe("Generic");
    expect(shortSource(food({ id: "usda-2", name: "Kale, raw", dataset: "foundation" }))).toBe("Generic");
  });
});

describe("servingText", () => {
  it.each([
    ["2 tortillas (40 g)", 40, "2 tortillas", "40 g"],
    ["3 TORTILLAS (57 g)", 57, "3 tortillas", "57 g"],
    ["1 Tortilla(31g)", 31, "1 Tortilla", "31 g"],
    ["1 ONZ (28 g)", 28, "1 oz", "28 g"],
    ["1/2 cup (40g) (40 g)", 40, "1/2 cup", "40 g"],
    ["40 g", 40, "1 serving", "40 g"],
    ["Serving (40 g)", 40, "1 serving", "40 g"],
    ["1 serving (240 ml)", 240, "1 serving", "240 mL"],
    ["330 ml", 330, "1 serving", "330 mL"],
    ["1 medium", 118, "1 medium", "118 g"],
    ["container (5.3 oz)", 150, "container (5.3 oz)", "150 g"],
    ["1 tsp (2.5 g)", 2.5, "1 tsp", "2.5 g"],
    ["30 g (2 tbsp)", 30, "30 g (2 tbsp)", ""],
  ])("%s (%d g) reads %s, %s", (label, grams, name, weight) => {
    expect(servingText({ label, grams })).toEqual({ name, weight });
  });
});

describe("unitName (rule H)", () => {
  it("names the gram and millilitre picker values", () => {
    expect(unitName(GRAMS_UNIT_VALUE)).toBe("Grams");
    expect(unitName("__unit:ml__")).toBe("Milliliters");
  });

  it("returns a household serving label unchanged", () => {
    expect(unitName("1 medium")).toBe("1 medium");
    expect(unitName("container (5.3 oz)")).toBe("container (5.3 oz)");
  });
});
