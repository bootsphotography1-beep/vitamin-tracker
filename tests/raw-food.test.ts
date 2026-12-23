import { describe, expect, it } from "vitest";
import { customFoodFromDraft, draftErrors } from "../src/lib/customFoodDraft";
import { customToFood } from "../src/lib/foods";
import { scaleFood } from "../src/lib/nutrition";
import {
  applyRawFood,
  attachRawFood,
  detachRawFood,
  rawAmounts,
  rawFoodName,
  rawPickerResults,
  shownRawAmount,
} from "../src/lib/rawFood";
import { labelEntry, labelValues } from "../src/lib/labelEntry";
import type { CustomFoodDraft } from "../src/lib/labelOcr";
import type { Food } from "../src/data/foodTypes";

const food = (name: string, per100g: Food["per100g"], extra: Partial<Food> = {}): Food => ({
  id: name,
  name,
  source: "usda",
  per100g,
  servings: [],
  ...extra,
});

/** 500 g of this is exactly the amounts below x 5. copper and omega3 stand for nutrients beyond the macros. */
const CHICKEN = food(
  "Chicken breast, raw",
  { energy: 120, protein: 22.5, carbohydrates: 0, totalFat: 2.6, iron: 0.37, vitaminB12: 0.21, selenium: 22.8, polyols: 0.1 },
  { gtinUpc: "0123456789012", brand: "Farm" },
);

const BLANK: CustomFoodDraft = { name: "", servingGrams: "", servingUnitId: "g", values: {} };

const weighed = (draft: CustomFoodDraft, raw: string, cooked?: string) =>
  applyRawFood({ ...draft, servingGrams: raw, ...(cooked !== undefined ? { cookedWeight: cooked } : {}) });

