import { describe, expect, it } from "vitest";
import { CATALOG_FOODS } from "../src/data/catalog";
import type { Food, Serving } from "../src/data/foodTypes";
import { classifyNoteLine } from "../src/lib/mikeNotes";
import { A_FEW, readAmount } from "../src/lib/spokenAmount";
import { isLikelyFoodLogUtterance, parseAndResolveVoiceLog, parseFoodLogLocally } from "../src/lib/voiceFoodLog";

/** What people say or type, and the foods, amounts and units it means. */
const PHRASES: [say: string, ...items: [food: string, amount: number, unit?: string][]][] = [
  // Halves, spoken and written.
  ["1/2 pizza", ["pizza", 0.5]],
  ["½ pizza", ["pizza", 0.5]],
  ["0.5 pizza", ["pizza", 0.5]],
  [".5 pizza", ["pizza", 0.5]],
  ["0.5 of a pizza", ["pizza", 0.5]],
  ["1/2 of a pizza", ["pizza", 0.5]],
  ["1/2 a pizza", ["pizza", 0.5]],
  ["half pizza", ["pizza", 0.5]],
  ["half a pizza", ["pizza", 0.5]],
  ["a half pizza", ["pizza", 0.5]],
  ["a half of a pizza", ["pizza", 0.5]],
  ["one half of a pizza", ["pizza", 0.5]],
  ["half of a pizza", ["pizza", 0.5]],
  ["half of the pizza", ["pizza", 0.5]],
  ["half the pizza", ["pizza", 0.5]],
  ["Half an avocado", ["avocado", 0.5, "avocado"]],
  ["about half a pizza", ["pizza", 0.5]],
  ["I had half a pizza for dinner", ["pizza", 0.5]],
  ["half of two pizzas", ["pizzas", 1]],
  ["half a 14 oz steak", ["steak", 7, "oz"]],
  ["half a 12 inch pizza", ["pizza", 0.5]],
  ["half of 12 chicken nuggets", ["chicken nuggets", 6, "nuggets"]],
  // This number describes the food and does not count it.
  ["half a 12 grain bagel", ["12 grain bagel", 0.5]],
  ["half a 7 layer dip", ["7 layer dip", 0.5]],
  ["half a 100 calorie bag of popcorn", ["100 calorie bag of popcorn", 0.5]],
  // Quarters, thirds and the rest.
  ["quarter pizza", ["pizza", 0.25]],
  ["a quarter pizza", ["pizza", 0.25]],
  ["a quarter of a pizza", ["pizza", 0.25]],
  ["1/4 pizza", ["pizza", 0.25]],
  ["¼ pizza", ["pizza", 0.25]],
  ["three quarters of a pizza", ["pizza", 0.75]],
  ["three-quarters of a pizza", ["pizza", 0.75]],
  ["three fourths of a pizza", ["pizza", 0.75]],
  ["a third of an avocado", ["avocado", 1 / 3, "avocado"]],
  ["one third of a pizza", ["pizza", 1 / 3]],
  ["two thirds of a pizza", ["pizza", 2 / 3]],
  ["two-thirds cup of rice", ["rice", 2 / 3, "cup"]],
  ["two thirds of a cup of rice", ["rice", 2 / 3, "cup"]],
  ["⅔ cup rice", ["rice", 2 / 3, "cup"]],
  ["2/3 cup of rice", ["rice", 2 / 3, "cup"]],
  ["an eighth of a cake", ["cake", 0.125]],
  // Whole and a part.
  ["one and a half pizzas", ["pizzas", 1.5]],
  ["2 and a half pizzas", ["pizzas", 2.5]],
  ["1 1/2 pizzas", ["pizzas", 1.5]],
  ["1-1/2 pizzas", ["pizzas", 1.5]],
  ["1½ pizzas", ["pizzas", 1.5]],
  ["1.5 pizzas", ["pizzas", 1.5]],
  ["1,5 cups of rice", ["rice", 1.5, "cup"]],
  ["2 and 1/2 cups of rice", ["rice", 2.5, "cup"]],
  ["one and 1/2 cups of rice", ["rice", 1.5, "cup"]],
  ["one and ½ cups of rice", ["rice", 1.5, "cup"]],
  ["a cup and 1/2 of rice", ["rice", 1.5, "cup"]],
  ["a pizza and a half", ["pizza", 1.5]],
  ["two pizzas and a half", ["pizzas", 2.5]],
  ["a cup and a half of rice", ["rice", 1.5, "cup"]],
  ["two and a half cups of milk", ["milk", 2.5, "cup"]],
  ["one and a quarter cups of milk", ["milk", 1.25, "cup"]],
  ["one and three quarters cups of rice", ["rice", 1.75, "cup"]],
  ["one and two thirds cups of rice", ["rice", 5 / 3, "cup"]],
  // Loose counts. "A few" is taken as 3.
  ["a couple eggs", ["eggs", 2, "large egg"]],
  ["a couple of eggs", ["eggs", 2, "large egg"]],
  ["couple of eggs", ["eggs", 2, "large egg"]],
  ["a few eggs", ["eggs", 3, "large egg"]],
  ["a few slices of pizza", ["pizza", 3, "slice"]],
  ["a dozen eggs", ["eggs", 12, "large egg"]],
  ["half a dozen eggs", ["eggs", 6, "large egg"]],
  ["two dozen eggs", ["eggs", 24, "large egg"]],
  ["fifteen almonds", ["almonds", 15, "almonds"]],
  ["a hundred grams of rice", ["rice", 100, "g"]],
  ["1,200 g of rice", ["rice", 1200, "g"]],
  // A thing that holds or cuts the food.
  ["a slice of pizza", ["pizza", 1, "slice"]],
  ["half a slice of pizza", ["pizza", 0.5, "slice"]],
  ["2 large slices of pizza", ["pizza", 2, "slice"]],
  ["a slice and a half of pizza", ["pizza", 1.5, "slice"]],
  ["two pieces of cake", ["cake", 2, "piece"]],
  ["a bowl of oatmeal", ["oatmeal", 1, "bowl"]],
  ["half a bowl of rice", ["rice", 0.5, "bowl"]],
  ["two bowls of soup", ["soup", 2, "bowl"]],
  ["a glass of milk", ["milk", 1, "cup"]],
  ["half a glass of milk", ["milk", 0.5, "cup"]],
  ["half a can of tuna", ["tuna", 0.5, "can"]],
  // Weights and measures.
  ["4 oz chicken", ["chicken", 4, "oz"]],
  ["4oz of chicken", ["chicken", 4, "oz"]],
  ["half an ounce of cheese", ["cheese", 0.5, "oz"]],
  ["150 grams of chicken", ["chicken", 150, "g"]],
  ["150g chicken", ["chicken", 150, "g"]],
  ["half a pound of beef", ["beef", 0.5, "lb"]],
  ["1.5 lbs of beef", ["beef", 1.5, "lb"]],
  ["0.25 kg of rice", ["rice", 250, "g"]],
  ["two 8 oz steaks", ["steaks", 16, "oz"]],
  ["two 8-ounce steaks", ["steaks", 16, "oz"]],
  ["two eight ounce steaks", ["steaks", 16, "oz"]],
  ["two eight-ounce steaks", ["steaks", 16, "oz"]],
  ["half a 12-ounce steak", ["steak", 6, "oz"]],
  ["half a twelve ounce steak", ["steak", 6, "oz"]],
  ["twenty-five grams of oats", ["oats", 25, "g"]],
  ["a quarter pound burger", ["burger", 0.25, "lb"]],
  ["8 fl oz of milk", ["milk", 8, "fl oz"]],
  ["a quarter cup of oats", ["oats", 0.25, "cup"]],
  ["1/2 tbsp olive oil", ["olive oil", 0.5, "tbsp"]],
  // The last word is the food: not an ounce of cheese, a cup of tea or a banana.
  ["half a cheese pizza", ["cheese pizza", 0.5]],
  ["a steak", ["steak", 1]],
  ["6 chicken nuggets", ["chicken nuggets", 6, "nuggets"]],
  ["a 6-piece chicken nuggets", ["chicken nuggets", 6, "nuggets"]],
  ["6 pieces of chicken nuggets", ["chicken nuggets", 6, "nuggets"]],
  ["half a 12 oz can of coke", ["coke", 6, "oz"]],
  ["half a chicken burrito", ["chicken burrito", 0.5]],
  ["a slice of banana bread", ["banana bread", 1, "slice"]],
  ["2 rice cakes", ["rice cakes", 2]],
  // Several foods in one line.
  ["half a pizza and 2 eggs", ["pizza", 0.5], ["eggs", 2, "large egg"]],
  ["half a pizza and half a banana", ["pizza", 0.5], ["banana", 0.5, "banana"]],
  ["two eggs and a quarter of an avocado", ["eggs", 2, "large egg"], ["avocado", 0.25, "avocado"]],
  ["one and a half cups of rice, 4 oz of chicken and a few almonds", ["rice", 1.5, "cup"], ["chicken", 4, "oz"], ["almonds", 3, "almonds"]],
  ["2/3 cup of rice with a couple of eggs", ["rice", 2 / 3, "cup"], ["eggs", 2, "large egg"]],
  ["a coffee and a half bagel", ["coffee", 1, "cup"], ["bagel", 0.5]],
  // Number words that belong to the food.
  ["two percent milk", ["2% milk", 1, "cup"]],
  ["a cup of 2% milk", ["2% milk", 1, "cup"]],
  ["a quarter pounder", ["quarter pounder", 1]],
  ["2 tbsp half and half", ["half and half", 2, "tbsp"]],
  ["a third coffee", ["third coffee", 1, "cup"]],
];

