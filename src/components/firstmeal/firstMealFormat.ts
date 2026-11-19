import type { MealSlot } from "../../lib/nutrition";
import type { ServingBasis } from "../../lib/firstMeal";

/** Pure copy helpers for the first-meal walkthrough. Kept out of the
 *  components so they can be unit tested without a DOM. */

export function mealTitle(meal: MealSlot): string {
  return { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks" }[meal];
}

export function mealTitleLower(meal: MealSlot): string {
  return mealTitle(meal).toLowerCase();
}

/** "85 g" for a gram basis, "1 × Serving (85 g)" for a serving count. */
export function portionLabel(amount: number, basis: ServingBasis): string {
  if (basis.kind === "grams") {
    return `${round(amount)} g`;
  }
  return `${round(amount)} × ${basis.label} (${round(basis.grams)} g)`;
}

/** The gram weight a row contributes, whatever basis it uses. */
export function portionGrams(amount: number, basis: ServingBasis): number {
  return basis.kind === "grams" ? amount : amount * basis.grams;
}

export function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/** "3 foods saved to your diary." — never a fabricated count. */
export function savedCountLabel(count: number): string {
  return `${count} food${count === 1 ? "" : "s"} saved to your diary.`;
}

/** The chip that says which meal and day the draft belongs to. */
export function draftChip(meal: MealSlot, dateLabel: string): string {
  return `${mealTitle(meal)} · ${dateLabel}`;
}
