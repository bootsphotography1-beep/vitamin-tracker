/* The Orbit starting amount (Fin, 2026-12-22): one rule for the search rows and the food detail, so a row's
 * calories are the calories the detail opens with. Expectations below are written from the product rules,
 * not from what the code happens to return:
 *
 *  A. First time a food is logged: one package serving (the label's, USDA's, or the one typed for a custom
 *     food), kept under its stored label (Fin, 2026-12-23).
 *  B. No package serving in the record: 100 g, solid or liquid. The "100 g" every record carries is not a
 *     package serving; a real serving that happens to weigh 100 g is.
 *  C. A food logged before opens at the last logged amount AND unit: 5.5 oz stays 5.5 oz, 2 cups stays
 *     2 cups, a unit the food no longer lists stays with the grams that row had. The latest row by
 *     addedAt wins whatever the array order. A row with no amount/unit (old data) opens in grams. Rows
 *     of other foods and rows with 0 grams are ignored. Plain grams that weigh exactly one package serving
 *     open as that serving: same nutrition, "1 serving" instead of "40 g".
 *  D. The person's own custom food, never logged, opens at 1 x the serving they typed; once logged, rule C wins.
 *  E. isLiquidFood true/false lists.
 */
import { describe, expect, it } from "vitest";
import { FIRST_AMOUNT, isLiquidFood, startingAmountFor } from "../src/lib/startingAmount";
import { mapFdcSearchItem, mapMobileProduct, mapOpenFoodFactsItem } from "../src/lib/onlineFoodSearch";
import { canonicalizeProductBarcode } from "../backend/food-data/gtin";
import { FOODS, FOOD_MAP } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";

function food(partial: Partial<Food> & Pick<Food, "id" | "name">): Food {
  return { source: "usda", per100g: { energy: 100 }, servings: [], ...partial } as Food;
}

const WHOLE_MILK = food({
  id: "usda-whole-milk",
  name: "Milk, whole, 3.25% milkfat",
  servings: [{ label: "1 cup", grams: 244 }],
});

const OATMEAL = food({
  id: "usda-oatmeal",
  name: "Oatmeal, cooked with water",
  servings: [{ label: "1 cup", grams: 240 }],
});

const CHICKEN = food({
  id: "usda-chicken",
  name: "Chicken, breast, raw",
  servings: [{ label: "1 breast (120 g)", grams: 120 }],
});

const OFF_TORTILLAS = { code: "0099482406165", product_name: "Corn tortillas", nutriments: { "energy-kcal_100g": 211, proteins_100g: 5, fat_100g: 3, carbohydrates_100g: 44 } };
const fdc = (extra: object) => mapFdcSearchItem({
  fdcId: 9100, description: "CORN TORTILLAS", dataType: "Branded",
  foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 211 }], ...extra,
})!;

