import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { mergeSearchFoods } from "../src/lib/onlineFoodSearch";
import { filterFoods, searchHistory } from "../src/lib/search";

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

describe("personal intent while typing", () => {
  const today = Date.UTC(2026, 11, 26);
  const log = (food: Food, days = 0) => ({ foodId: food.id, addedAt: today - days * 86_400_000 });
  const rank = (items: Food[], query: string, diary: ReturnType<typeof log>[]) =>
    filterFoods(items, query, "all", { frequencyFirst: true, ...searchHistory(diary, today) });

  it.each(["", "g", "gro", "ground b", "ground beef", "gruond beef"])(
    "uses both recency and frequency for %j, isolated to each diary", query => {
      const old = Array(4).fill(log(off, 180));
      expect(rank(pool, query, [...old, log(usual), log(usual)])[0]).toBe(usual);
      expect(rank(pool, query, [log(off), log(off), log(usual)])[0]).toBe(off);
      expect(rank(pool, query, [log(usual), log(off, 21)])[0]).toBe(usual);
    },
  );

  it("rejects interior letters, requires the next initial, and matches accented brands", () => {
    const oats = { ...off, name: "Rolled oats", brand: "Caf\u00e9" };
    expect(rank([oats], "a", [log(oats)])).toEqual([]);
    expect(rank([oats], "cafe", [log(oats)])).toEqual([oats]);
    expect(rank([oats], "c", [log(oats)])).toEqual([oats]);
    expect(rank([chicken, { ...generic, name: "Chicken wings" }], "chicken b", [])).toEqual([chicken]);
  });

  it("does not let frequent typos or compounds beat a whole food word", () => {
    for (const [wanted, frequent] of [["milk", "silk"], ["bread", "breadfruit"]]) {
      const direct = { ...generic, name: wanted };
      const noise = { ...off, name: frequent };
      const result = rank([noise, direct], wanted, Array(100).fill(log(noise)));
      expect(result[0]).toBe(direct);
    }
  });

  it("keeps a personal serving across brand-prefixed copies without collapsing distinct packages", () => {
    const own = { ...off, name: "Ground beef", servings: [{ label: "1 patty", grams: 112 }] };
    const copy = { ...own, id: "remote", name: "Market Ground Beef" };
    expect(mergeSearchFoods([own], [copy])).toEqual([own]);
    expect(mergeSearchFoods([own, copy], [])).toEqual([own]);
    const small = { ...own, gtinUpc: "00123" };
    const large = { ...copy, gtinUpc: "00456" };
    expect(mergeSearchFoods([small], [large])).toEqual([small, large]);
  });
});
