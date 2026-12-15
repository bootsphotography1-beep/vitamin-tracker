import { describe, expect, it } from "vitest";
import { getCatalogFood, loadCatalog } from "../src/data/catalogAccess";
import { scaleFood } from "../src/lib/nutrition";
import { iconForFood } from "../src/lib/foodIconMap";
import {
  WELCOME_EXAMPLE_INGREDIENTS,
  WELCOME_EXAMPLE_TOTALS,
  welcomeExampleEnergyShares,
  welcomeExampleSummary,
} from "../src/components/firstmeal/welcomeExample";

describe("first-launch welcome example breakfast", () => {
  it("is the app's own catalog scaled to the amounts shown", async () => {
    await loadCatalog();
    let kcal = 0, protein = 0, carbs = 0, fat = 0, b12 = 0;
    for (const item of WELCOME_EXAMPLE_INGREDIENTS) {
      const food = getCatalogFood(item.foodId);
      expect(food, item.foodId).toBeDefined();
      const scaled = scaleFood(food!, item.grams);
      kcal += scaled.energy ?? 0;
      protein += scaled.protein ?? 0;
      carbs += scaled.carbohydrates ?? 0;
      fat += scaled.totalFat ?? 0;
      b12 += scaled.vitaminB12 ?? 0;
    }
    expect(kcal).toBeCloseTo(WELCOME_EXAMPLE_TOTALS.kcal, 1);
    expect(protein).toBeCloseTo(WELCOME_EXAMPLE_TOTALS.protein, 1);
    expect(carbs).toBeCloseTo(WELCOME_EXAMPLE_TOTALS.carbs, 1);
    expect(fat).toBeCloseTo(WELCOME_EXAMPLE_TOTALS.fat, 1);
    expect(b12).toBeCloseTo(WELCOME_EXAMPLE_TOTALS.vitaminB12Mcg, 2);
  });

  it("5.5 oz of yogurt is 155.92 g, and the summary keeps the logged units", () => {
    expect(5.5 * 28.3495).toBeCloseTo(WELCOME_EXAMPLE_INGREDIENTS[0]!.grams, 1);
    expect(welcomeExampleSummary().replace(/\u00a0/g, " ")).toBe("5.5 oz Greek yogurt · ½ cup oats · 1 banana");
  });

  it("the three tiles resolve to the original yogurt cup, oats and banana icons", () => {
    expect(WELCOME_EXAMPLE_INGREDIENTS.map((i) => iconForFood(i.tileName).icon)).toEqual(["yogurt-cup", "oats", "banana"]);
  });

  it("the bar shares add to one", () => {
    const s = welcomeExampleEnergyShares();
    expect(s.protein + s.carbs + s.fat).toBeCloseTo(1, 6);
    expect(s.carbs).toBeGreaterThan(s.protein);
  });
});
