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
