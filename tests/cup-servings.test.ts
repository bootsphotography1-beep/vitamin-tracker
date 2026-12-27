import { describe, expect, it } from "vitest";
import { servingText } from "../src/components/orbit/foodLabels";
import { customFoodFromDraft, draftErrors } from "../src/lib/customFoodDraft";
import { customToFood } from "../src/lib/foods";
import { mapOpenFoodFactsItem, mapFdcSearchItem } from "../src/lib/onlineFoodSearch";
import { resolveServingUnit } from "../src/lib/portionUnits";
import { parseMeasureFromText, resolveOnlineServing, sanitizeServingsForFood } from "../src/lib/servingParsing";
import { startingAmountFor, servingsWithLoggedUnit } from "../src/lib/startingAmount";
import { nudgeAmount } from "../src/lib/portionStep";
import { cupAmount, servingQuantity } from "../src/lib/servingQuantity";

const cup = (s: { label: string; grams: number }) => resolveServingUnit("__unit:cup__", [s])!.grams;
const off = { code: "0850054726827", product_name: "Organic Mediterranean Grilled Mix",
  brands: "Smart Harvest", serving_size: "2 | (85 g)", serving_quantity: 85, nutriments: { "energy-kcal_100g": 65 } };

describe("cup servings", () => {
  it("uses the verified Smart Harvest label in search, mobile barcode results and cached servings", () => {
    const cached = sanitizeServingsForFood([{ label: off.serving_size, grams: 85 }], off.product_name, "0" + off.code);
    for (const s of [cached[0], mapOpenFoodFactsItem(off)!.servings[0],
      mapOpenFoodFactsItem({ ...off, countries_tags: ["en:united-states"] })!.servings[0]]) {
      expect(servingText(s)).toEqual({ name: "2/3 cup", weight: "85 g" });
      expect(cup(s)).toBe(127.5);
    }
  });

  it("reopens an old logged pipe label without adding a duplicate picker row", () => {
    const food = mapOpenFoodFactsItem(off)!;
    const row = { foodId: food.id, amount: 2, unit: off.serving_size, grams: 170, addedAt: 1 };
    expect(startingAmountFor(food, [row])).toMatchObject({ amount: 2, unit: "2/3 cup (85 g)", grams: 170 });
    expect(servingsWithLoggedUnit(food.servings, row)).toEqual(food.servings);
  });

  it("does not guess another product's missing denominator", () => {
    const s = mapOpenFoodFactsItem({ ...off, code: "12345" })!.servings[0];
    expect(servingText(s)).toEqual({ name: "1 serving", weight: "85 g" });
  });

  it.each([
    ["1/4", 0.25], ["1/3", 1/3], ["1/2", 0.5], ["2/3", 2/3], ["3/4", 0.75],
    ["1 1/2", 1.5], ["1-1/2", 1.5], ["1½", 1.5], ["⅔", 2/3], ["2 | 3", 2/3],
    ["2⁄3", 2/3], ["0,5", 0.5], ["2", 2],
  ] as const)("parses %s cups and scales the picker by label weight", (raw, n) => {
    expect(servingQuantity(raw)).toBeCloseTo(n);
    expect(parseMeasureFromText(raw + " cups")?.grams).toBeCloseTo(n * 236.588, 2);
    const s = resolveOnlineServing({ servingText: raw + " CUP (85 g)" })!;
    expect(s.grams).toBe(85);
    expect(cup(s)).toBeCloseTo(85 / n, 3);
    expect(servingText(s).name.endsWith(n > 1 ? " cups" : " cup")).toBe(true);
  });

  it("respects explicit mass and a unitless OFF gram field over water weight", () => {
    for (const servingText of ["2/3 cup 85 g", "85 g (2/3 cup)", "2/3 cup (85g)"]) {
      expect(resolveOnlineServing({ servingText, quantity: 2/3, unit: "cup" })?.grams).toBe(85);
    }
    expect(resolveOnlineServing({ servingText: "2/3 cup", quantity: 85 })?.grams).toBe(85);
    expect(resolveOnlineServing({ quantity: "1/2", unit: "cups" })).toEqual({ label: "1/2 cup", grams: 118.294 });
    expect(parseMeasureFromText("1/0 cup")).toBeNull();
  });

  it("reopens exact thirds and steps from a fraction, without snapping a typed decimal", () => {
    expect(cupAmount(2/3)).toBe("2/3");
    expect(cupAmount(0.67)).toBe("0.67");
    expect(nudgeAmount("2/3", "__unit:cup__", 1, 20)).toBe("0.75");
    expect(nudgeAmount("2/3", "__unit:cup__", -1, 20)).toBe("0.5");
    const reversed = { label: "85 g (2/3 cup)", grams: 85 };
    expect(cup(reversed)).toBe(127.5);
    expect(servingText(reversed)).toEqual({ name: "2/3 cup", weight: "85 g" });
  });

  it("keeps USDA household measures paired with USDA grams", () => {
    const s = mapFdcSearchItem({ fdcId: 123, dataType: "Branded", description: "Granola", servingSize: 40,
      servingSizeUnit: "g", householdServingFullText: "1/2 CUP", foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 300 }] })!.servings[0];
    expect(servingText(s)).toEqual({ name: "1/2 cup", weight: "40 g" });
    expect(cup(s)).toBe(80);
  });

  it("saves and reopens a fractional custom cup", () => {
    const draft = { name: "Smoothie", servingUnitId: "cup", servingGrams: "1 1/2", values: { energy: "120" } };
    expect(draftErrors(draft)).toEqual({});
    const saved = customFoodFromDraft(draft);
    expect(saved).toMatchObject({ servingAmount: 1.5, servingLabel: "1 1/2 cups", servingGrams: 354.88 });
    expect(cup(customToFood(saved).servings[0])).toBeCloseTo(236.588, 2);
    expect(draftErrors({ ...draft, servingGrams: "1/0" }).serving).toBeTruthy();
  });
});
