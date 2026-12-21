import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { filterFoods } from "../src/lib/search";

const generic: Food = { id: "usda-1", name: "Ground beef", source: "usda", dataset: "sr-legacy", per100g: {}, servings: [] };
const off: Food = { ...generic, id: "off-0012345678905", source: "label", dataset: "openfoodfacts", brand: "Market" };
const usual: Food = { ...off, id: "custom-1", custom: true, name: "Cooked 93% lean ground beef crumbles" };
const chicken: Food = { ...off, id: "custom-2", name: "Grilled chicken breast" };
const pool = [generic, off, usual, chicken];

describe("per-user mobile search", () => {
  it.each(["g", "gro", "ground b", "ground beef"])("prioritizes matching diary foods for %s", query => {
    const rank = (a: number, b: number) => filterFoods(pool, query, "all", {
      frequencyFirst: true, frequency: new Map([[usual.id, a], [off.id, b], [generic.id, 1]]),
      usual: new Map([[generic.id, 50]]),
    });
    expect(rank(10, 2)[0]).toBe(usual);
    expect(rank(2, 10)[0]).toBe(off);
    expect(rank(10, 2)[0]).toBe(usual);
  });
  it("never surfaces a frequent unrelated food", () => {
    expect(filterFoods(pool, "ground beef", "all", { frequencyFirst: true,
      frequency: new Map([[chicken.id, 100]]) })).not.toContain(chicken);
  });
});
