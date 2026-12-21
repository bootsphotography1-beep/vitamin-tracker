import type { Food } from "../../data/foodTypes";
import { type Portion, validGrams } from "../../lib/localMeal";
import { computeTotals } from "../../lib/nutrition";
import type { NutritionProfile } from "../../lib/nutrientReference";
import { mealCoverage } from "../firstmeal/mealCoverage";
import { t } from "../../i18n";

export interface Ingredient extends Portion {
  key: string;
  added?: boolean;
  /** A whole-meal multiplier isn't a correction to this food's usual portion. */
  historyGrams?: string;
}

export function ingredient(row: Portion, key: string): Ingredient {
  return { ...row, key, unitGrams: row.unitGrams ?? (Number(row.grams) || row.food.servings[0]?.grams || 100) };
}

/** Always scale from the last ingredient edit, never from a rounded step. */
export function scaleMeal(rows: Ingredient[], quantity: number) {
  if (quantity === 1) return rows;
  return rows.map(row => row.selected
    ? { ...row, historyGrams: row.historyGrams ?? row.grams,
        grams: String(Math.round(Math.round(Number(row.grams) * 100) * quantity) / 100) }
    : row);
}

/** Appending to a note shouldn't undo a weight edit, replacement or deletion.
 * Match by original food and amount, counting repeated identical portions. */
export function noteRows(items: Portion[], previous: Ingredient[] = [], removed: Ingredient[] = []): Ingredient[] {
  const counts = new Map<string, number>();
  const rows = previous.filter(row => row.added);
  for (const item of items) {
    const id = JSON.stringify([item.food.id, item.grams]);
    const count = counts.get(id) ?? 0;
    counts.set(id, count + 1);
    const key = id + count;
    if (removed.some(row => row.key === key)) continue;
    rows.push(previous.find(row => row.key === key) ?? ingredient(item, key));
  }
  return rows;
}

export function summarize<T extends Portion>(rows: T[], meal: string, profile?: NutritionProfile) {
  const chosen = rows.filter(row => row.selected);
  const foods = new Map<string, Food>();
  const entries = chosen.filter(row => validGrams(row.grams)).map(({ food, grams }) => {
    foods.set(food.id, food);
    return { foodId: food.id, grams: Number(grams), meal };
  });
  const { totals } = computeTotals(entries, id => foods.get(id));
  const rounded = (value: number | null) => value == null ? null : Math.round(value);
  return {
    chosen, invalid: entries.length !== chosen.length,
    partial: entries.length > 0 && !totals.energy.complete,
    nutrition: {
      calories: rounded(totals.energy.sum), protein: rounded(totals.protein.sum),
      carbs: rounded(totals.carbohydrates.sum), fiber: rounded(totals.fiber.sum),
      fat: rounded(totals.totalFat.sum),
      coverage: mealCoverage(totals, profile),
    },
  };
}

export function suggestedTitle(rows: Portion[]) {
  const names = [...new Set(rows.filter(row => row.selected).map(row => row.food.name.split(",")[0]))];
  const [first, second] = names;
  return second ? t("{first} & {second}", { first, second: second.charAt(0).toLowerCase() + second.slice(1) }) : first || t("My meal");
}
