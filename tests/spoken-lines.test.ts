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
    // Said without a pause, so written without a comma.
    ["two eggs bacon a piece of toast and a coffee", ["eggs", "bacon", "toast", "coffee"]],
    ["a coffee a yogurt and an apple", ["coffee", "yogurt", "apple"]],
    ["chicken rice beans and a tortilla", ["chicken", "rice", "beans", "tortilla"]],
    ["grilled cheese tomato soup a pickle and a coke", ["grilled cheese", "tomato soup", "pickle", "coke"]],
    ["breakfast burrito hash browns a banana", ["breakfast burrito", "hash browns", "banana"]],
    ["a turkey sandwich on a bun", ["turkey sandwich on a bun"]],
    ["a cup of rice, 4 ounces of chicken, and an apple", ["rice", "chicken", "apple"]],
    ["I think it was 1/3 cup of roasted cashews", ["roasted cashews"]],
    ["a 12 grain bagel and a protein bar", ["12 grain bagel", "protein bar"]],
    ["peanut butter toast", ["peanut butter toast"]],
    ["a chicken rice bowl", ["chicken rice bowl"]],
    ["a taco salad and an egg salad sandwich", ["taco salad", "egg salad sandwich"]],
    ["Breakfast at the diner: two pancakes and coffee", ["pancakes", "coffee"]],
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
    // Where, when, and what was done to it.
    ["some watermelon by the pool", ["watermelon"]],
    ["250 mL of chocolate milk after intervals", ["chocolate milk"]],
    ["just a peach on the walk home", ["peach"]],
    ["a ripe pair on my break", ["ripe pear"]],
    ["the pad tie from last night", ["pad thai"]],
    ["2 tablespoons of almond butter straight from the jar", ["almond butter"]],
    ["a scoop of protein powder blended up", ["protein powder"]],
    ["a bag of doritos, the little lunch size", ["doritos"]],
    ["a can of tuna, drained, with mayo", ["tuna", "mayonnaise"]],
    ["a glass of iced tea at Olive Garden and a salad too", ["iced tea", "salad"]],
    ["a pizza and a Peroni", ["pizza", "peroni"]],
    // The sentence trails off.
    ["a bagel with jam, oh and", ["bagel", "jam"]],
    ["chicken noodle soup, oh and a roll", ["chicken noodle soup", "roll"]],
    ["a plate of rice with chicken, i had", ["rice", "chicken"]],
    ["a cup of green beans, so", ["green beans"]],
    ["pasta with parmesan sprinkled on top", ["pasta", "parmesan"]],
    ["a bean and cheese burrito, heated up", ["bean and cheese burrito"]],
    ["30 grams of pumpkin seeds during marking", ["pumpkin seeds"]],
    ["two slices of tomato mustard and a corn on the cob", ["tomato", "mustard", "corn on the cob"]],
    ["200 grams of grilled sammon with maple sirup", ["grilled salmon", "maple syrup"]],
    ["a plate of lo main and two pieces of bak lava", ["lo mein", "baklava"]],
    ["a bowl of minnie strone soup", ["minestrone soup"]],
    ["a bowl of chicken tick a masala", ["chicken tikka masala"]],
    ["a gatoraid and a cup of white ryce", ["gatorade", "white rice"]],
    // More without a pause.
    ["two cups of spinach half a cup of strawberries and a banana", ["spinach", "strawberries", "banana"]],
    ["some curry goat a half cup of cabbage and two slices of toast", ["curry goat", "cabbage", "toast"]],
    ["one flour tortilla too eggs and a coffee", ["flour tortilla", "eggs", "coffee"]],
    ["two slices of back bacon home fries and a cup of coffee", ["back bacon", "home fries", "coffee"]],
    ["a bagel with lox cream cheese and capers", ["bagel", "lox", "cream cheese", "capers"]],
    ["two oatmeal cookies and a milk", ["oatmeal cookies", "milk"]],
    ["half a cup of blueberries", ["blueberries"]],
    ["one and a half cups of rice", ["rice"]],
    // Sounds like another word.
    ["two rise cakes", ["rice cakes"]],
    ["a bowl of tomato soap", ["tomato soup"]],
    ["a slice of leak and potato quiche", ["leek and potato quiche"]],
    ["a cup of earl grey tee", ["earl grey tea"]],
    ["a chicken ban me", ["chicken banh mi"]],
    ["a bowl of con gee", ["congee"]],
    ["two slices of whole weat bread", ["wheat bread"]],
    ["a scoop of vanilla way powder", ["vanilla whey powder"]],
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
    ["two cups of popcorn, sorry, three cups", 3],
    ["two oatmeal cookies no actually just one", 1],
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
    ["Grilled 6 ounces of salmon", [[6, "oz", "grilled salmon"]]],
    ["breakfast tacos, two of em", [[2, "serving", "breakfast tacos"]]],
    ["a 6 inch turkey sub", [[1, "serving", "turkey sub"]]],
    ["i split a sub so half a turkey sub", [[0.5, "serving", "turkey sub"]]],
    ["a bunch of grapes actually about fifteen grapes", [[15, "grapes", "grapes"]]],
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
    // A cup of something light does not weigh what a cup of water does.
    ["3 cups of popcorn", 15, 45], ["a cup of chips", 20, 40], ["a cup of pretzels", 30, 60], ["a cup of lettuce", 30, 60], ["a cup of almonds", 120, 150], ["a cup of grapes", 90, 165], ["a cup of strawberries", 130, 170],
    ["a cup of crackers", 40, 80], ["a cup of broccoli", 80, 160], ["a cup of carrots", 110, 150], ["a cup of ice cream", 125, 150], ["a cup of chicken", 125, 150], ["2 tbsp of parmesan", 8, 14], ["a cup of milk", 235, 250], ["a cup of wine", 235, 240], ["a cup of soup", 235, 255],
    // One of these is not the empty shell or the wrapper.
    ["a taco", 60, 180], ["a burrito", 150, 350],
  ])("%s", async (line, low, high) => {
    const [first] = await grams(line);
    expect(first).toBeGreaterThanOrEqual(low);
    expect(first).toBeLessThanOrEqual(high);
  });

  it("logs both foods after a corrected amount", async () => {
    const plan = await parseAndResolveVoiceLog("Two cups of popcorn, sorry, three cups, and 8 fluid ounces of orange juice.", { offlineOnly: true, catalogFoods });
    expect(plan.items.map((item) => item.query.toLowerCase())).toEqual(["popcorn", "orange juice"]);
  });

  // An unspoken helping of these is a spoonful or a leaf, not 100 g.
  it.each([["a pita with tahini", 1, 10, 40], ["toast with cheddar", 1, 15, 45], ["a sandwich, lettuce", 1, 10, 60], ["a coffee with oat milk", 1, 15, 80], ["six gummy worms", 0, 20, 90]] as const)("the last food in %s", async (line, at, low, high) => {
    const all = await grams(line);
    expect(all[at]).toBeGreaterThanOrEqual(low);
    expect(all[at]).toBeLessThanOrEqual(high);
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
    ["2 slices of rye", /^bread, rye/i], ["two cups of mixed greens", /^lettuce/i], ["a handful of caramel corn", /popcorn, caramel/i], ["a peach", /^peaches, .*raw/i],
    ["shredded jack cheese", /^cheese, monterey/i], ["2 tsp of flax meal", /^flaxseed, ground/i], ["a glass of lemonade", /lemonade.*prepared with water/i], ["pulled pork", /^pulled pork/i],
    ["penne", /^pasta, cooked/i], ["a bowl of dal", /^lentils.*cooked/i], ["a handful of bean sprouts", /^mung beans.*sprouted/i], ["sunflower seed butter", /sunflower seed butter/i],
  ])("finds %s in the food list", async (line, name) => {
    const plan = await parseAndResolveVoiceLog(line, { offlineOnly: true, catalogFoods });
    expect(plan.items[0]!.food?.name).toMatch(name);
  });
});