describe("rule A: the first log opens at one package serving", () => {
  it.each([
    ["solid", CHICKEN, "1 breast (120 g)", 120],
    ["liquid", WHOLE_MILK, "1 cup", 244],
  ] as const)("a %s with a serving", (_kind, item, unit, grams) => {
    expect(startingAmountFor(item, [])).toEqual({ amount: 1, unit, grams, from: "package" });
  });

  it("Open Food Facts with serving_size, serving_quantity, or both", () => {
    const both = mapOpenFoodFactsItem({ ...OFF_TORTILLAS, serving_size: "2 tortillas (40 g)", serving_quantity: 40, serving_quantity_unit: "g" })!;
    expect(startingAmountFor(both, [])).toEqual({ amount: 1, unit: "2 tortillas (40 g)", grams: 40, from: "package" });
    const sizeOnly = mapOpenFoodFactsItem({ ...OFF_TORTILLAS, serving_size: "40 g" })!;
    expect(startingAmountFor(sizeOnly, [])).toEqual({ amount: 1, unit: "40 g", grams: 40, from: "package" });
    const quantityOnly = mapOpenFoodFactsItem({ ...OFF_TORTILLAS, serving_quantity: 40, serving_quantity_unit: "g" })!;
    expect(startingAmountFor(quantityOnly, [])).toEqual({ amount: 1, unit: "1 serving (40 g)", grams: 40, from: "package" });
  });

  it("USDA household serving, and a USDA portion when there is no household serving", () => {
    expect(startingAmountFor(fdc({ servingSize: 40, servingSizeUnit: "g", householdServingFullText: "2 tortillas" }), []))
      .toEqual({ amount: 1, unit: "2 tortillas (40 g)", grams: 40, from: "package" });
    expect(startingAmountFor(fdc({ foodMeasures: [{ disseminationText: "1 medium", gramWeight: 24 }] }), []))
      .toEqual({ amount: 1, unit: "1 medium (24 g)", grams: 24, from: "package" });
  });

  it("a barcode scan keeps its serving, even one that weighs exactly 100 g", () => {
    const code = "0099482406165";
    const scan = canonicalizeProductBarcode(code);
    if (!scan.ok) throw new Error("bad fixture");
    const scanned = (servingSize: number, servingText?: string) => mapMobileProduct({
      dataset: "openfoodfacts", sourceLicense: "ODbL-1.0", gtinUpc: code, name: "Yogurt", per100g: { energy: 60, protein: 5 },
      labelRegion: "US", servingSize, servingSizeUnit: "g", servingText,
    } as never, scan)!;
    expect(startingAmountFor(scanned(40, "2 tortillas (40 g)"), [])).toMatchObject({ amount: 1, unit: "2 tortillas (40 g)", grams: 40 });
    expect(startingAmountFor(scanned(100, "1 pot (100 g)"), [])).toEqual({ amount: 1, unit: "1 pot (100 g)", grams: 100, from: "package" });
    expect(scanned(100, "100 g").servings).toEqual([{ label: "100 g", grams: 100 }]);
  });
});

describe("rule B: no package serving opens at 100 g", () => {
  const DEFAULT = { amount: FIRST_AMOUNT, unit: "g", grams: 100, from: "default" };
  it("Open Food Facts and USDA records without a serving", () => {
    // The real "Heb yellow corn tortillas" record (0041220892051) has no serving fields at all.
    expect(startingAmountFor(mapOpenFoodFactsItem({ ...OFF_TORTILLAS, code: "0041220892051" })!, [])).toEqual(DEFAULT);
    expect(startingAmountFor(fdc({}), [])).toEqual(DEFAULT);
  });

  it("a food with no servings, only \"100 g\", or a drink without one", () => {
    expect(startingAmountFor(food({ id: "bare", name: "Chicken" }), [])).toEqual(DEFAULT);
    expect(startingAmountFor(food({ id: "usda-water", name: "Water, tap", servings: [{ label: "100 g", grams: 100 }] }), [])).toEqual(DEFAULT);
    expect(startingAmountFor(food({ id: "ml", name: "Water", servings: [{ label: "100 ml (100 g)", grams: 100 }] }), [])).toEqual(DEFAULT);
  });
});

