import { describe, expect, it } from "vitest";
import { searchSourceLabel } from "../src/components/SearchScreen";
import type { Food } from "../src/data/foodTypes";

/* Search results v9.1 (Figma 184:458): the database at the right under the kcal. Foundation and branded records are both
 * FoodData Central, so they read "USDA FDC"; SR Legacy reads "USDA SR"; Open Food Facts keeps its name. */
const food = (over: Partial<Food>): Food => ({ id: "x", name: "X", source: "usda", per100g: {}, servings: [], ...over }) as Food;

describe("search result source label", () => {
  it("reads USDA FDC for Foundation and branded records", () => {
    expect(searchSourceLabel(food({ dataset: "foundation" }))).toBe("USDA FDC");
    expect(searchSourceLabel(food({ dataset: "branded" }))).toBe("USDA FDC");
  });
  it("reads USDA SR for SR Legacy and Open Food Facts by name", () => {
    expect(searchSourceLabel(food({ dataset: "sr-legacy" }))).toBe("USDA SR");
    expect(searchSourceLabel(food({ dataset: "openfoodfacts", sharedSource: "openfoodfacts" }))).toBe("Open Food Facts");
  });
});
