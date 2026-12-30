import { beforeAll, describe, expect, it } from "vitest";
import { loadCatalog } from "../src/data/catalogAccess";
import type { Food } from "../src/data/foodTypes";
import { parseAndResolveVoiceLog, parseFoodLogLocally } from "../src/lib/voiceFoodLog";

const foods = (line: string) => parseFoodLogLocally(line).items.map(({ quantity, unit, query }) => [quantity, unit, query.toLowerCase()]);
const names = (line: string) => parseFoodLogLocally(line).items.map(({ query }) => query.toLowerCase());

describe("what a phone heard, as a list of foods", () => {
  it.each([
    // The telling, not the food.
    ["um so for lunch I had like two tacos and a coke", ["tacos", "coke"]],
    ["Dinner: rice and beans.", ["rice", "beans"]],
    ["I grabbed a burrito from the truck on the way home", ["burrito"]],
    ["we split a pizza at the hockey game", ["pizza"]],
    ["a turkey wrap, no mayo, and an apple", ["turkey wrap", "apple"]],
    ["a quarter of his sandwich", ["sandwich"]],
    ["100 grams of chicken breast, prepped for tomorrow", ["chicken breast"]],
    // One dish with "and" in its name.
    ["a bean and cheese burrito and a coke", ["bean and cheese burrito", "coke"]],
    ["chicken and rice soup", ["chicken and rice soup"]],
    ["mac n cheese and a hot dog", ["mac and cheese", "hot dog"]],
    ["a bacon, egg and cheese bagel", ["bacon egg and cheese bagel"]],
    ["fish and chips with a beer", ["fish and chips", "beer"]],
    ["a pb and j and some milk", ["peanut butter and jelly sandwich", "milk"]],
    ["chicken and a cheese sandwich", ["chicken", "cheese sandwich"]],
    ["eggs and bacon", ["eggs", "bacon"]],
    // Heard wrong.
    ["a peace of toast with catch up", ["toast", "ketchup"]],
    ["100 grams of brokoli", ["broccoli"]],
    ["150 grams of zookini", ["zucchini"]],
    ["a chicken cassadilla", ["chicken quesadilla"]],
    ["100 grams of keenwah", ["quinoa"]],
    ["a bowl of serial", ["cereal"]],
    ["a case a dill a", ["quesadilla"]],
    ["bass matty rice", ["basmati rice"]],
    ["let's see, a banana", ["banana"]],
    ["two pieces of tandoori chick in", ["tandoori chicken"]],
    // Ordinary words stay what they are.
    ["a bowl of beans and a bun", ["beans", "bun"]],
    ["toasted bagel with cream cheese", ["toasted bagel", "cream cheese"]],
    // Said about the day, or about a list that follows.
    ["just a coffee, I'm running late", ["coffee"]],
    ["the breakfast buffet, three pancakes and two eggs", ["pancakes", "eggs"]],
    ["I want to add a banana", ["banana"]],
    ["mom made perogies", ["perogies"]],
    ["a turkey sandwich with lettuce and tomato, and chips", ["turkey sandwich", "chips"]],
    ["a quarter pounder with cheese and a coke", ["quarter pounder with cheese", "coke"]],
    ["kung pao chicken with a cup of rice and egg drop soup", ["kung pao chicken", "rice", "egg drop soup"]],
  ])("%s", (line, expected) => expect(names(line)).toEqual(expected));

  it.each([
    ["three tacos no wait two", 2],
    ["two pancakes, make that three", 3],
    ["to eggs", 2],
    ["six nuggets, no, ten", 10],
    ["a ten piece chicken nuggets", 10],
    ["perogies, like eight of them", 8],
    ["zero point five of a protein bar", 0.5],
    ["mac and cheese, about one and a half cups", 1.5],
    ["a peanut butter and jelly sandwich, so 1/2 of it", 0.5],
  ])("counts %s", (line, count) => {
    const items = parseFoodLogLocally(line).items;
    expect(items.map((item) => item.quantity)).toEqual([count]);
  });

  it.each([
    ["chicken breast 150 grams, broccoli 1 cup", [[150, "g", "chicken breast"], [1, "cup", "broccoli"]]],
    ["a handful of cashews, weighed, 40 grams", [[40, "g", "cashews"]]],
    ["a 6 inch turkey sub", [[1, "serving", "turkey sub"]]],
  ])("reads the amount of %s", (line, expected) => expect(foods(line)).toEqual(expected));
});

describe("an ordinary helping when nobody said how much", () => {
  let catalogFoods: readonly Food[];
  beforeAll(async () => { catalogFoods = await loadCatalog(); });
  const grams = async (line: string) =>
    (await parseAndResolveVoiceLog(line, { offlineOnly: true, catalogFoods })).items.map((item) => item.grams);

  it.each([
    ["ketchup", 10, 25], ["some ranch", 15, 45], ["a coke", 340, 380], ["ice cream", 65, 140], ["mac and cheese", 180, 300],
    ["fries", 90, 160], ["a large fries", 145, 190], ["a large coke", 700, 950], ["a grande latte", 440, 500],
    ["leftover pizza", 100, 250], ["6 wings", 150, 260], ["3 meatballs", 60, 120], ["a glass of wine", 130, 180], ["a slice of pizza", 80, 160],
    ["a coffee crisp", 35, 60], ["apple slices", 50, 120], ["an egg roll", 60, 100], ["bacon", 15, 40], ["3 strips of bacon", 20, 40],
    // One of these is not the empty shell or the wrapper.
    ["a taco", 60, 180], ["a burrito", 150, 350],
  ])("%s", async (line, low, high) => {
    const [first] = await grams(line);
    expect(first).toBeGreaterThanOrEqual(low);
    expect(first).toBeLessThanOrEqual(high);
  });

  it("does not ask about 250 millilitres of milk", async () => {
    const plan = await parseAndResolveVoiceLog("250 millilitres of milk", { offlineOnly: true, catalogFoods });
    expect(plan.intent).toBe("log_food");
    expect(plan.items[0]!.grams).toBeGreaterThan(240);
    expect(plan.items[0]!.grams).toBeLessThan(270);
  });

  it.each([
    ["a pop", /cola/i], ["a hot dog", /frankfurter/i], ["a side of coleslaw", /coleslaw/i], ["doritos", /tortilla chips/i],
    ["tuna salad", /tuna salad/i], ["kraft dinner", /macaroni (?:&|and) cheese/i], ["four one tons in chili oil", /wonton/i], ["a turkey sub", /submarine sandwich.*turkey/i],
  ])("finds %s in the food list", async (line, name) => {
    const plan = await parseAndResolveVoiceLog(line, { offlineOnly: true, catalogFoods });
    expect(plan.items[0]!.food?.name).toMatch(name);
  });
});
