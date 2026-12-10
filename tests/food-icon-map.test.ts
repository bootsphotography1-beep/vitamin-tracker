import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "csv-parse/sync";
import { FOOD_ICONS, ICON_GROUP, iconForFood, type FoodIconId } from "../src/lib/foodIconMap";

/**
 * The mapper against the audit. qa/food-icon-map.csv is the audit's proposal for
 * all 8,258 bundled foods; src/lib/foodIconMap.ts is the same rules plus Fin's
 * batch 1 decisions. Every row where they differ must belong to a named,
 * intended change, and the two must agree on at least 98% of foods.
 */

interface CsvRow {
  id: string;
  name: string;
  proposed_icon: string;
}

const rows = parse(readFileSync(join(__dirname, "..", "qa", "food-icon-map.csv"), "utf8"), { columns: true }) as CsvRow[];
const IDS = new Set<string>(FOOD_ICONS.map((icon) => icon.id));
const icon = (name: string): FoodIconId => iconForFood(name).icon;

describe("food icon mapper: the known fixes", () => {
  it.each([
    // Fin's batch 1 decisions
    ["Venison, raw", "beef-steak"],
    ["Bison, ground, raw", "beef-steak"],
    ["Game meat, squirrel, cooked, roasted", "beef-steak"],
    ["Cauliflower, raw", "veg-mixed"],
    ["Cauliflower, cooked, boiled, drained, without salt", "veg-mixed"],
    ["Baby food, apples, junior", "baby-food"],
    ["Infant formula, ready to feed", "formula"],
    // Known bad matches
    ["Avocado oil", "oil"],
    ["Oil, avocado", "oil"],
    ["Fish, sunfish, pumpkin seed, raw", "fish-fillet"],
    ["Pumpkin seeds, roasted", "seeds"],
    ["Light tuna, canned in water", "fish-steak"],
    ["Original Premium Chunk Light Tuna In Water, Original Chunk Light Tuna In Water", "fish-steak"],
    ["Cheese, white, queso blanco", "cheese-hard"],
    ["Dutch brand loaf, chicken, pork and beef", "chicken-drumstick"],
    // Wafers: the icon follows what the wafer is
    ["Cookies, vanilla wafers, lower fat", "cookie"],
    ["Cookies, chocolate wafers", "cookie"],
    ["Crackers, rye, wafers, plain", "cracker"],
    ["Candies, KIT KAT Wafer Bar", "chocolate"],
    ["Ice cream cones, cake or wafer-type", "ice-cream"],
    ["Pie crust, cookie-type, prepared from recipe, vanilla wafer, chilled", "pie"],
    // Misfires found by the sample audit
    ["Beef, variety meats and by-products, kidneys, raw", "organ-meat"],
    ["Beans, kidney, red, mature seeds, raw", "beans"],
    ["Margarine, regular, hard, soybean (hydrogenated)", "butter"],
    ["Margarine-like, vegetable oil spread, 60% fat, with salt", "butter"],
    ["Rice, white, long-grain, parboiled, enriched, dry", "rice-bowl"],
    ["Rice, white, medium-grain, enriched, cooked", "rice-bowl"],
    ["Chicken, broilers or fryers, skin only, cooked, fried, flour", "chicken-drumstick"],
    ["Wheat flour, white (industrial), 13% protein, bleached, enriched", "grain-bowl"],
    ["Rye flour, medium", "grain-bowl"],
    ["Bread, naan, whole wheat, commercially prepared, refrigerated", "flatbread"],
    ["Bread, pita, white, unenriched", "flatbread"],
    ["Crackers, toast thins, low sodium", "cracker"],
    ["Bread bakery, tapioca", "bread-loaf"],
    ["Bread, gluten-free, white, made with rice flour, corn starch, and/or tapioca", "bread-loaf"],
    ["Beef, New Zealand, imported, cube roll, separable lean only, cooked, fast roasted", "beef-steak"],
    ["Snacks, fruit leather, rolls", "candy"],
    ["CRACKER BARREL, country fried shrimp platter", "shrimp"],
    ["Peas, split, mature seeds, cooked, boiled, with salt", "lentil"],
    ["Milk, chocolate, fluid, commercial, reduced fat, with added vitamin A and vitamin D", "milk-glass"],
    ["Ice creams, BREYERS, No Sugar Added, Chocolate Caramel", "ice-cream"],
    ["Frozen novelties, ice cream type, chocolate or caramel covered, with nuts", "ice-cream"],
    ["Formulated bar, POWER BAR, chocolate", "granola-bar"],
    ["Snacks, granola bar, with coconut, chocolate coated", "granola-bar"],
    ["Green onion, (scallion), bulb and greens, root removed, raw", "onion"],
    ["Escarole, cooked, boiled, drained, no salt added", "leafy-green"],
  ] as const)("%s -> %s", (name, expected) => {
    expect(icon(name)).toBe(expected);
  });
});

