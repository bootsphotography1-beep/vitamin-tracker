import type { Food } from "../data/foodTypes";
import { loggedAmountOf, type LoggedAmount } from "./loggedAmount";

/**
 * THE SWITCH for how food search compares results.
 *
 *  - "serving"  (default, the Figma behaviour): catalogue results share a comparison serving,
 *               "Results for 5.5 oz", and tapping a result opens food details at that amount and unit.
 *  - "per100g"  (the previous behaviour): every result is shown per 100 g, "Per 100 g".
 *
 * Fin has not decided yet (Dec 14 2026). Flip this one constant to change it everywhere; both paths are kept
 * working and tested (tests/inspicado-logged-units.test.tsx).
 */
export type SearchResultsBasisMode = "serving" | "per100g";
export const SEARCH_RESULTS_BASIS: SearchResultsBasisMode = "serving";

/** Weight units a search basis may use. Weight converts exactly for every food, so all rows share one basis;
 *  a volume unit would need each food's own density and could not be compared honestly across foods. */
const WEIGHT_GRAMS: Readonly<Record<string, number>> = { g: 1, oz: 28.3495, lb: 453.592 };

/** Grams of one weight unit, or null for a non-weight unit. */
export function weightUnitGrams(unit: string): number | null {
  return WEIGHT_GRAMS[unit] ?? null;
}

/** How many of the top results look for the person's own recent serving. */
const HISTORY_WINDOW = 12;

/**
 * The serving the results are compared at, or null for per 100 g.
 *
 * 1. The amount and unit the person last logged for one of the top results, when that unit is a weight
 *    (it keeps the unit they chose: "Results for 6 oz" for someone who logs ounces).
 * 2. Otherwise the top result's own first household serving, read in ounces ("container" 156 g → 5.5 oz),
 *    the everyday US weight unit. The serving is a comparison basis only; a logged food still keeps the
 *    unit it was logged in.
 * 3. Otherwise null: per 100 g.
 */
export function chooseSearchBasis(
  results: readonly Food[],
  diary: ReadonlyArray<{ foodId: string; grams: number; amount?: number; unit?: string; addedAt: number }>,
  mode: SearchResultsBasisMode = SEARCH_RESULTS_BASIS,
): LoggedAmount | null {
  if (mode !== "serving") return null;
  const candidates = results.filter((food) => !food.custom && !food.customMeal).slice(0, HISTORY_WINDOW);
  if (candidates.length === 0) return null;
  const ids = new Set(candidates.map((food) => food.id));
  let latest: { addedAt: number; logged: LoggedAmount } | null = null;
  for (const entry of diary) {
    if (!ids.has(entry.foodId)) continue;
    const logged = loggedAmountOf(entry);
    if (weightUnitGrams(logged.unit) == null) continue;
    if (!latest || entry.addedAt > latest.addedAt) latest = { addedAt: entry.addedAt, logged };
  }
  if (latest) return latest.logged;
  const top = candidates[0];
  const servingGrams = top?.servings.find((s) => Number.isFinite(s.grams) && s.grams > 0)?.grams;
  if (!servingGrams) return null;
  const oz = Math.round((servingGrams / WEIGHT_GRAMS.oz) * 10) / 10;
  return oz > 0 ? { amount: oz, unit: "oz" } : null;
}

/** Grams a result is scaled to: the basis in grams, or 100 for per 100 g (custom foods and meals keep their own serving). */
export function basisGrams(basis: LoggedAmount | null, food: Pick<Food, "custom" | "customMeal" | "servings">): number {
  if (food.custom || food.customMeal) return food.servings[0]?.grams ?? 100;
  if (!basis) return 100;
  const perUnit = weightUnitGrams(basis.unit);
  return perUnit == null ? 100 : basis.amount * perUnit;
}
