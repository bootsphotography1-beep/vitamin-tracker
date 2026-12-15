import type { NutrientId } from "../../data/nutrients";
import { scaleFood, type MealSlot } from "../../lib/nutrition";
import { rowGrams, type DraftRow, type ServingBasis } from "../../lib/firstMeal";
import { formatNumber } from "../../lib/format";
import { UNIVERSAL_SHORT_LABELS, formatLoggedAmount, formatRowAmount } from "../../lib/loggedAmount";

/** Pure copy helpers for the first-meal walkthrough. Kept out of the
 *  components so they can be unit tested without a DOM. */

export function mealTitle(meal: MealSlot): string {
  return { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks" }[meal];
}

export function mealTitleLower(meal: MealSlot): string {
  return mealTitle(meal).toLowerCase();
}

/** The meal as one thing you ate, for sentences: "your breakfast", "your
 *  snack" (never "your snacks"). The first meal is named after the time of
 *  day, so late at night and mid-afternoon it reads as a snack. */
export function mealNoun(meal: MealSlot): string {
  return meal === "snacks" ? "snack" : meal;
}

/** "85 g" for a gram basis, "5.5 oz" for a universal unit, a serving count otherwise. The amount is shown exactly
 *  as logged: a serving is never followed by a gram conversion ("1 medium", not "1 medium (118 g)").
 *
 *  A count of one is said in words, never as "1 × 1 medium"; higher counts keep the explicit "×" so "2 × Serving"
 *  is clear. */
export function portionLabel(amount: number, basis: ServingBasis): string {
  if (basis.kind === "grams") {
    return `${round(amount)} g`;
  }
  const label = basis.label.trim();
  const count = round(amount);
  if (UNIVERSAL_SHORT_LABELS.includes(label)) return formatLoggedAmount({ amount: count, unit: label });
  if (count === 1) {
    return /^\d/.test(label) ? label : `1 ${label}`;
  }
  return `${count} × ${label}`;
}

/** A gram weight reads "150 g" wherever it appears (rows, warnings, results). */
export function gramsLabel(grams: number): string {
  return `${round(grams)} g`;
}

/** The receipt's scoped REMOVAL action. The walkthrough result keeps
 *  its own "Undo meal" wording; this copy is only used from Today,
 *  where the action removes the original first meal. A batch whose
 *  current rows span meals names that wider scope instead of one meal. */
export function removeFirstMealLabel(scopedMeal: string | null): string {
  return scopedMeal ? `Remove first ${scopedMeal.toLowerCase()}` : "Remove first logged meal";
}

/** The matching success announcement after the scoped removal has happened. */
export function undoRemovalAnnouncement(
  entries: readonly { name: string; grams: number; amount?: number; unit?: string; basis?: ServingBasis }[],
): string {
  if (entries.length === 1) {
    const entry = entries[0];
    const amountText = entry.basis && entry.amount != null
      ? portionLabel(entry.amount, entry.basis)
      : formatRowAmount(entry);
    return `${entry.name} · ${amountText} was removed from today’s log.`;
  }
  return `${entries.length} foods from this save were removed from today’s log.`;
}

export function draftFoodEnergy(row: DraftRow): string {
  const kcal = scaleFood(row.food, rowGrams(row.amount, row.basis)).energy;
  return kcal == null ? "— kcal" : `${formatNumber(kcal, "kcal")} kcal`;
}

/** Short review labels — the fixed five read as a row of compact columns.
 *  The full catalog labels ("Total carbohydrates", "Total fat") stay in the
 *  detailed nutrient surfaces; only Review uses these abbreviations. */
const SHORT_NUTRIENT_LABELS: Partial<Record<NutrientId, string>> = {
  protein: "Protein",
  carbohydrates: "Carbs",
  totalFat: "Fat",
  energy: "Energy",
  fiber: "Fiber",
};

export function reviewNutrientLabel(id: NutrientId, fallback: string): string {
  return SHORT_NUTRIENT_LABELS[id] ?? fallback;
}

/** Leaving a walkthrough that already holds a draft SAVES it for later; a
 *  fresh tour with nothing to keep is simply deferred. The copy says so. */
export function deferLabel(hasDraft: boolean): string {
  return hasDraft ? "Save for later" : "Do this later";
}

export function deferMessage(hasDraft: boolean): string {
  return hasDraft ? "Draft saved for later" : "You can come back to this any time";
}

/** Result card heading. "From this snacks" is not English — snacks is the
 *  one plural meal slot, so it takes "these". */
export function fromThisMealLabel(meal: MealSlot): string {
  return meal === "snacks" ? "From these snacks" : `From this ${mealTitle(meal).toLowerCase()}`;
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
  return `${count} food${count === 1 ? "" : "s"} saved for today.`;
}

/** The chip that says which meal and day the draft belongs to. */
export function draftChip(meal: MealSlot, dateLabel: string): string {
  return `${mealTitle(meal)} · ${dateLabel}`;
}

/** The white meal chip in the food views: the meal as one thing you ate, so
 *  "Snack · Tue, Dec 8" (never the plural "Snacks"). */
export function mealChipLabel(meal: MealSlot, dateLabel: string): string {
  const noun = mealNoun(meal);
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} · ${dateLabel}`;
}
