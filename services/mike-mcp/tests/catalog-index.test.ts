import { describe, expect, it } from "vitest";
import { CATALOG_FOODS, filterFoods, parseQuery, scoreFood } from "../src/app";
import { catalogueFoods, catalogueSize, getFoodById, matchByName, searchFoods } from "../src/catalogue";
import { CATALOG_IDS, CATALOG_SIZE } from "../src/generated/catalog-index";

/**
 * The generated index must agree with the app's own catalogue and ranking. These tests are the proof that the cold-path
 * speed-up changes no result: every record decodes to the app's record, and search and name matching return what the app's
 * `filterFoods` returns, in the same order, for a spread of real queries.
 */

const app = [...CATALOG_FOODS];

const QUERIES = [
  "oat", "oatmeal", "chicken breast", "chicken", "salmon", "salmon fillet baked", "banana", "egg", "eggs", "whole egg",
  "milk", "greek yogurt", "greek yoghurt", "yogurt", "apple", "broccoli", "rice", "brown rice", "rice cake lightly salted",
  "quaker oats", "cheerios", "peanut butter", "butter", "bread", "tofu", "turkey", "steak", "coffee", "tomato", "spinach",
  "kale", "potato", "sweet potato", "avocado", "tuna", "cheddar cheese", "almonds", "nutella", "Pepper, banana",
  "96 lean ground beef", "96/4 ground beef", "lean 96", "ground beef 90% lean", "96/4",
  "ab", "eg", "a", "x", "", "   ", "  Oats  ",
];

const NAMES = [
  "grilled chicken breast", "white rice, cooked", "oatmeal", "whole milk", "Greek yogurt plain", "unknown zorblax snack",
  "salmon", "broccoli steamed", "egg scrambled", "2% milk", "banana", "bread whole wheat", "peanut butter", "ab",
];

describe("the generated catalogue index", () => {
  it("is in step with the app's catalogue (rerun `npm run build:catalog-index` when this fails)", () => {
    expect(CATALOG_SIZE, "record count").toBe(app.length);
    expect(CATALOG_IDS.split("\n"), "ids in order").toEqual(app.map((f) => f.id));
  });

  it("decodes every record to exactly the app's record, in the app's order", () => {
    const mine = catalogueFoods();
    expect(mine).toHaveLength(app.length);
    const mismatches: string[] = [];
    for (let i = 0; i < app.length; i++) {
      // JSON keeps key order, so equal JSON means the same fields with the same values.
      if (JSON.stringify(mine[i]) !== JSON.stringify(app[i])) mismatches.push(app[i].id);
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it("finds records by id as the app does (curated, branded and USDA ids; unknown ids are absent)", () => {
    for (const id of ["usda-171477", "usda-173904", app[0].id, app[app.length - 1].id, app[Math.floor(app.length / 2)].id]) {
      expect(getFoodById(id), id).toStrictEqual(app.find((f) => f.id === id));
    }
    expect(getFoodById("usda-0")).toBeUndefined();
    expect(getFoodById("__proto__")).toBeUndefined();
    expect(catalogueSize()).toBe(app.length);
  });
});

describe("search ranking parity with the app's filterFoods", () => {
  for (const query of QUERIES) {
    it(`"${query}": the same records in the same order`, () => {
      const expected = filterFoods(app, query, "all").map((f) => f.id);
      const got = searchFoods(query, 100_000).map((f) => f.id);
      expect(got).toEqual(expected);
    });
  }

  it("the first results are the app's first results, with their full records", () => {
    for (const query of ["oat", "chicken breast", "egg", "banana"]) {
      const expected = filterFoods(app, query, "all").slice(0, 5);
      expect(searchFoods(query, 5)).toStrictEqual(expected);
    }
  });
});

describe("name matching parity (log_meal's catalogue match)", () => {
  for (const name of NAMES) {
    it(`"${name}"`, () => {
      const [top] = filterFoods(app, name, "all");
      const score = top ? (scoreFood(top, parseQuery(name.trim())) ?? 0) : null;
      const got = matchByName(name);
      if (!top) {
        expect(got).toBeNull();
        return;
      }
      expect(got?.food.id).toBe(top.id);
      expect(got?.score).toBe(score);
      const confidence = (score ?? 0) >= 400 ? "high" : (score ?? 0) >= 300 ? "medium" : "low";
      expect(got?.confidence).toBe(confidence);
    });
  }
});