describe("food icon mapper: canonical foods for the batch 1 icons", () => {
  it.each([
    ["beef-steak", ["Beef, top sirloin, steak, separable lean and fat, cooked, broiled", "Veal, loin, cooked, roasted", "Ribeye steak"]],
    ["chicken-drumstick", ["Chicken, broilers or fryers, drumstick, meat and skin, cooked, roasted", "Turkey, whole, meat and skin, cooked, roasted", "Chicken wings"]],
    ["lamb-chop", ["Lamb, rack, separable lean only, cooked, roasted", "Goat, cooked, roasted"]],
    ["beans", ["Beans, black, mature seeds, raw", "Beans, baked, canned, with pork", "Refried beans", "Cowpeas, cooked"]],
    ["pork-chop", ["Pork, fresh, loin, center loin (chops), bone-in, raw", "Pork spare ribs"]],
    ["cereal", ["Cereals ready-to-eat, QUAKER Oatmeal Squares", "Corn flakes", "Granola cereal"]],
    ["grain-bowl", ["Quinoa, cooked", "Bulgur, cooked", "Flour, semolina, fine", "Cornmeal, yellow"]],
    ["soup", ["Soup, cream of mushroom, canned, condensed", "Chicken noodle soup", "Beef broth"]],
    ["sauce", ["Sauce, teriyaki, ready-to-serve", "Ketchup", "Salad dressing, ranch", "Mayonnaise"]],
    ["deli-meat", ["Ham, sliced, pre-packaged, deli meat", "Salami", "Beef jerky"]],
    ["leafy-green", ["Spinach, raw", "Kale, cooked", "Lettuce, romaine, raw", "Cabbage, raw"]],
    ["chocolate", ["Candies, milk chocolate", "Cocoa, dry powder, unsweetened", "Dark chocolate"]],
    ["juice", ["Orange juice, raw", "Apple juice, canned", "Lemonade, frozen concentrate"]],
    ["fish-fillet", ["Fish, cod, Atlantic, raw", "Tilapia, cooked", "Fish, haddock, cooked"]],
    ["potato", ["Potatoes, baked, flesh and skin", "Sweet potato, cooked, baked", "Yams, raw"]],
    ["cookie", ["Cookies, oatmeal, refrigerated dough, baked", "Cookies, chocolate chip", "Shortbread cookies"]],
    ["oil", ["Oil, olive, salad or cooking", "Oil, canola", "Lard", "Shortening, household"]],
    ["bread-loaf", ["Bread, white wheat", "Bread, rye, toasted", "Toast", "Cornbread"]],
    ["meal-plate", ["Bibimbap", "Mixed dish, home prepared", "Frozen meal, dinner"]],
    ["organ-meat", ["Beef, variety meats and by-products, liver, raw", "Beef, variety meats and by-products, liver, raw", "Beef tongue"]],
    ["candy", ["Candies, jelly beans", "Gummy bears", "Marshmallows", "Candies, caramels"]],
    ["beef-ground", ["Beef, ground, 80% lean meat / 20% fat, raw", "Turkey, ground, 93% lean, raw", "Meatballs"]],
    ["sausage", ["Pork sausage, link/patty, fully cooked", "Frankfurter, beef", "Bratwurst, pork, cooked"]],
    ["fish-steak", ["Fish, salmon, Atlantic, farmed, raw", "Fish, tuna, fresh, bluefin, raw", "Swordfish, cooked"]],
    ["bread-roll", ["Rolls, dinner, wheat", "Bagels, plain", "Biscuits, plain or buttermilk, baked", "English muffins"]],
    ["pudding", ["Puddings, vanilla, dry mix, regular", "Gelatin desserts, dry mix", "Custard"]],
    ["cracker", ["Crackers, standard snack-type, regular", "Pretzels, hard, plain", "Rice cakes, brown rice", "Saltines"]],
    ["green-pod", ["Beans, snap, green, raw", "Peas, green, canned", "Edamame, frozen", "Okra, cooked"]],
    ["pizza", ["Pizza, pepperoni topping, regular crust, frozen, cooked", "DOMINO'S 14\" Cheese Pizza"]],
    ["mixed-nuts", ["Nuts, walnuts, English", "Nuts, pecans, dry roasted", "Nuts, cashew nuts, raw", "Trail mix"]],
  ] as const)("%s", (expected, names) => {
    for (const name of names) expect(icon(name), name).toBe(expected);
  });
});

