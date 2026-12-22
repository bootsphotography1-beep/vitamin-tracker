/* The Orbit starting amount (Fin, 2026-12-22): one rule for the search rows and the food detail, so a row's
 * calories are the calories the detail opens with. Expectations below are written from the product rules,
 * not from what the code happens to return:
 *
 *  A. First time a food is logged: a solid opens at 100 g, a liquid at 100 mL (stored unit "ml", shown
 *     as "mL" by formatLoggedAmount).
 *  B. 100 mL weighs what the food's own cup/fl oz/tbsp serving says; with no volume serving it is
 *     exactly 1 g/mL (100 g).
 *  C. A food logged before opens at the last logged amount AND unit: 5.5 oz stays 5.5 oz, 2 cups stays
 *     2 cups, a unit the food no longer lists stays with the grams that row had. The latest row by
 *     addedAt wins whatever the array order. A row with no amount/unit (old data) opens in grams. Rows
 *     of other foods and rows with 0 grams are ignored.
 *  D. The person's own custom food, never logged, opens at the serving they typed (customServingAmount +
 *     customServingUnitId, or 1 x its first serving); once logged, rule C wins.
 *  E. isLiquidFood true/false lists.
 */
import { describe, expect, it } from "vitest";
import { FIRST_AMOUNT, isLiquidFood, startingAmountFor } from "../src/lib/startingAmount";
import { formatLoggedAmount, unitSymbol } from "../src/lib/loggedAmount";
import { FOODS, FOOD_MAP } from "../src/data/foods";
import type { Food } from "../src/data/foodTypes";

const NBSP = " ";
const plain = (text: string | null | undefined) => (text ?? "").split(NBSP).join(" ");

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

describe("rule A: the first log opens at 100 g (solid) or 100 mL (liquid)", () => {
  it("a solid opens at exactly 100 g", () => {
    const start = startingAmountFor(CHICKEN, []);
    expect(start).toEqual({ amount: FIRST_AMOUNT, unit: "g", grams: 100, from: "default" });
  });

  it("a liquid opens at 100 mL, stored as \"ml\" and shown as \"mL\"", () => {
    const start = startingAmountFor(WHOLE_MILK, []);
    expect(start.amount).toBe(FIRST_AMOUNT);
    expect(start.unit).toBe("ml");
    expect(start.from).toBe("default");
    expect(unitSymbol(start.unit)).toBe("mL");
    expect(plain(formatLoggedAmount({ amount: start.amount, unit: start.unit }))).toBe("100 mL");
  });
});

describe("rule B: what 100 mL weighs", () => {
  it("weighs what the food's own cup says (whole milk, 1 cup = 244 g -> about 103.1 g)", () => {
    const start = startingAmountFor(WHOLE_MILK, []);
    expect(start.unit).toBe("ml");
    // 1 US cup = 236.588 mL, so 100 mL = 100 x 244 / 236.588 g.
    expect(start.grams).toBeCloseTo((100 * 244) / 236.588, 1);
  });

  it("weighs what the food's own fl oz serving says", () => {
    const coffee = food({
      id: "usda-coffee-floz",
      name: "Coffee, brewed",
      servings: [{ label: "8 fl oz (240 g)", grams: 240 }],
    });
    const start = startingAmountFor(coffee, []);
    expect(start.unit).toBe("ml");
    expect(start.grams).toBeCloseTo((100 * 240) / (8 * 29.5735), 1);
  });

  it("weighs what the food's own tbsp serving says", () => {
    const oil = food({
      id: "usda-olive-oil",
      name: "Oil, olive, salad or cooking",
      servings: [{ label: "1 tbsp (13.5 g)", grams: 13.5 }],
    });
    const start = startingAmountFor(oil, []);
    expect(start.unit).toBe("ml");
    expect(start.grams).toBeCloseTo((100 * 13.5) / 14.7868, 1);
  });

  it("is exactly 1 g/mL (100 g) when the food has no volume serving", () => {
    const water = food({
      id: "usda-water",
      name: "Water, tap",
      servings: [{ label: "100 g", grams: 100 }],
    });
    expect(startingAmountFor(water, [])).toEqual({ amount: 100, unit: "ml", grams: 100, from: "default" });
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

  it("a row with no amount or unit (old data) opens in grams", () => {
    const start = startingAmountFor(CHICKEN, [{ foodId: CHICKEN.id, grams: 156, addedAt: 10 }]);
    expect(start).toEqual({ amount: 156, unit: "g", grams: 156, from: "logged" });
  });

  it("rows of other foods and rows with 0 grams are ignored", () => {
    const ignored = [
      { foodId: "usda-someone-elses-food", grams: 500, amount: 5, unit: "oz", addedAt: 999 },
      { foodId: CHICKEN.id, grams: 0, amount: 3, unit: "cup", addedAt: 500 },
    ];
    expect(startingAmountFor(CHICKEN, ignored)).toEqual({ amount: 100, unit: "g", grams: 100, from: "default" });
    // An older valid row still wins over the ignored newer rows.
    const valid = { foodId: CHICKEN.id, grams: 155.92, amount: 5.5, unit: "oz", addedAt: 100 };
    const start = startingAmountFor(CHICKEN, [...ignored, valid]);
    expect(start.amount).toBe(5.5);
    expect(start.unit).toBe("oz");
    expect(start.from).toBe("logged");
  });
});

describe("rule D: the person's own custom food opens at the serving they typed", () => {
  it("never logged: the typed serving amount and unit", () => {
    const custom = food({
      id: "custom-granola",
      name: "My granola",
      source: "label",
      custom: true,
      customServingAmount: 2,
      customServingUnitId: "tbsp",
      servings: [{ label: "2 tbsp (30 g)", grams: 30 }],
    });
    expect(startingAmountFor(custom, [])).toEqual({ amount: 2, unit: "tbsp", grams: 30, from: "custom" });
  });

  it("never logged and no typed unit: 1 x its first serving", () => {
    const custom = food({
      id: "custom-smoothie",
      name: "My smoothie",
      source: "label",
      custom: true,
      servings: [{ label: "1 medium (118 g)", grams: 118 }],
    });
    expect(startingAmountFor(custom, [])).toEqual({ amount: 1, unit: "1 medium (118 g)", grams: 118, from: "custom" });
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
  it("every bundled food opens at a finite positive 100 g / 100 mL, and the catalog milk weighs its own cup", () => {
    const started = performance.now();
    for (const f of FOODS) {
      const start = startingAmountFor(f, []);
      expect(start.from).toBe("default");
      expect(start.amount).toBe(100);
      expect(start.unit === "g" || start.unit === "ml").toBe(true);
      expect(Number.isFinite(start.grams)).toBe(true);
      expect(start.grams).toBeGreaterThan(0);
    }
    // Milk, low-fat 1% lists Cup (245 g): 100 mL must weigh its own cup, not water.
    const milk = FOOD_MAP["usda-170872"];
    expect(milk).toBeTruthy();
    expect(isLiquidFood(milk!)).toBe(true);
    const start = startingAmountFor(milk!, []);
    expect(start.unit).toBe("ml");
    expect(start.grams).toBeCloseTo((100 * 245) / 236.588, 1);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
