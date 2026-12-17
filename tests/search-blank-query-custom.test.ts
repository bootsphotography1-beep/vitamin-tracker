import { describe, expect, it } from "vitest";
import { FOODS } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";
import { blankQueryPool, filterFoods } from "../src/lib/search";

/* Build 158 phone test: "Organic MCT Oil · Custom food" sat on top of the default
 * (blank query) results. Custom foods are no longer pinned; frequent foods still lead. */
const mct: Food = {
  id: "custom-mct",
  name: "Organic MCT Oil",
  source: "label",
  per100g: { energy: 860, fat: 100 },
  servings: [{ label: "1 tbsp (14 g)", grams: 14 }, { label: "100 g", grams: 100 }],
  custom: true,
};

describe("blank query pool", () => {
  it("lists the curated picks before custom foods", () => {
    const pool = blankQueryPool([mct], FOODS);
    expect(pool[0]).toBe(FOODS[0]);
    expect(pool.at(-1)).toBe(mct);
    const shown = filterFoods(pool, "", "all", { frequency: new Map() });
    expect(shown[0].custom).not.toBe(true);
  });

  it("still lifts a frequently logged food to the top, custom or not", () => {
    const pool = blankQueryPool([mct], FOODS);
    const frequent = FOODS[5];
    const ranked = filterFoods(pool, "", "all", { frequency: new Map([[frequent.id, 4], [mct.id, 2]]) });
    expect(ranked[0]).toBe(frequent);
    expect(ranked[1]).toBe(mct);
  });

  it("keeps a custom food that shares a curated id out of the list twice", () => {
    const pool = blankQueryPool([{ ...FOODS[0], custom: true }], FOODS);
    expect(pool.filter((food) => food.id === FOODS[0].id)).toHaveLength(1);
  });
});