describe("food icon mapper: fallback", () => {
  it("sends an unmatched food to the meal plate and says so", () => {
    expect(iconForFood("Zzyzx qwertyuiop")).toEqual({ icon: "meal-plate", fallback: true });
    expect(iconForFood("")).toEqual({ icon: "meal-plate", fallback: true });
    expect(iconForFood(null)).toEqual({ icon: "meal-plate", fallback: true });
    expect(iconForFood(undefined)).toEqual({ icon: "meal-plate", fallback: true });
  });

  it("is not a fallback when a meal word matches", () => {
    expect(iconForFood("Mixed dish, home prepared")).toEqual({ icon: "meal-plate", fallback: false });
  });
});

describe("food icon mapper: taxonomy", () => {
  it("has no game-meat icon and keeps baby-food and formula", () => {
    expect(IDS.has("game-meat")).toBe(false);
    expect(IDS.has("baby-food")).toBe(true);
    expect(IDS.has("formula")).toBe(true);
  });

  it("gives every icon a unique id and a group", () => {
    expect(IDS.size).toBe(FOOD_ICONS.length);
    for (const def of FOOD_ICONS) {
      expect(ICON_GROUP[def.id]).toBe(def.group);
      expect(def.description.length).toBeGreaterThan(0);
    }
  });
});

/** The intended differences between the audit CSV and the mapper, by change type. */
function changeType(old: string, now: string, name: string): string | null {
  const n = name.toLowerCase();
  if (old === "game-meat" && now === "beef-steak") return "game meat merged into beef-steak";
  if (old === "leafy-green" && now === "veg-mixed" && /cauliflower/.test(n)) return "cauliflower to veg-mixed";
  if (old === "meal-plate") return "former fallback now matched";
  if (/^cracker barrel/.test(n)) return "Cracker Barrel is a restaurant, not a cracker";
  if (now === "butter" && /margarine/.test(n)) return "margarine is butter";
  if (old === "beans" && /kidney|kidneys/.test(n)) return "organ kidneys are not kidney beans";
  if (old === "grain-bowl" && now === "rice-bowl") return "long and medium grain rice is rice";
  if (old === "grain-bowl" && /fried, flour/.test(n)) return "flour coating on fried meat";
  if (old === "bread-loaf" && now === "grain-bowl" && /rye flour/.test(n)) return "rye flour is not bread";
  if (old === "bread-loaf" && now === "flatbread") return "named flatbreads filed under bread";
  if (old === "bread-loaf" && now === "cracker") return "melba toast and crispbread are crackers";
  if (now === "ice-cream" && (old === "chocolate" || old === "candy" || old === "cookie")) return "ice cream, sundaes and cones";
  if (now === "granola-bar" && (old === "chocolate" || old === "candy")) return "bars are bars before chocolate";
  if (now === "milk-glass" && old === "chocolate") return "chocolate milk";
  if (now === "pudding" && (old === "chocolate" || old === "meal-plate")) return "rennin and tapioca pudding";
  if ((old === "pudding") && /tapioca/.test(n)) return "gluten-free bread and rolls with tapioca starch";
  if (now === "pie" && old === "cookie") return "cookie-type pie crust";
  if (/wafer|kit ?kat/.test(n) && (old === "cookie" || old === "candy")) return "wafers by what they are";
  if (now === "lentil" && old === "green-pod") return "split peas";
  if (old === "bread-roll" && /cube roll/.test(n)) return "beef cube roll is not a bread roll";
  if (old === "bread-roll" && /fruit leather/.test(n)) return "fruit leather";
  if (old === "bread-roll" && now === "cracker") return "former roll now a cracker";
  if (now === "organ-meat" && old === "beans") return "organ kidneys are not kidney beans";
  if (now === "organ-meat" && /variety meats|lungs?|spleen|kidneys?/.test(n)) return "variety meats and offal";
  if (/kidney/.test(n) && old === "beans") return "organ kidneys are not kidney beans";
  if (old === "leafy-green" && now === "onion" && /bulb and greens/.test(n)) return "leeks and scallions are alliums";
  if (/water/.test(n) && now === "water") return "water rule anchored to the head";
  if (now === "soda" && /carbonated beverage/.test(n)) return "carbonated beverage head";
  if (old === "fruit-mixed" && now === "candy" && /fruit leather|fruit roll/.test(n)) return "fruit leather";
  if (old === "candy" && now === "chocolate" && /kit kat/.test(n)) return "wafers by what they are";
  if (old === "candy" && now === "butter") return "margarine is butter";
  if (/sunchips/.test(n) && now === "chips") return "former fallback now matched";
  if (old === "onion" && now === "chips") return "SunChips onion flavour is chips";
  if (old === "peanut" && now === "mixed-nuts" && /mixed nuts/.test(n)) return "mixed nuts with peanuts are mixed nuts";
  if (old === "seeds" && !/seed|sesame|flax|chia|sunflower|poppy|pepita|hemp/.test(n.split(",")[0])) return "seeds named as an ingredient, not the food";
  if (old === "pasta-short" && now === "seeds" && /seed kernels from shell/.test(n)) return "sunflower seeds from the shell are seeds, not pasta shells";
  if (now === "smoothie" && /protein powder|malt powder|ovaltine|supplement/.test(n)) return "protein and malt powders are shake mixes";
  if (old === "organ-meat" && now === "chicken-drumstick" && /chicken|turkey/.test(n)) return "chicken and turkey giblets and livers are poultry";
  if (old === "candy" && now === "popcorn") return "caramel popcorn is popcorn";
  if (old === "cheese-hard" && now === "deli-meat" && /liver cheese/.test(n)) return "liver cheese is a deli meat";
  if (old === "banana" && now === "melon" && /melon/.test(n)) return "banana melon is a melon";
  if (now === "apple-pear" && /crab ?apple/.test(n)) return "crabapple is an apple";
  return null;
}

