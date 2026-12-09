import type { MealSlot } from "../../lib/nutrition";
import { mealMoment } from "../../lib/mikeMealMoment";

/** The meal slot a first log should land in right now. */
export function mealSlotForNow(now?: Date): MealSlot {
  return mealMoment(now).slot;
}
