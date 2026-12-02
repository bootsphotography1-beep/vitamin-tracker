import type { MealSlot } from "../lib/nutrition";

/** Meal-role plausibility for the verified 28-food catalogue.
 *
 *  Versioned data, derived ONLY from the catalogue rows themselves (name,
 *  qualifier and the explicit preference tags). It contains:
 *   - no allergen inference (a missing tag is unknown, never "free"),
 *   - no "typical mealtime" data from outside the catalogue,
 *   - no nutrient-timing information.
 *
 *  A food that is not plausible for a meal is simply never offered for it. */

export const MEAL_ROLE_VERSION = "bloom-meal-roles-1.0.0";

const BREAKFAST = [
  "usda-173904", // Rolled oats, dry
  "usda-173905", // Oatmeal, cooked with water
  "usda-168872", // Oat bran, raw
  "usda-172688", // Whole-wheat bread
  "usda-170872", // Milk, low-fat 1%
  "usda-170886", // Plain yogurt
  "usda-173424", // Egg, hard-boiled
  "usda-173944", // Banana
  "usda-167762", // Strawberries, raw
  "usda-172470", // Peanut butter, smooth
  "usda-171688", // Apple, with skin
  "usda-169097", // Orange
];

const LUNCH = [
  "usda-169704", // Brown rice, cooked
  "usda-172421", // Lentils, cooked
  "usda-173735", // Black beans, cooked
  "usda-173757", // Chickpeas, cooked
  "usda-171477", // Chicken breast, roasted
  "usda-171986", // Light tuna, canned in water
  "usda-172475", // Tofu, firm
  "usda-172688", // Whole-wheat bread
  "usda-168462", // Spinach, raw
  "usda-169967", // Broccoli, cooked
  "usda-170393", // Carrots, raw
  "usda-171688", // Apple, with skin
  "usda-169097", // Orange
  "usda-170567", // Almonds
  "usda-168483", // Sweet potato, baked
  "usda-170093", // Potato, baked with skin
  "usda-171705", // Avocado, raw
];

const DINNER = [
  "usda-169704", // Brown rice, cooked
  "usda-172421", // Lentils, cooked
  "usda-173735", // Black beans, cooked
  "usda-173757", // Chickpeas, cooked
  "usda-171477", // Chicken breast, roasted
  "usda-171986", // Light tuna, canned in water
  "usda-172475", // Tofu, firm
  "usda-169967", // Broccoli, cooked
  "usda-168462", // Spinach, raw
  "usda-168483", // Sweet potato, baked
  "usda-170093", // Potato, baked with skin
  "usda-171705", // Avocado, raw
];

const SNACKS = [
  "usda-170886", // Plain yogurt
  "usda-170872", // Milk, low-fat 1%
  "usda-173414", // Cheddar cheese
  "usda-171688", // Apple, with skin
  "usda-169097", // Orange
  "usda-167762", // Strawberries, raw
  "usda-170393", // Carrots, raw
  "usda-170567", // Almonds
  "usda-172470", // Peanut butter, smooth
  "usda-170562", // Sunflower seed kernels
  "usda-173944", // Banana
];

/** foodId → the meals it is plausible for. */
export const MEAL_ROLES: Record<string, MealSlot[]> = {
  "usda-173904": ["breakfast"],
  "usda-173905": ["breakfast"],
  "usda-168872": ["breakfast"],
  "usda-172688": ["breakfast", "lunch"],
  "usda-170872": ["breakfast", "snacks"],
  "usda-170886": ["breakfast", "snacks"],
  "usda-173424": ["breakfast"],
  "usda-173944": ["breakfast", "snacks"],
  "usda-167762": ["breakfast", "snacks"],
  "usda-172470": ["breakfast", "snacks"],
  "usda-171688": ["breakfast", "lunch", "snacks"],
  "usda-169097": ["breakfast", "lunch", "snacks"],
  "usda-169704": ["lunch", "dinner"],
  "usda-172421": ["lunch", "dinner"],
  "usda-173735": ["lunch", "dinner"],
  "usda-173757": ["lunch", "dinner"],
  "usda-171477": ["lunch", "dinner"],
  "usda-171986": ["lunch", "dinner"],
  "usda-172475": ["lunch", "dinner"],
  "usda-168462": ["lunch", "dinner"],
  "usda-169967": ["lunch", "dinner"],
  "usda-170393": ["lunch", "snacks"],
  "usda-170567": ["lunch", "snacks"],
  "usda-168483": ["lunch", "dinner"],
  "usda-170093": ["lunch", "dinner"],
  "usda-171705": ["lunch", "dinner"],
  "usda-173414": ["snacks"],
  "usda-170562": ["snacks"],
};

/** Catalogue foods plausible for a meal role, in catalogue order. */
export function foodsForRole(role: MealSlot): string[] {
  if (role === "breakfast") return [...BREAKFAST];
  if (role === "lunch") return [...LUNCH];
  if (role === "dinner") return [...DINNER];
  return [...SNACKS];
}

/** Map a user-authored meal name onto a diary meal slot.
 *
 *  The name is the user's own, so the mapping is a plain reading of it. A
 *  name that says nothing about the meal falls back to "snacks" — the same
 *  catch-all slot the diary and the portion flow already use. */
export function inferMealSlot(name: string): MealSlot {
  const n = name.trim().toLowerCase();
  if (/breakfast|brunch|morning/.test(n)) return "breakfast";
  if (/snack|nibble|bite/.test(n)) return "snacks";
  if (/lunch|noon|midday/.test(n)) return "lunch";
  if (/dinner|supper|evening/.test(n)) return "dinner";
  return "snacks";
}