describe("raw to cooked", () => {
  const draft = weighed(attachRawFood(BLANK, CHICKEN), "500", "380");

  it("keeps the raw totals over the cooked weight, for energy, macros and micros", () => {
    expect(draftErrors(draft)).toEqual({});
    const saved = customFoodFromDraft(draft);
    expect(saved).toMatchObject({
      servingGrams: 380,
      servingLabel: "380 g",
      uncookedServing: { amount: 500, unitId: "g", grams: 500 },
      shareOptOut: true,
      name: "Chicken breast",
    });
    expect(saved).not.toHaveProperty("gtinUpc");
    expect(saved).not.toHaveProperty("brand");
    // Exactly the source x 5, nutrients without a form row included.
    for (const [id, per100] of Object.entries(CHICKEN.per100g)) {
      expect((saved.perServing as Record<string, number>)[id]).toBe((per100 * 500) / 100);
    }
    const cooked = customToFood(saved);
    const all = scaleFood(cooked, 380);
    expect(all.energy).toBeCloseTo(600, 9);
    expect(all.vitaminB12).toBeCloseTo(1.05, 9);
    expect(cooked.per100g.protein).toBeCloseTo(22.5 * (500 / 380), 9);
    expect(cooked.per100g.selenium).toBeCloseTo(22.8 * (500 / 380), 9);
    const half = scaleFood(cooked, 190);
    expect(half.protein).toBeCloseTo(56.25, 1);
    expect(half.iron).toBeCloseTo(0.925, 1);
  });

  it("works when the food gains weight", () => {
    const rice = food("Rice, white, uncooked", { energy: 365, protein: 7.1, carbohydrates: 80, totalFat: 0.7 });
    const saved = customFoodFromDraft(weighed(attachRawFood(BLANK, rice), "100", "290"));
    expect(saved).toMatchObject({ name: "Rice, white", servingGrams: 290 });
    expect(saved.perServing.energy).toBe(365);
    expect(customToFood(saved).per100g.energy).toBeCloseTo(365 / 2.9, 9);
  });

  it("takes ounces for both weights", () => {
    const saved = customFoodFromDraft(weighed({ ...attachRawFood(BLANK, CHICKEN), servingUnitId: "oz" }, "16", "12"));
    expect(saved.servingLabel).toBe("12 oz");
    expect(saved.uncookedServing).toMatchObject({ amount: 16, unitId: "oz", grams: 453.59 });
    expect(saved.perServing.energy).toBe((120 * 453.59) / 100);
  });

  it("keeps unknown unknown, never zero", () => {
    const saved = customFoodFromDraft(draft);
    expect(saved.perServing).not.toHaveProperty("vitaminC");
    expect(saved.perServing).not.toHaveProperty("fiber");
    expect(draft.values).not.toHaveProperty("vitaminC");
    expect(rawAmounts({ protein: 1, netCarbs: 3 }, 200)).toEqual({ protein: 2 });
  });

  it("keeps a typed or cleared amount through a weight change", () => {
    const edited: CustomFoodDraft = {
      ...draft,
      rawFood: { ...draft.rawFood!, typed: ["protein", "iron"] },
      values: { ...draft.values, protein: "100" },
    };
    delete edited.values.iron;
    const next = weighed(edited, "600");
    expect(next.values.protein).toBe("100");
    expect(next.values).not.toHaveProperty("iron");
    expect(next.values.energy).toBe("720");
    const saved = customFoodFromDraft(next);
    expect(saved.perServing.protein).toBe(100);
    expect(saved.perServing).not.toHaveProperty("iron");
  });

  it("holds nothing calculated without a raw weight, and leaves none behind when removed", () => {
    expect(weighed(draft, "").values).toEqual({});
    const removed = detachRawFood(draft);
    expect(removed).not.toHaveProperty("rawFood");
    expect(removed.values).toEqual({});
    expect(removed.name).toBe("");
    expect(removed.servingGrams).toBe("500");
    expect(detachRawFood({ ...draft, name: "Sunday chicken" }).name).toBe("Sunday chicken");
  });

  it("keeps what was typed before the pick, and replaces the rest when the food is changed", () => {
    const first = weighed(attachRawFood({ ...BLANK, name: "Mine", values: { sodium: "300" } }, CHICKEN), "200");
    expect(first).toMatchObject({ name: "Mine" });
    expect(first.values.sodium).toBe("300");
    const next = attachRawFood(first, food("Cod, raw", { energy: 82, protein: 18, sodium: 54 }));
    expect(next.values).toEqual({ sodium: "300", energy: "164", protein: "36" });
    expect(next.name).toBe("Mine");
    expect(attachRawFood(attachRawFood(BLANK, CHICKEN), food("Cod, raw", { energy: 82 })).name).toBe("Cod");
  });

  it("carries a serving in another unit over as the same weight", () => {
    expect(attachRawFood({ ...BLANK, servingGrams: "2", servingUnitId: "lb" }, CHICKEN)).toMatchObject({ servingGrams: "32", servingUnitId: "oz" });
    expect(attachRawFood({ ...BLANK, servingGrams: "1", servingUnitId: "cup" }, CHICKEN)).toMatchObject({ servingGrams: "236.59", servingUnitId: "g" });
  });

  it("does not convert twice in an EU label draft, and net carbs stay right", () => {
    const oats = food("Oats, raw", { energy: 380, protein: 13, carbohydrates: 68, fiber: 10, totalFat: 7, sodium: 2 });
    const eu = weighed(attachRawFood({ ...BLANK, labelRegion: "EU" }, oats), "50", "150");
    const shown = labelValues(eu, labelEntry(eu, "US"));
    expect(shown).toMatchObject({ energy: "794.96", carbohydrates: "29", fiber: "5", sodium: "0.0025" });
    const saved = customFoodFromDraft(eu);
    expect(saved.perServing).toMatchObject({ energy: 190, carbohydrates: 34, fiber: 5, netCarbs: 29, sodium: 1 });
    expect(customToFood(saved).per100g.netCarbs).toBeCloseTo(29 / 1.5, 2);
  });

  it("is still held to the plausibility check", () => {
    const nuts = food("Almonds, raw", { energy: 600, protein: 21, carbohydrates: 22, totalFat: 50 });
    expect(draftErrors(weighed(attachRawFood(BLANK, nuts), "100", "50"))).toHaveProperty("cookedWeight");
  });
});

describe("picker and names", () => {
  const list = [
    food("Chicken breast, roasted", { energy: 165 }),
    food("Chicken breast, raw", { energy: 120 }),
    food("Carrots", { energy: 41 }, { qualifier: "raw" }),
    food("Vitamin chicken", { energy: 1 }, { supplement: true }),
  ];

  it("puts raw foods first without hiding the others", () => {
    expect(rawPickerResults([], list, "chicken breast").map((f) => f.name)).toEqual(["Chicken breast, raw", "Chicken breast, roasted"]);
  });

  it("lists own foods and the raw catalogue while the search is blank", () => {
    const own = [food("My dough", { energy: 250 }, { custom: true, source: "label" })];
    expect(rawPickerResults(own, list, "").map((f) => f.name)).toEqual(["My dough", "Chicken breast, raw", "Carrots"]);
  });

  it("drops the word raw from the name and rounds only for show", () => {
    expect(rawFoodName("Chicken, breast, meat only, raw")).toBe("Chicken, breast, meat only");
    expect(rawFoodName("Rice (uncooked)")).toBe("Rice");
    expect(rawFoodName("Strawberries")).toBe("Strawberries");
    expect(shownRawAmount("112.50000000000001")).toBe("112.5");
    expect(shownRawAmount("0.0316666666")).toBe("0.032");
  });
});