describe("spoken and written amounts", () => {
  it.each(PHRASES)("%s", (say, ...want) => {
    const got = parseFoodLogLocally(say).items;
    expect(got.map((item) => item.query)).toEqual(want.map(([food]) => food));
    want.forEach(([, amount, unit], i) => {
      expect(got[i]!.quantity).toBeCloseTo(amount, 6);
      expect(got[i]!.unit).toBe(unit ?? "serving");
    });
  });

  it("takes a few as a guess of 3", () => {
    expect(A_FEW).toBe(3);
    expect(readAmount("a few eggs")).toEqual({ quantity: 3, rest: "eggs", stated: true, vague: true });
    expect(readAmount("a couple of eggs")).toEqual({ quantity: 2, rest: "eggs", stated: true, vague: false });
  });

  it("reads an endless line quickly", () => {
    const start = performance.now();
    for (const part of ["a ", "one ", "half ", "1/2 ", "and a half ", "x ", "9", "- "]) parseFoodLogLocally(part.repeat(400));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

const food = (servings: Serving[], name = "Zorbla"): Food => ({
  id: "test-zorbla", name, source: "label", per100g: { energy: 200 }, servings: [...servings, { label: "100 g", grams: 100 }],
} as unknown as Food);
const log = async (say: string, foods: readonly Food[] = CATALOG_FOODS) => (await parseAndResolveVoiceLog(say, { offlineOnly: true, catalogFoods: foods })).items;

describe("amounts use the food's own servings", () => {
  it.each([
    // The label's own number counts: half a zorbla of "1/2 zorbla (150 g)" is all of it.
    ["half a zorbla", "1/2 zorbla (150 g)", 150, 150, 1],
    ["1 zorbla", "1/2 zorbla (150 g)", 150, 300, 2],
    ["1 zorbla", "½ zorbla (150 g)", 150, 300, 2],
    ["1 zorbla", "1/2 zorbla (150g, 4 slices)", 150, 300, 2],
    ["a zorbla", "1/4 zorbla (350 g)", 350, 1400, 4],
    ["3 zorblas", "2 zorblas (40 g)", 40, 60, 1.5],
    ["a slice of zorbla", "2 slices (56 g)", 56, 28, 0.5],
    ["half a slice of zorbla", "1 slice (107 g)", 107, 54, 0.5],
    ["a piece of zorbla", "1/8 piece (20 g)", 20, 160, 8],
    ["a slice of zorbla", "1 1/2 slices (60 g)", 60, 40, 2 / 3],
    ["half a cup of zorbla", "1/2 cup (40 g)", 40, 40, 0.5],
    ["2 oz of zorbla", "can (11 oz)", 312, 57, 2],
    ["half a zorbla", "1 bar (60 g)", 60, 30, 0.5],
  ])("%s of a food sold as %s", async (say, label, grams, total, quantity) => {
    const [item] = await log(say, [food([{ label, grams }])]);
    expect(item!.grams).toBe(total);
    expect(item!.quantity).toBeCloseTo(quantity, 6);
    expect(Math.abs(item!.quantity * item!.unitGrams - item!.grams)).toBeLessThanOrEqual(0.5);
    expect(item!.calories).toBeCloseTo(total * 2, 6);
  });

  it("logs parts of a whole pizza, not pizza rolls", async () => {
    const whole = (await log("a pizza"))[0]!;
    expect(whole.food!.name).toMatch(/^Pizza, /);
    expect(whole.grams).toBeGreaterThan(300);
    for (const [say, share] of [["1/2 pizza", 0.5], ["½ pizza", 0.5], ["half a pizza", 0.5], ["a quarter of a pizza", 0.25], ["two thirds of a pizza", 2 / 3], ["one and a half pizzas", 1.5]] as const) {
      const [item] = await log(say);
      expect(item!.food!.id).toBe(whole.food!.id);
      expect(Math.abs(item!.grams - whole.grams * share)).toBeLessThanOrEqual(1);
    }
    const slice = (await log("a slice of pizza"))[0]!;
    expect(slice.grams).toBeGreaterThan(50);
    expect(slice.grams).toBeLessThan(150);
  });

  it("keeps small counted foods small", async () => {
    const [almonds] = await log("a few almonds");
    expect(almonds!.grams).toBeLessThan(10);
    expect((await log("almonds"))[0]!.grams).toBeGreaterThan(20);
    // 30 almonds is a handful, not a slip of the tongue.
    expect((await parseAndResolveVoiceLog("30 almonds", { offlineOnly: true, catalogFoods: CATALOG_FOODS })).items[0]!.grams).toBe(45);
    const [strawberries] = await log("a few strawberries");
    expect(strawberries!.food!.name).toMatch(/^Strawberries/);
    expect(strawberries!.grams).toBe(36);
  });

  it("keeps the food that was matched when no other is plainly the same", async () => {
    for (const say of ["2 pieces of chicken", "a turkey"]) {
      const [item] = await log(say);
      expect(item!.food!.id).toBe((await log(item!.query))[0]!.food!.id);
      expect(item!.grams).toBeLessThan(300);
    }
    const [croissant] = await log("a croissant");
    expect(croissant!.grams).toBe(57);
    expect((await log("a mini croissant"))[0]!.grams).toBe(28);
    const [steak] = await log("a steak");
    expect(steak!.unit).not.toMatch(/cup|RACC/);
  });

  it("half a pound of beef is 227 g", async () => {
    expect((await log("half a pound of beef"))[0]!.grams).toBe(227);
  });
});

describe("a line that opens with an amount is a food log", () => {
  it.each(["1/2 pizza", "½ pizza", "half a pizza", "a quarter of a pizza", "two thirds of a pizza", "a few almonds", "a dozen eggs", "half a mango", "a few cookies", "a quarter of a watermelon"])("%s", (line) => {
    expect(isLikelyFoodLogUtterance(line)).toBe(true);
    expect(classifyNoteLine(line)).toEqual({ kind: "food" });
  });
  it.each(["I have a few questions about iron", "half the time I feel tired", "half marathon tomorrow", "quarter past six", "a couple of questions about iron", "a few tips for better sleep", "half my daily calories", "1/2 my daily calories", "a few exercises for my back"])("%s is not", (line) => {
    expect(isLikelyFoodLogUtterance(line)).toBe(false);
  });
});
