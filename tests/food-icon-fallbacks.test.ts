import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { iconForFood } from "../src/lib/foodIconMap";

/** Names that used to fall back to the meal plate, now matched to what they are. */
describe("former meal-plate fallbacks", () => {
  it.each([
    ["DENNY'S, mozzarella cheese sticks", "fries"],
    ["T.G.I. FRIDAY'S, fried mozzarella", "fries"],
    ["Vitasoy USA, Vitasoy Organic Creamy Original Soymilk", "plant-milk"],
    ["Beverages, Horchata, as served in restaurant", "plant-milk"],
    ["WENDY'S, Double Stack, with cheese", "burger"],
    ["WENDY'S, CLASSIC DOUBLE, with cheese", "burger"],
    ["CHICK-FIL-A, Chick-n-Strips", "chicken-breast"],
    ["BURGER KING, Vanilla Shake", "smoothie"],
    ["Beverages, Protein powder soy based", "smoothie"],
    ["Protein supplement, milk based, Muscle Milk, powder", "smoothie"],
    ["Fluid replacement, electrolyte solution (include PEDIALYTE)", "soda"],
    ["Broadbeans, immature seeds, cooked, boiled, drained, with salt", "beans"],
    ["Lupins, mature seeds, raw", "beans"],
    ["Mothbeans, mature seeds, cooked, boiled, without salt", "beans"],
    ["Fungi, Cloud ears, dried", "mushroom"],
    ["Poi", "potato"],
    ["Vegetarian fillets", "tofu"],
    ["Pillsbury, Crusty French Loaf, refrigerated dough", "bread-loaf"],
    ["WENDY'S, Frosty Dairy Dessert", "ice-cream"],
    ["Snacks, KRAFT, CORNNUTS, plain", "chips"],
    ["Owl, horned, flesh, raw (Alaska Native)", "duck-goose"],
    ["Turtle, green, raw", "beef-steak"],
    ["Ascidians (tunughnak) (Alaska Native)", "shellfish"],
    ["Mashu roots, raw (Alaska Native)", "beet-root"],
  ])("%s -> %s", (name, icon) => {
    const r = iconForFood(name);
    expect(r.icon).toBe(icon);
    expect(r.fallback).toBe(false);
  });

  it("keeps the true plated meals on the plate", () => {
    expect(iconForFood("McDONALD'S, BIG BREAKFAST").icon).toBe("meal-plate");
  });

  it("maps nut-flavoured bars, milks, pies and ice creams to their base food, not the nuts", () => {
    expect(iconForFood("Almond milk, unsweetened, plain, refrigerated").icon).toBe("plant-milk");
    expect(iconForFood("Pie, pecan, commercially prepared").icon).toBe("pie");
    expect(iconForFood("Ice creams, BREYERS, No Sugar Added, Butter Pecan").icon).toBe("ice-cream");
    expect(iconForFood("Snacks, granola bars, hard, almond").icon).toBe("granola-bar");
    expect(iconForFood("Protein Bar, Peanut Butter").icon).toBe("granola-bar");
  });
});

describe("run 5 mapping fixes", () => {
  it("sends every chicken and turkey giblet, liver, heart and gizzard food to the poultry drumstick, not organ-meat", () => {
    const names = [
      "Chicken, broilers or fryers, meat and skin and giblets and neck, raw",
      "Chicken, broilers or fryers, giblets, cooked, fried",
      "Chicken, liver, all classes, raw",
      "Chicken, heart, all classes, cooked, simmered",
      "Chicken, gizzard, all classes, raw",
      "Turkey, whole, giblets, raw",
      "Turkey, all classes, liver, cooked, simmered",
      "Chicken, capons, meat and skin and giblets and neck, cooked, roasted",
      "Pate, chicken liver, canned",
    ];
    for (const name of names) expect(iconForFood(name).icon, name).toBe("chicken-drumstick");
    // Real organ meats stay organ-meat.
    expect(iconForFood("Beef, variety meats and by-products, liver, raw").icon).toBe("organ-meat");
    expect(iconForFood("Veal, variety meats and by-products, kidneys, raw").icon).toBe("organ-meat");
  });

  it("no catalogue food that names chicken or turkey is on organ-meat", () => {
    const csv = readFileSync(join(__dirname, "..", "qa/food-icon-map.csv"), "utf8").split("\n").slice(1);
    const bad = csv
      .map((l) => /^(usda-\d+),\d+,[\w-]+,(?:"((?:[^"]|"")*)"|([^,]*)),/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => (m[2] ?? m[3] ?? "").replace(/""/g, '"'))
      .filter((name) => /chicken|turkey/i.test(name) && iconForFood(name).icon === "organ-meat");
    expect(bad).toEqual([]);
  });

  it.each([
    ["Snacks, popcorn, caramel-coated, with peanuts", "popcorn"],
    ["Popcorn, sugar syrup/caramel, fat-free", "popcorn"],
    ["Liver cheese, pork", "deli-meat"],
    ["Melon, banana (Navajo)", "melon"],
    ["Crabapples, raw", "apple-pear"],
  ])("%s -> %s", (name, icon) => {
    expect(iconForFood(name).icon).toBe(icon);
  });
});