describe("rule C: a food logged before opens at the last logged amount and unit", () => {
  it("5.5 oz stays 5.5 oz", () => {
    const start = startingAmountFor(CHICKEN, [
      { foodId: CHICKEN.id, grams: 155.92, amount: 5.5, unit: "oz", addedAt: 10 },
    ]);
    expect(start.amount).toBe(5.5);
    expect(start.unit).toBe("oz");
    expect(start.from).toBe("logged");
    expect(start.grams).toBeCloseTo(155.92, 1);
  });

  it("2 cups stays 2 cups", () => {
    const start = startingAmountFor(OATMEAL, [
      { foodId: OATMEAL.id, grams: 480, amount: 2, unit: "cup", addedAt: 10 },
    ]);
    expect(start.amount).toBe(2);
    expect(start.unit).toBe("cup");
    expect(start.from).toBe("logged");
    expect(start.grams).toBeCloseTo(480, 5);
  });

  it("a unit the food no longer lists stays, with the grams that row had", () => {
    // "serving" from a chat log: the food lists no such unit.
    const chat = startingAmountFor(CHICKEN, [
      { foodId: CHICKEN.id, grams: 40, amount: 1, unit: "serving", addedAt: 10 },
    ]);
    expect(chat).toEqual({ amount: 1, unit: "serving", grams: 40, from: "logged" });
    // A renamed package size.
    const renamed = startingAmountFor(CHICKEN, [
      { foodId: CHICKEN.id, grams: 300, amount: 2, unit: "container (5.3 oz)", addedAt: 10 },
    ]);
    expect(renamed).toEqual({ amount: 2, unit: "container (5.3 oz)", grams: 300, from: "logged" });
  });

  it("the latest row by addedAt wins, whatever the array order", () => {
    const older = { foodId: OATMEAL.id, grams: 155.92, amount: 5.5, unit: "oz", addedAt: 100 };
    const newer = { foodId: OATMEAL.id, grams: 480, amount: 2, unit: "cup", addedAt: 200 };
    for (const diary of [[older, newer], [newer, older]]) {
      const start = startingAmountFor(OATMEAL, diary);
      expect(start.amount).toBe(2);
      expect(start.unit).toBe("cup");
      expect(start.from).toBe("logged");
    }
  });

  it("plain grams that weigh one package serving open as that serving; any other weight stays in grams", () => {
    const serving = { amount: 1, unit: "1 breast (120 g)", grams: 120, from: "package" };
    expect(startingAmountFor(CHICKEN, [{ foodId: CHICKEN.id, grams: 120, amount: 120, unit: "g", addedAt: 1 }])).toEqual(serving);
    expect(startingAmountFor(CHICKEN, [{ foodId: CHICKEN.id, grams: 120, addedAt: 1 }])).toEqual(serving);
    expect(startingAmountFor(CHICKEN, [{ foodId: CHICKEN.id, grams: 121, amount: 121, unit: "g", addedAt: 1 }]))
      .toEqual({ amount: 121, unit: "g", grams: 121, from: "logged" });
  });

  it("a row with no amount or unit (old data) opens in grams", () => {
    const start = startingAmountFor(CHICKEN, [{ foodId: CHICKEN.id, grams: 156, addedAt: 10 }]);
    expect(start).toEqual({ amount: 156, unit: "g", grams: 156, from: "logged" });
  });

  it("rows of other foods and rows with 0 grams are ignored", () => {
    const ignored = [
      { foodId: "usda-someone-elses-food", grams: 500, amount: 5, unit: "oz", addedAt: 999 },
      { foodId: CHICKEN.id, grams: 0, amount: 3, unit: "cup", addedAt: 500 },
    ];
    expect(startingAmountFor(CHICKEN, ignored)).toEqual({ amount: 1, unit: "1 breast (120 g)", grams: 120, from: "package" });
    // An older valid row still wins over the ignored newer rows.
    const valid = { foodId: CHICKEN.id, grams: 155.92, amount: 5.5, unit: "oz", addedAt: 100 };
    const start = startingAmountFor(CHICKEN, [...ignored, valid]);
    expect(start.amount).toBe(5.5);
    expect(start.unit).toBe("oz");
    expect(start.from).toBe("logged");
  });
});

describe("rule D: the person's own custom food opens at the serving they typed", () => {
  it("never logged: 1 x the serving typed in tablespoons", () => {
    const custom = food({
      id: "custom-granola",
      name: "My granola",
      source: "label",
      custom: true,
      customServingAmount: 2,
      customServingUnitId: "tbsp",
      servings: [{ label: "2 tbsp (30 g)", grams: 30 }],
    });
    expect(startingAmountFor(custom, [])).toEqual({ amount: 1, unit: "2 tbsp (30 g)", grams: 30, from: "package" });
  });

  it("never logged, a serving in its own words: 1 x its first serving", () => {
    const custom = food({
      id: "custom-smoothie",
      name: "My smoothie",
      source: "label",
      custom: true,
      servings: [{ label: "1 medium (118 g)", grams: 118 }],
    });
    expect(startingAmountFor(custom, [])).toEqual({ amount: 1, unit: "1 medium (118 g)", grams: 118, from: "package" });
  });

  it("once logged, the last logged amount wins over the custom serving", () => {
    const custom = food({
      id: "custom-granola-2",
      name: "My granola",
      source: "label",
      custom: true,
      customServingAmount: 2,
      customServingUnitId: "tbsp",
      servings: [{ label: "2 tbsp (30 g)", grams: 30 }],
    });
    const start = startingAmountFor(custom, [
      { foodId: custom.id, grams: 155.92, amount: 5.5, unit: "oz", addedAt: 10 },
    ]);
    expect(start.amount).toBe(5.5);
    expect(start.unit).toBe("oz");
    expect(start.from).toBe("logged");
  });
});

