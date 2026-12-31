import type { Food } from "../../data/foodTypes";
import { gramsForLoggedAmount, type LoggedAmount } from "../../lib/loggedAmount";
import { isLiquidFood, type StartingAmount } from "../../lib/startingAmount";
import type { SearchChip } from "./slot";

/** Protein chip: foods that get at least this share of their calories from protein. A filter, not a claim about the food. */
const PROTEIN_SHARE = 0.25;

export function keepsFood(chip: SearchChip, food: Food): boolean {
  if (chip === "my") return !food.customMeal;
  if (chip === "meals") return food.customMeal === true;
  if (chip !== "protein") return true;
  const { protein, energy } = food.per100g;
  return typeof protein === "number" && typeof energy === "number" && energy > 0 && (protein * 4) / energy >= PROTEIN_SHARE;
}

/** "105", "5.4", "0": one decimal below 100, as the pill and the rows write it. */
export function macroFigure(n: number): string {
  return String(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
}

/** The next amount for − or +. Weights and millilitres move to the next ten; servings, cups and ounces by one, with
 *  a half and a quarter below one. */
export function stepAmount(amount: number, unit: string, direction: 1 | -1): number {
  const at = Number.isFinite(amount) && amount > 0 ? amount : 0;
  if (unit === "g" || unit === "mL") {
    if (direction > 0) return Math.floor(at / 10) * 10 + 10;
    return at > 10 ? Math.ceil(at / 10) * 10 - 10 : at > 5 ? 5 : 1;
  }
  if (direction > 0) return at < 0.25 ? 0.25 : at < 0.5 ? 0.5 : at < 1 ? 1 : Math.floor(at) + 1;
  return at > 1 ? Math.ceil(at) - 1 : at > 0.5 ? 0.5 : 0.25;
}

export interface UnitChoice { unit: string; grams: number }

/** The unit the row shows, then its plain weight (or volume for a drink). The shown unit is never swapped by itself. */
export function unitChoices(food: Food, start: StartingAmount): UnitChoice[] {
  const shown = { unit: start.unit, grams: start.grams / start.amount };
  const unit = isLiquidFood(food) ? "mL" : "g";
  const grams = gramsForLoggedAmount({ amount: 1, unit }, food.servings) ?? 1;
  return start.unit === unit ? [shown] : [shown, { unit, grams }];
}

/** The same portion written in another unit, for show: the caller keeps the exact grams. Never writes a real amount as 0. */
export function convertAmount(grams: number, to: UnitChoice): number {
  const next = grams / to.grams;
  return next >= 10 ? Math.round(next) : next >= 0.1 ? Math.round(next * 100) / 100 : Number(next.toPrecision(1));
}

/** `exact` is the weight a unit swap carried over; without it the weight follows the amount. */
export function portionOf(amount: number, choice: UnitChoice, exact: number | null = null): (LoggedAmount & { grams: number }) | null {
  const grams = exact ?? amount * choice.grams;
  return Number.isFinite(grams) && grams > 0 ? { amount, unit: choice.unit, grams } : null;
}

/** "medium" for "1 medium (118 g)", "serving" for "Serving (234 g)": the stepper has the count and the row has the weight. */
export function shortUnit(symbol: string): string {
  const short = symbol.replace(/\s*\([^)]*\)\s*$/, "").replace(/^1\s+/, "").trim();
  return /^[A-Z][a-z]/.test(short) ? short.charAt(0).toLowerCase() + short.slice(1) : short || symbol;
}