describe("food icon mapper against the audit CSV", () => {
  const diffs = rows
    .map((row) => ({ old: row.proposed_icon, now: icon(row.name), name: row.name, id: row.id }))
    .filter((d) => d.old !== d.now);
  const classified = diffs.map((d) => ({ ...d, type: changeType(d.old, d.now, d.name) }));
  const byType: Record<string, number> = {};
  for (const d of classified) byType[d.type ?? "unexplained"] = (byType[d.type ?? "unexplained"] ?? 0) + 1;
  const agreement = 1 - diffs.length / rows.length;

  it("reads all 8,258 foods", () => {
    expect(rows.length).toBe(8258);
  });

  it("returns only known icon ids", () => {
    for (const row of rows) expect(IDS.has(icon(row.name)), row.name).toBe(true);
  });

  it("agrees with the audit on at least 98% of foods, counting intended changes as agreement", () => {
    const unexplained = classified.filter((d) => d.type === null).length;
    const accuracy = 1 - unexplained / rows.length;
    // eslint-disable-next-line no-console
    console.log(
      `food icon mapper: raw agreement ${(agreement * 100).toFixed(2)}% (${rows.length - diffs.length} of ${rows.length}); ` +
      `${diffs.length} intended changes; agreement with intended changes allowed ${(accuracy * 100).toFixed(2)}%`,
    );
    expect(accuracy).toBeGreaterThanOrEqual(0.98);
    // The intended changes themselves stay under 7% of the catalogue.
    expect(agreement).toBeGreaterThanOrEqual(0.93);
  });

  it("changes nothing that is not an intended change", () => {
    const unexplained = classified.filter((d) => d.type === null).map((d) => `${d.old} -> ${d.now}: ${d.name}`);
    expect(unexplained).toEqual([]);
  });

  it("keeps the merged and moved icons out of the output", () => {
    const now = new Set(rows.map((row) => icon(row.name)));
    expect(now.has("game-meat" as FoodIconId)).toBe(false);
  });

  it("pins the headline change counts", () => {
    expect(byType["game meat merged into beef-steak"]).toBe(100);
    expect(byType["cauliflower to veg-mixed"]).toBe(11);
    expect(byType["margarine is butter"]).toBeGreaterThanOrEqual(15);
    expect(byType["long and medium grain rice is rice"]).toBe(23);
  });

  it("falls back for no food in the catalogue", () => {
    const fallbacks = rows.filter((row) => iconForFood(row.name).fallback);
    expect(fallbacks.map((row) => row.name)).toEqual([]);
  });
});
