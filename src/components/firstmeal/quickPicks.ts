import type { MealSlot } from "../../lib/nutrition";
import { mealMoment } from "../../lib/mikeMealMoment";
import { WHEEL_FOODS, type WheelGlyph } from "./foodWheelData";

/** One-tap first-meal foods, per meal slot. They are the foods Mike already
 *  draws (the welcome wheel's illustrated glyphs), so the picks are Mike's own
 *  pictures, not stock tiles; each logs that food's first listed serving. */
const PICKS: Record<MealSlot, readonly WheelGlyph[]> = {
  breakfast: ["egg", "banana", "strawberry", "orange"],
  lunch: ["avocado", "egg", "broccoli", "orange"],
  dinner: ["sweetPotato", "broccoli", "avocado", "egg"],
  snacks: ["almonds", "banana", "strawberry", "orange"],
};

export interface QuickPick {
  foodId: string;
  glyph: WheelGlyph;
  name: string;
}

export function quickPicksFor(meal: MealSlot): QuickPick[] {
  return PICKS[meal].flatMap((glyph) => {
    const food = WHEEL_FOODS.find((entry) => entry.glyph === glyph);
    return food ? [{ foodId: food.foodId, glyph, name: food.name }] : [];
  });
}

/** The meal slot a first log should land in right now, so nobody has to pick one. */
export function mealSlotForNow(now?: Date): MealSlot {
  return mealMoment(now).slot;
}
