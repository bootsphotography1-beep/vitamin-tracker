import { describe, expect, it } from "vitest";
import { classifyNoteLine } from "../src/lib/mikeNotes";
import { isLikelyFoodLogUtterance, parseFoodLogLocally, resolveVoiceFoodItems } from "../src/lib/voiceFoodLog";
import { FOODS } from "../src/data/foods";

describe("voice logging end-to-end parsing and portions", () => {
  it("keeps drinks and sides, with realistic splash portions", () => {
    const parsed = parseFoodLogLocally("two eggs, a slice of toast and a coffee with milk for breakfast");
    expect(parsed.mealSlot).toBe("breakfast");
    expect(parsed.items.map(({ query }) => query)).toEqual(["eggs", "toast", "coffee", "milk"]);
    expect(parsed.items[3].estimatedGrams).toBe(30);
  });

  it("parses glued weights and household fractions", () => {
    expect(parseFoodLogLocally("150g chicken and 200g rice").items.map((x) => [x.quantity, x.unit, x.estimatedGrams])).toEqual([[150,"g",150],[200,"g",200]]);
    expect(parseFoodLogLocally("2 tbsp peanut butter and half a banana").items.map((x) => x.query)).toEqual(["peanut butter", "banana"]);
  });

  it("routes spoken questions as questions and recognizes polite logs", () => {
    for (const q of ["how many calories are in 2 eggs?", "is coffee bad for sleep?", "can I eat toast at night?"]) {
      expect(isLikelyFoodLogUtterance(q)).toBe(false);
      expect(classifyNoteLine(q).kind).toBe("question");
    }
    expect(isLikelyFoodLogUtterance("can you log 2 eggs")).toBe(true);
  });

  it("resolves explicit grams without multiplying serving sizes", async () => {
    const chicken = FOODS.find((food) => /chicken/i.test(food.name));
    if (!chicken) return;
    const [item] = await resolveVoiceFoodItems([{ spoken:"150g chicken", query:chicken.name, quantity:150, unit:"g", estimatedGrams:150, confidence:1 }], { catalogFoods:[chicken], offlineOnly:true });
    expect(item.grams).toBe(150);
    expect(item.calories).toBeGreaterThan(0);
  });
});
