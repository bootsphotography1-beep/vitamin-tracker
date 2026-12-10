import { describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { microShares, microsAtFull, shortNutrient, toneOf } from "../src/lib/v7Micros";

const FOOD: Food = {
  id: "test-food",
  name: "Test food",
  source: "usda",
  per100g: { thiamin: 0.6, manganese: 2.3, vitaminC: 0 },
  servings: [{ label: "1 serving", grams: 100 }],
};

describe("toneOf", () => {
  it("vitamins are gold, minerals blue, electrolytes green (magnesium stays a mineral)", () => {
    expect(toneOf("thiamin")).toBe("vitamin");
    expect(toneOf("vitaminC")).toBe("vitamin");
    expect(toneOf("manganese")).toBe("mineral");
    expect(toneOf("magnesium")).toBe("mineral");
    expect(toneOf("potassium")).toBe("electrolyte");
    expect(toneOf("sodium")).toBe("electrolyte");
  });
});

describe("shortNutrient", () => {
  it("uses the short chip names and falls back to the label", () => {
    expect(shortNutrient("thiamin")).toBe("B1");
    expect(shortNutrient("manganese")).toBe("Mn");
    expect(shortNutrient("vitaminD")).toBe("Vit D");
  });
});

describe("microShares", () => {
  it("lists only nutrients the food has, biggest share first", () => {
    const shares = microShares(FOOD, 100);
    expect(shares.map((s) => s.id)).toEqual(["manganese", "thiamin"]);
    expect(shares[0]).toMatchObject({ pct: 100, short: "Mn", tone: "mineral", unit: "mg" });
    expect(shares[1]).toMatchObject({ pct: 50, short: "B1", tone: "vitamin" });
    for (let i = 1; i < shares.length; i += 1) expect(shares[i - 1].pct).toBeGreaterThanOrEqual(shares[i].pct);
  });

  it("scales with the portion and is empty for a non-positive amount", () => {
    expect(microShares(FOOD, 200).find((s) => s.id === "thiamin")?.pct).toBe(100);
    expect(microShares(FOOD, 0)).toEqual([]);
  });
});

describe("microsAtFull", () => {
  it("counts the nutrients at or above their daily value out of all vitamins and minerals", () => {
    const none = microsAtFull({});
    expect(none.reached).toBe(0);
    expect(none.of).toBeGreaterThan(10);
    const some = microsAtFull({ manganese: 2.3, thiamin: 0.5 });
    expect(some).toEqual({ reached: 1, of: none.of });
    expect(microsAtFull({ manganese: 5, thiamin: 1.2 }).reached).toBe(2);
  });
});
