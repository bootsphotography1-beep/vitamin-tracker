import { describe, expect, it } from "vitest";
import { parseLabelOcrToCustomDraft } from "../src/lib/labelOcr";
import { customToFood } from "../src/lib/foods";
import { CUSTOM_FOOD_UNITS } from "../src/lib/portionUnits";
import { mapFdcSearchItem, mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";
import { energyProblem, MAX_KCAL_PER_100G_ONLINE } from "../src/lib/nutritionPlausibility";

/* Mike bug (OO-13): a Kirkland organic coconut water showed about 165,000 calories for one serving, with 1 g as
 * the serving. Cause: the label-photo draft kept the printed AMOUNT ("1" for "1 cup (240 mL)") but reset the
 * UNIT to grams, so the food got a 1 g serving and its label calories were scaled 240x. */

/** What the Create a food form saves from a draft: amount x the unit's grams. */
function savedServingGrams(draft: ReturnType<typeof parseLabelOcrToCustomDraft>): number {
  const unit = CUSTOM_FOOD_UNITS.find((u) => u.id === (draft.servingUnitId ?? "g"))!;
  return Math.round(Number(draft.servingGrams) * unit.gramsPerUnit * 100) / 100;
}
const perServing = { energy: 45, protein: 0, carbohydrates: 11 };

describe("label photo: the serving amount and unit stay together", () => {
  it.each([
    ["1 cup (240 mL)", { servingAmount: 1, servingUnit: "cup", servingGrams: 240 }, 240],
    ["8 oz (240 mL)", { servingAmount: 8, servingUnit: "oz", servingGrams: 240 }, 240],
    ["2 tbsp (30 g)", { servingAmount: 2, servingUnit: "tbsp", servingGrams: 30 }, 30],
    ["1 serving (240 mL)", { servingAmount: 1, servingUnit: "serving", servingGrams: 240 }, 240],
    ["1 bottle (330 mL)", { servingAmount: 1, servingUnit: "piece", servingGrams: 330 }, 330],
    ["240 ml", { servingAmount: 240, servingUnit: "ml", servingGrams: 240 }, 240],
    ["55 g", { servingAmount: 55, servingUnit: "g", servingGrams: 55 }, 55],
  ])("%s becomes a %d g serving", (_label, payload, grams) => {
    const draft = parseLabelOcrToCustomDraft({ name: "Coconut water", ...payload, perServing } as never);
    expect(savedServingGrams(draft)).toBe(grams);
  });

  it("never turns a 1 cup (240 mL) label into a 1 g serving (the reported bug)", () => {
    const draft = parseLabelOcrToCustomDraft({ servingAmount: 1, servingUnit: "cup", servingGrams: 240, perServing: { energy: 165 } } as never);
    expect(draft.servingGrams).not.toBe("1");
    const food = customToFood({ id: "c", name: "Coconut water", servingGrams: savedServingGrams(draft), servingLabel: "1 serving", perServing: { energy: 165 } } as never);
    expect(food.per100g.energy).toBeCloseTo(68.75, 1);
    expect(energyProblem(food.per100g)).toBeNull();
  });

  it("keeps an amount-only gram or ml label, and warns when no weight is printed", () => {
    expect(parseLabelOcrToCustomDraft({ servingAmount: 30, servingUnit: "g", perServing } as never)).toMatchObject({ servingGrams: "30", servingUnitId: "g" });
    expect(parseLabelOcrToCustomDraft({ servingAmount: 250, servingUnit: "ml", perServing } as never)).toMatchObject({ servingGrams: "250", servingUnitId: "ml" });
    const none = parseLabelOcrToCustomDraft({ servingAmount: 1, servingUnit: "cup", perServing } as never);
    expect(none.servingGrams).toBe("");
    expect(none.ocrWarnings?.join(" ")).toMatch(/Serving weight/);
  });
});

describe("Kirkland Signature organic coconut water and ml-serving liquids", () => {
  const usda = {
    fdcId: 2266149, description: "ORGANIC COCONUT WATER", dataType: "Branded", brandName: "KIRKLAND SIGNATURE",
    brandOwner: "Costco Companies Inc.", gtinUpc: "096619274833", servingSize: 240, servingSizeUnit: "ml", householdServingFullText: "8 OZA",
    foodNutrients: [
      { nutrientNumber: "208", unitName: "kcal", value: 19 }, { nutrientNumber: "205", unitName: "g", value: 4.58 },
      { nutrientNumber: "203", unitName: "g", value: 0 }, { nutrientNumber: "204", unitName: "g", value: 0 },
    ],
  };

  it("USDA record: 240 ml serving is 240 g and one serving is about 46 kcal", () => {
    const food = mapFdcSearchItem(usda as never)!;
    expect(food.servings[0].grams).toBe(240);
    expect(Math.round(food.per100g.energy! * food.servings[0].grams / 100)).toBe(46);
  });

  it("USDA record in the compact (bulk import) shape gives the same food", () => {
    const compact = { ...usda, foodNutrients: undefined, n: { "208": 19, "205": 4.58, "203": 0, "204": 0 } };
    expect(mapFdcSearchItem(compact as never)).toEqual(mapFdcSearchItem(usda as never));
  });

  it("Open Food Facts record (8 fl oz serving) is about 45 kcal per serving", () => {
    const food = mapOpenFoodFactsItem({
      code: "0096619274833", product_name: "Organic Coconut Water", brands: "Kirkland Signature",
      serving_size: "1 portion (8 fl oz)", serving_quantity: 236.588,
      nutriments: { "energy-kcal_100g": 19.02, proteins_100g: 0, carbohydrates_100g: 4.65, fat_100g: 0 },
    } as never)!;
    expect(food.servings[0].grams).toBeCloseTo(236.588, 2);
    expect(Math.round(food.per100g.energy! * food.servings[0].grams / 100)).toBe(45);
  });

  it.each([
    ["whole milk", 61, 240, 146], ["orange juice", 45, 240, 108], ["cola", 42, 355, 149], ["oat drink", 47, 250, 118],
  ])("%s with an ml serving keeps that serving's weight (never 1 g)", (name, kcal, ml, perServingKcal) => {
    const food = mapFdcSearchItem({
      fdcId: 1, description: name, dataType: "Branded", servingSize: ml, servingSizeUnit: "ml", gtinUpc: "000000000017",
      foodNutrients: [{ nutrientNumber: "208", unitName: "kcal", value: kcal }],
    } as never)!;
    expect(food.servings[0].grams).toBe(ml);
    expect(Math.round(food.per100g.energy! * food.servings[0].grams / 100)).toBe(perServingKcal);
  });
});

describe("implausible energy is blocked, not shown", () => {
  it("flags more than 900 kcal per 100 g and energy that disagrees with its macros", () => {
    expect(energyProblem({ energy: 16500 })).toBe("over-900-per-100g");
    expect(energyProblem({ energy: 884, totalFat: 100, protein: 0, carbohydrates: 0 })).toBeNull(); // pure oil
    expect(energyProblem({ energy: 600, protein: 1, carbohydrates: 2, totalFat: 1 })).toBe("does-not-match-macros");
    expect(energyProblem({ energy: 0, protein: 0, carbohydrates: 0, totalFat: 0 })).toBeNull();
    expect(energyProblem({ protein: 5 })).toBeNull(); // unknown energy is not a problem
    expect(energyProblem({ energy: 300, protein: 5 })).toBeNull(); // a missing macro is unknown, not zero
  });

  it("a 1 g serving with 165 kcal is caught", () => {
    const food = customToFood({ id: "c", name: "x", servingGrams: 1, servingLabel: "1 serving", perServing: { energy: 165 } } as never);
    expect(energyProblem(food.per100g)).toBe("over-900-per-100g");
  });

  it("online records over 1,000 kcal per 100 g (kJ read as kcal) are dropped; real oils and shortening stay", () => {
    const base = { dataType: "Branded", gtinUpc: "000000000017", servingSize: 100, servingSizeUnit: "g" };
    const item = (fdcId: number, kcal: number) => ({ ...base, fdcId, description: "X", foodNutrients: [{ nutrientNumber: "208", unitName: "kcal", value: kcal }] });
    expect(mapFdcSearchItem(item(1, 2130) as never)).toBeNull();
    expect(mapFdcSearchItem(item(2, 10000) as never)).toBeNull();
    expect(mapFdcSearchItem(item(3, 929) as never)?.per100g.energy).toBe(929); // real shortening, label rounding
    expect(MAX_KCAL_PER_100G_ONLINE).toBe(1000);
    expect(mapOpenFoodFactsItem({ code: "0000000000017", product_name: "Odd", nutriments: { "energy-kcal_100g": 16500, proteins_100g: 1 } } as never)).toBeNull();
    expect(mapOpenFoodFactsItem({ code: "0000000000017", product_name: "Fine", nutriments: { "energy-kcal_100g": 120, proteins_100g: 1 } } as never)?.per100g.energy).toBe(120);
  });
});