describe("rule E: isLiquidFood", () => {
  it("is true for poured drinks", () => {
    const names = [
      "Milk, whole, 3.25% milkfat",
      "Beverages, almond milk, unsweetened",
      "Orange juice, raw",
      "Orange juice, frozen concentrate, unsweetened, diluted with 3 volume water",
      "Coffee, brewed",
      "Coffee, instant, prepared with water",
      "Beer",
      "Alcoholic beverage, wine, dessert, dry",
      "Oil, olive, salad or cooking",
      "Juice, tart cherry",
      "Soda, cola",
      "Water, tap",
    ];
    for (const name of names) {
      expect(isLiquidFood(food({ id: `liquid-${name}`, name })), name).toBe(true);
    }
  });

  it("is false for foods that are weighed, not poured", () => {
    const cases: Array<[string, Partial<Food>]> = [
      ["Rolled oats, dry", { servings: [{ label: "1/2 cup (40 g)", grams: 40 }] }],
      ["Chicken, breast, raw", { servings: [{ label: "1 breast (120 g)", grams: 120 }] }],
      ["Coffee, ground", {}],
      ["Coffee beans", {}],
      ["Milk, dry, nonfat, instant", {}],
      ["Protein powder mix", {}],
      ["Orange juice, frozen concentrate, unsweetened", {}],
      ["Ice cream, vanilla", { servings: [{ label: "1/2 cup (4 fl oz)", grams: 66 }] }],
      ["Yogurt, plain, whole milk", { servings: [{ label: "1 cup (245 g)", grams: 245 }] }],
      ["Cheese, cheddar", { servings: [{ label: "1 slice (28 g)", grams: 28 }] }],
      ["Bread, whole wheat", { servings: [{ label: "1 slice (43 g)", grams: 43 }] }],
      ["Tuna, canned in oil", { servings: [{ label: "1 can (154 g)", grams: 154 }] }],
      ["Peaches, canned in juice", { servings: [{ label: "1 cup (248 g)", grams: 248 }] }],
      ["Watermelon, raw", { servings: [{ label: "1 cup (152 g)", grams: 152 }] }],
      ["Milk chocolate", { servings: [{ label: "1 bar (44 g)", grams: 44 }] }],
    ];
    for (const [name, extra] of cases) {
      expect(isLiquidFood(food({ id: `solid-${name}`, name, ...extra })), name).toBe(false);
    }
  });

  it("is false for a supplement, even one named like a drink", () => {
    expect(isLiquidFood(food({ id: "supplement-juice", name: "Orange juice, raw", supplement: true }))).toBe(false);
  });
});

describe("catalogue sanity (bundled foods, kept under 3 s)", () => {
  it("every bundled food opens at one of its own servings, or at 100 g", () => {
    const started = performance.now();
    for (const f of FOODS) {
      const start = startingAmountFor(f, []);
      if (start.from === "default") expect(start).toEqual({ amount: 100, unit: "g", grams: 100, from: "default" });
      else expect(f.servings, f.name).toContainEqual({ label: start.unit, grams: start.grams });
      expect(start.grams).toBeGreaterThan(0);
    }
    expect(startingAmountFor(FOOD_MAP["usda-170872"]!, [])).toEqual({ amount: 1, unit: "Cup (245 g)", grams: 245, from: "package" });
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
