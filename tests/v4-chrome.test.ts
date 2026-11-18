import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "../src/components/navItems";
import { filterFoods } from "../src/lib/search";
import { FOODS } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";

const custom: Food = {
  id: "custom-test",
  name: "My fortified oat drink",
  source: "label",
  per100g: {},
  servings: [{ label: "1 serving", grams: 240 }],
  custom: true,
};

const other: Food = {
  id: "usda-test",
  name: "Plain rice, cooked",
  source: "usda",
  per100g: {},
  servings: [],
};

describe("v4 bottom navigation", () => {
  it("keeps the designed order and labels", () => {
    expect(NAV_ITEMS.map((i) => i.id)).toEqual(["diary", "nutrients", "add", "eat", "you"]);
    expect(NAV_ITEMS.map((i) => i.label)).toEqual(["Diary", "Nutrients", "Add food", "Eat better", "You"]);
  });

  it("gives every item except the centre action a destination page", () => {
    for (const item of NAV_ITEMS) {
      if (item.id === "add") {
        expect(item.view).toBeNull();
      } else {
        expect(item.view).not.toBeNull();
      }
    }
  });
});

describe("food search", () => {
  const catalogue = [...FOODS.slice(0, 20), custom, other];

  it("lists the whole tab when the query is blank", () => {
    expect(filterFoods(catalogue, "", "all")).toHaveLength(catalogue.length);
    expect(filterFoods(catalogue, "   ", "all")).toHaveLength(catalogue.length);
  });

  it("matches the food name case-insensitively on any part of it", () => {
    const hits = filterFoods(catalogue, "OATS", "all").map((f) => f.name.toLowerCase());
    expect(hits.length).toBeGreaterThan(0);
    for (const name of hits) expect(name).toContain("oat");
  });

  it("ignores surrounding whitespace in the query", () => {
    expect(filterFoods(catalogue, "  rice ", "all").map((f) => f.id)).toEqual(
      filterFoods(catalogue, "rice", "all").map((f) => f.id),
    );
    expect(filterFoods(catalogue, "  rice ", "all").length).toBeGreaterThan(0);
  });

  it("returns nothing when no name matches", () => {
    expect(filterFoods(catalogue, "zzzz-not-a-food", "all")).toEqual([]);
  });

  it("keeps My foods to the foods the user entered", () => {
    expect(filterFoods(catalogue, "", "my").map((f) => f.id)).toEqual([custom.id]);
    expect(filterFoods(catalogue, "rice", "my")).toEqual([]);
  });
});