describe("faults found in review", () => {
  let catalogFoods: readonly Food[];
  beforeAll(async () => { catalogFoods = await loadCatalog(); });
  const own = (name: string) => ({ id: `custom-${name}`, name, servingGrams: 30, servingLabel: "1 serving", perServing: { energy: 40, protein: 3, carbohydrates: 5, totalFat: 1 }, createdAt: "2026-01-01" }) as never;
  const read = async (line: string, customFoods: never[] = []) =>
    (await parseAndResolveVoiceLog(line, { offlineOnly: true, catalogFoods, customFoods })).items.map((item) => [item.food?.name, item.grams]);

  // Fillers, homophones and the food list's own words never beat a name the person saved.
  it.each(["Premier Protein", "Coke", "Turkey bacon", "Chocolate ice cream", "Quorn", "Old Mill Bread", "Weetabix Serial", "Mac n Cheeze Deluxe"])("logs the person's own %s", async (name) => {
    expect(await read(`100 grams of ${name}`, [own(name)])).toEqual([[name, 100]]);
    expect(await read(`100 grams of ${name.toLowerCase()} and a banana`, [own(name)])).toEqual([[name, 100], ["Banana", expect.any(Number)]]);
  });

  it("does not use a saved food that is something else", async () => {
    expect((await read("a coke", [own("Coke chicken marinade sauce")]))[0]![0]).toMatch(/cola/i);
  });

  it("reads one food a line", async () => {
    const items = await read("100 grams of cereal\n200 grams of milk");
    expect(items.map(([, grams]) => grams)).toEqual([100, 200]);
    expect(names("Breakfast\n2 eggs\n\ntoast\n")).toEqual(["eggs", "toast"]);
  });

  it.each([
    ["100 grams of raw chicken breast", /raw/i], ["100 grams of raw ground beef", /raw/i], ["100 grams of turkey bacon", /^bacon, turkey/i], ["100 grams of chocolate ice cream", /^ice creams, chocolate/i],
    ["a cup of unsweetened iced tea", /tea(?!.*\bsweetened)/i], ["strawberry ice cream", /^ice creams, strawberry/i], ["banana chips", /banana chips/i], ["corn chips", /corn-based/i], ["vanilla pudding", /^puddings, vanilla, ready/i],
    ["rice pudding", /^puddings, rice, ready/i], ["a tablespoon of chocolate syrup", /^syrups, chocolate/i], ["light mayonnaise", /mayonnaise, light/i], ["a light beer", /beer, light/i], ["salmon nuggets", /^salmon nuggets/i], ["turkey wings", /^turkey/i],
    ["whole wheat naan", /naan, whole wheat/i], ["a cup of green tea", /tea, green, brewed/i], ["a chicken burger", /chicken/i], ["soy protein powder", /soy/i],
  ])("keeps the kind that was said in %s", async (line, name) => expect((await read(line))[0]![0]).toMatch(name));

  it.each([
    ["two eggs after work and a banana", ["eggs", "banana"]],
    ["two eggs while I was watching tv and a banana", ["eggs", "banana"]],
    ["a coffee before school and toast", ["coffee", "toast"]],
    ["popcorn while I was watching tv and studying", ["popcorn"]],
    ["a cup of rice, chocolate", ["rice", "chocolate"]],
    ["a protein shake, chocolate", ["chocolate protein shake"]],
    ["a cup of old meal", ["oatmeal"]],
    ["coffee ice cream", ["coffee ice cream"]], ["steak fries and a coke", ["steak fries", "coke"]], ["a burger fries and a coke", ["burger", "fries", "coke"]],
  ])("%s", (line, expected) => expect(names(line)).toEqual(expected));

  it.each([
    ["a Coke", "Coke", 30], ["one Coke", "Coke", 30], ["two Cokes", "Coke", 60], ["a Coke and a banana", "Coke", 30], ["half a Coke", "Coke", 15], ["100 grams of Coke", "Coke", 100],
    ["a Kraft Dinner", "Kraft Dinner", 30], ["100 grams of Kraft Dinner", "Kraft Dinner", 100],
    ["a Three Bean Salad", "Three Bean Salad", 30], ["a 7 Up", "7 Up", 30],
  ])("weighs %s by the serving the person saved", async (line, name, grams) => expect((await read(line, [own(name)]))[0]).toEqual([name, grams]));

  it("keeps a saved name with an \"and\" in it as one food", async () => {
    expect(await read("100 grams of Rice and Beans", [own("Rice and Beans")])).toEqual([["Rice and Beans", 100]]);
    expect(await read("two eggs, 50 grams of ham with cheese, and toast", [own("Ham with Cheese")])).toEqual([[expect.any(String), 100], ["Ham with Cheese", 50], [expect.any(String), expect.any(Number)]]);
    expect(names("rice and beans")).toEqual(["rice", "beans"]);
  });

  it("still counts eggs by the egg when the person saved eggs", async () => {
    expect(await read("3 eggs", [own("Eggs")])).toEqual([["Eggs", 150]]);
  });

  it.each([
    ["100 grams of baked potato chips and a banana", ["baked potato chips", "banana"]], ["bagel chips", ["bagel chips"]], ["a baked potato coleslaw and a coke", ["baked potato", "coleslaw", "coke"]],
    ["2 eggs while I was working and toast", ["eggs", "toast"]], ["2 eggs before I went to school and rice pudding", ["eggs", "rice pudding"]],
    ["popcorn while I was watching tv and texting my mom", ["popcorn"]], ["a coffee after I dropped the kids off and went to work", ["coffee"]],
    ["150 grams of ground beef, raw", ["raw ground beef"]], ["ground beef, 150 grams, raw, and a banana", ["raw ground beef", "banana"]], ["two eggs and 150g of chicken breast, raw", ["eggs", "raw chicken breast"]],
    ["a cup of milk, chocolate", ["chocolate milk"]], ["a glass of milk, chocolate and a cookie", ["chocolate milk", "cookie"]], ["a big bowl of ice cream, strawberry", ["strawberry ice cream"]], ["a cup of almond milk, unsweetened", ["unsweetened almond milk"]], ["two eggs, fried", ["fried eggs"]], ["steak, grilled", ["steak"]],
  ])("loses nothing in %s", (line, expected) => expect(names(line)).toEqual(expected));

  it.each([
    ["100 grams of baked potato chips", /potato chips.*baked/i, 100], ["150 grams of ground beef, raw", /beef, ground.*raw/i, 150], ["a cup of milk, chocolate", /chocolate/i, 250],
    ["a cup of unsweetened green tea", /tea, green(?!.*\bsweetened)/i, 237], ["a cup of jasmine green tea", /tea, green/i, 237],
  ] as const)("finds %s", async (line, name, grams) => {
    const [[found, weight]] = await read(line) as [[string, number]];
    expect(found).toMatch(name);
    expect(Math.abs(weight - grams)).toBeLessThan(12);
  });
});
