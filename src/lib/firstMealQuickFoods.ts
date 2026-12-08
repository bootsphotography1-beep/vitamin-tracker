import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import type { DraftRowSnapshot, ServingBasis } from "./firstMeal";
import { mealMoment } from "./mikeMealMoment";
import type { MealSlot } from "./nutrition";

/**
 * Onboarding v2 first meal (owner-approved 2026-12-08, Figma 38:474): the meal
 * is preset from the clock and the person logs it with one tap on a common
 * food. Every tile is a curated USDA food with its own USDA serving, so the
 * calories on the tile are the calories that get logged — nothing estimated.
 */
export interface QuickFood {
  food: Food;
  /** Name on the tile: "Oatmeal", not "Oatmeal, cooked with water". */
  label: string;
  /** The USDA serving that one tap logs. */
  serving: { label: string; grams: number };
  /** Portion words for the tile: "1 medium", "1 bowl". */
  portion: string;
  /** Calories of that serving, rounded. Null when USDA reports none. */
  kcal: number | null;
}

interface QuickPick {
  id: string;
  label: string;
  portion: string;
  /** Index into the food's USDA servings. */
  serving?: number;
}

const PICKS: Record<MealSlot, QuickPick[]> = {
  breakfast: [
    { id: "usda-173905", label: "Oatmeal", portion: "1 bowl" },
    { id: "usda-173944", label: "Banana", portion: "1 medium" },
    { id: "usda-170886", label: "Plain yogurt", portion: "170 g" },
    { id: "usda-173424", label: "Boiled egg", portion: "1 large" },
    { id: "usda-172688", label: "Whole-wheat toast", portion: "1 slice" },
    { id: "usda-167762", label: "Strawberries", portion: "1 cup" },
  ],
  lunch: [
    { id: "usda-171477", label: "Chicken breast", portion: "3 oz" },
    { id: "usda-169704", label: "Brown rice", portion: "1 cup" },
    { id: "usda-172421", label: "Lentils", portion: "½ cup" },
    { id: "usda-171986", label: "Tuna", portion: "3 oz" },
    { id: "usda-171705", label: "Avocado", portion: "½ avocado" },
    { id: "usda-171688", label: "Apple", portion: "1 medium" },
  ],
  dinner: [
    { id: "usda-171477", label: "Chicken breast", portion: "3 oz" },
    { id: "usda-169704", label: "Brown rice", portion: "1 cup" },
    { id: "usda-169967", label: "Broccoli", portion: "½ cup" },
    { id: "usda-168483", label: "Sweet potato", portion: "1 medium" },
    { id: "usda-173735", label: "Black beans", portion: "½ cup" },
    { id: "usda-172475", label: "Tofu", portion: "½ cup" },
  ],
  snacks: [
    { id: "usda-171688", label: "Apple", portion: "1 medium" },
    { id: "usda-173944", label: "Banana", portion: "1 medium" },
    { id: "usda-170567", label: "Almonds", portion: "1 handful" },
    { id: "usda-170886", label: "Plain yogurt", portion: "170 g" },
    { id: "usda-172470", label: "Peanut butter", portion: "2 tbsp" },
    { id: "usda-170393", label: "Carrots", portion: "1 medium" },
  ],
};

/** The six one-tap foods for a meal, in tile order. A pick whose food or
 *  serving is missing from the catalogue is left out, never invented. */
export function quickFoodsFor(meal: MealSlot, foods: readonly Food[] = FOODS): QuickFood[] {
  const byId = new Map(foods.map((food) => [food.id, food]));
  return PICKS[meal].flatMap((pick) => {
    const food = byId.get(pick.id);
    const serving = food?.servings?.[pick.serving ?? 0];
    if (!food || !serving || !(serving.grams > 0)) return [];
    const per100 = food.per100g.energy;
    return [{
      food,
      label: pick.label,
      serving: { label: serving.label, grams: serving.grams },
      portion: pick.portion,
      kcal: per100 == null ? null : Math.round((per100 * serving.grams) / 100),
    }];
  });
}

/** The draft row one tap adds: one USDA serving of the food. */
export function quickFoodRow(pick: QuickFood): { amount: number; basis: ServingBasis; food: DraftRowSnapshot } {
  return {
    amount: 1,
    basis: { kind: "serving", label: pick.serving.label, grams: pick.serving.grams },
    food: { foodId: pick.food.id, name: pick.food.name, qualifier: pick.food.qualifier, per100g: { ...pick.food.per100g } },
  };
}

/** The meal the clock suggests: the same windows Mike uses for meal ideas
 *  (breakfast until 10:30, lunch until 14:30, snack until 17:00, dinner until
 *  20:30, then a late snack). */
export function presetMealFor(now: Date = new Date()): MealSlot {
  return mealMoment(now).slot;
}

/** "8:12 am" in the person's locale style used across Mike. */
export function clockLabel(now: Date = new Date()): string {
  return mealMoment(now).clock;
}
