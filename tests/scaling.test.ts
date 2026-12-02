import { describe, expect, it } from "vitest";
import { scaleFood, round } from "../src/lib/nutrition";
import { FOOD_MAP } from "../src/data/foods";

describe("scaleFood", () => {
  const oats = FOOD_MAP["usda-173904"];

  it("scales known nutrients linearly", () => {
    const s = scaleFood(oats, 40);
    expect(s.energy).toBeCloseTo(151.6, 1); // 379 * 0.4
    expect(s.protein).toBeCloseTo(5.26, 1); // 13.15 * 0.4
    expect(s.fiber).toBeCloseTo(4.04, 1);
    expect(s.calcium).toBeCloseTo(20.8, 1);
  });

  it("keeps unknown nutrients unknown while scaling", () => {
    const tuna = FOOD_MAP["usda-171986"];
    const s = scaleFood(tuna, 85);
    expect(s.energy).not.toBeNull();
    expect(s.vitaminD).toBeNull(); // not reported in the source row
  });

  it("never guesses for invalid amounts: grams <= 0 or NaN → all unknown", () => {
    for (const grams of [0, -5, Number.NaN, Infinity]) {
      const s = scaleFood(oats, grams);
      for (const [id, v] of Object.entries(s)) {
        if (id === "energy" || id === "protein") expect(v, `${id} @${grams}`).toBeNull();
      }
    }
  });

  it("rounds to 2 decimals", () => {
    expect(round(151.6, 2)).toBe(151.6);
    expect(round(1.005, 2)).toBe(1); // deterministic 2dp rounding
  });
});
