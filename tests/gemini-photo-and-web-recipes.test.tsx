import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Food } from "../src/data/foodTypes";
import { FOODS } from "../src/data/foods";
import { lineCalories, matchPhotoItems } from "../src/lib/geminiVision";
import { calculateRecipeNutrition, toOnlineRecipe, type VerifiedRecipePayload } from "../src/lib/webRecipes";
import { PhotoMealReview } from "../src/components/PhotoMealReview";

const foods = FOODS as Food[];

const BASE: VerifiedRecipePayload = {
  id: "web-abc",
  title: "Honey Garlic Salmon",
  url: "https://recipes.example.com/salmon",
  sourceName: "recipes.example.com",
  servings: 4,
  prepMinutes: 25,
  ingredients: ["4 salmon fillets", "2 tbsp honey"],
  steps: ["Bake."],
  rating: 4.8,
  ratingCount: 1520,
  nutritionBasis: "published",
  nutrition: { calories: 412, proteinGrams: 34, carbGrams: 18, fatGrams: 22, fiberGrams: 1 },
};

describe("verified web recipes", () => {
  it("keeps the page's own per-serving numbers and rating", () => {
    expect(toOnlineRecipe(BASE, "dinner", null)).toMatchObject({
      kind: "online",
      nutritionBasis: "published",
      estimatedCalories: 412,
      proteinGrams: 34,
      carbGrams: 18,
      fatGrams: 22,
      rating: 4.8,
      ratingCount: 1520,
      servings: 4,
      mealSlots: ["dinner"],
      sourceUrl: "https://recipes.example.com/salmon",
    });
  });

  it("calculates per-serving nutrition from USDA when the page publishes none", () => {
    const banana = foods.find((food) => /^banana/i.test(food.name))!;
    const recipe = toOnlineRecipe(
      { ...BASE, nutritionBasis: "calculate", nutrition: undefined, servings: 2, ingredientGrams: [{ food: banana.name, grams: 240 }, { food: "salt", grams: 0 }] },
      "snacks",
      foods,
    )!;
    const expected = ((banana.per100g.energy ?? 0) * 240) / 100 / 2;
    expect(recipe.nutritionBasis).toBe("calculated");
    expect(recipe.estimatedCalories).toBe(Math.round(expected));
  });

  it("drops a calculated recipe when a meaningful ingredient has no USDA match", () => {
    expect(calculateRecipeNutrition([{ food: "zzqx unobtainium paste", grams: 200 }], 2, foods)).toBeNull();
    // A pinch of something unknown does not sink the recipe.
    const banana = foods.find((food) => /^banana/i.test(food.name))!;
    expect(calculateRecipeNutrition([{ food: banana.name, grams: 100 }, { food: "zzqx spice", grams: 2 }], 1, foods)).not.toBeNull();
  });
});

describe("Gemini photo scan lines", () => {
  it("matches each item to USDA, leaving unsure or unmatched lines unticked", () => {
    const lines = matchPhotoItems([
      { name: "banana, raw", grams: 118, preparation: "", confidence: 0.95 },
      { name: "spinach, raw", grams: 30, preparation: "", confidence: 0.2 },
      { name: "zzqx unobtainium paste", grams: 40, preparation: "", confidence: 0.9 },
    ], foods);
    expect(lines.map((line) => [line.food != null, line.include])).toEqual([[true, true], [true, false], [false, false]]);
    expect(lineCalories(lines[0]!)).toBeGreaterThan(0);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("logs only the ticked, matched lines", () => {
    const lines = matchPhotoItems([
      { name: "banana, raw", grams: 118, preparation: "", confidence: 0.95 },
      { name: "spinach, raw", grams: 30, preparation: "", confidence: 0.2 },
    ], foods);
    const onLog = vi.fn();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(createElement(PhotoMealReview, {
        lines, mealLabel: "Lunch", photoUrl: null, onChange: vi.fn(), onLog, onPickManually: vi.fn(),
      }));
    });
    expect(host.textContent).toContain("Here’s what I see");
    const log = host.querySelector<HTMLButtonElement>(".photo-review-log")!;
    expect(log.textContent).toMatch(/^Log 1 item to Lunch · \d+ kcal$/);
    act(() => log.click());
    expect(onLog).toHaveBeenCalledWith([expect.objectContaining({ grams: 118 })]);
    act(() => root.unmount());
  });

  it("shows each recognized food's estimated grams as text, with no amount editor", () => {
    const initial = matchPhotoItems([
      { name: "banana, raw", grams: 118, preparation: "", confidence: 0.95 },
      { name: "spinach, raw", grams: 30, preparation: "", confidence: 0.95 },
    ], foods);
    const onLog = vi.fn();
    function Review() {
      const [lines, setLines] = useState(initial);
      return createElement(PhotoMealReview, {
        lines, mealLabel: "Lunch", photoUrl: null, onChange: setLines, onLog, onPickManually: vi.fn(),
      });
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(Review)));
    // No ruler or slider: each row states its estimate as text.
    expect(host.querySelector('input[role="spinbutton"]')).toBeNull();
    const grams = [...host.querySelectorAll<HTMLElement>('[data-testid="photo-review-grams"]')];
    expect(grams.map((node) => node.textContent)).toEqual(["~118 g", "~30 g"]);
    act(() => host.querySelector<HTMLButtonElement>(".photo-review-log")!.click());
    expect(onLog).toHaveBeenCalledWith([
      expect.objectContaining({ grams: 118 }),
      expect.objectContaining({ grams: 30 }),
    ]);
    act(() => root.unmount());
  });
});
