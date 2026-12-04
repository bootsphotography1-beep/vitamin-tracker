/** The diary slot a scheduled meal maps onto. The meal check-in reminders (mealCheckInNotifications.ts) are the only
 *  consumer. The meal-context resolver, its prompt copy and its aliases had no UI consumer and were removed. */
import type { MealSlot } from "./nutrition";

/** Stable default meal ids that map onto diary slots. */
const STABLE_SLOT_BY_ID: Record<string, MealSlot> = {
  "meal-breakfast": "breakfast",
  "meal-lunch": "lunch",
  "meal-dinner": "dinner",
};

/** Exact canonical slot names (case-insensitive). No partial matching: a
 *  vague name like "Brunch" is a custom meal, never a guessed slot. */
const CANONICAL_SLOT_BY_NAME: Record<string, MealSlot> = {
  breakfast: "breakfast",
  lunch: "lunch",
  dinner: "dinner",
  snacks: "snacks",
};

/** The slot a scheduled meal maps onto, or null for a custom meal. */
export function slotForScheduledMeal(meal: { id: string; name: string }): MealSlot | null {
  if (STABLE_SLOT_BY_ID[meal.id]) return STABLE_SLOT_BY_ID[meal.id];
  const name = meal.name.trim().toLowerCase();
  return CANONICAL_SLOT_BY_NAME[name] ?? null;
}
