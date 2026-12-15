import { describe, expect, it } from "vitest";
import { NAV_ADD_LABEL, NAV_ITEMS } from "../src/components/navItems";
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
  it("is a glass pill of three tabs: Today, Trends, Train", () => {
    expect(NAV_ITEMS.map((i) => i.id)).toEqual(["diary", "nutrients", "recommendations"]);
    expect(NAV_ITEMS.map((i) => i.label)).toEqual(["Today", "Trends", "Train"]);
  });

  it("has no You tab: settings are reached from the header avatar", () => {
    expect(NAV_ITEMS.map((i) => i.id)).not.toContain("you");
    expect(NAV_ITEMS.map((i) => i.view)).not.toContain("preferences");
  });

  it("gives every tab a destination page", () => {
    for (const item of NAV_ITEMS) {
      expect(item.view).toBeTruthy();
    }
  });

  it("labels the separate floating plus for the Log sheet", () => {
    expect(NAV_ADD_LABEL).toBe("Add food");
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
