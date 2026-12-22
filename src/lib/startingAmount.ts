import type { Food, Serving } from "../data/foodTypes";
import { iconForFood, type FoodIconId } from "./foodIconMap";
import { gramsForLoggedAmount, gramsPerUnitOf, isLoggedAmount, loggedAmountOf, type LoggedAmount } from "./loggedAmount";
import { CUSTOM_FOOD_UNITS } from "./portionUnits";

/**
 * The amount a food opens at (Fin, 2026-12-22). One rule for the search rows and the food detail, so the calories on a
 * row are always the calories the detail opens with:
 *
 *  1. Logged before: the last logged amount in the unit it was logged in. Never reset, never converted.
 *  2. The person's own custom food: the serving they typed for it.
 *  3. First time: 100 g for a solid, 100 mL for a liquid. The millilitre weight comes from the food's own cup, spoon or
 *     mL serving; without one it is 1 g/mL (portionUnits.ts).
 */
export interface StartingAmount extends LoggedAmount {
  grams: number;
  from: "logged" | "custom" | "default";
}

/** The amount a food starts at the first time it is logged, in g or mL. */
export const FIRST_AMOUNT = 100;

type LoggedRow = { foodId: string; grams: number; amount?: number; unit?: string; addedAt: number };

const LIQUID_ICONS: ReadonlySet<FoodIconId> = new Set<FoodIconId>([
  "water", "coffee", "tea", "juice", "soda", "beer", "wine", "smoothie", "milk-glass", "plant-milk",
]);
/** Drinks sold dry, frozen or thick: weighed, not poured. "Wine, dry" is still a wine. */
const NOT_POURED = /\b(?:powder(?:ed)?|mix|dehydrated|granules|grounds?|beans?|leaves|pods?|capsules?|tablets?|bars?|cand(?:y|ies)|frozen|solids|sweetened condensed|supplement)\b/i;
const DRY = /\bdry\b|\bdried\b/i;
/** Made up, or sold as a liquid: "frozen concentrate, diluted with water", "fluid, with added milk solids". */
const MADE_UP = /\bfluid\b|\bready[- ]to[- ]drink\b|\bready[- ]to[- ]feed\b|(?<!un)(?<!not )\b(?:diluted|reconstituted)\b|\bprepared with\b/i;
/** Spooned foods whose tub is measured in fluid ounces. */
const SPOONED_ICONS: ReadonlySet<FoodIconId> = new Set<FoodIconId>(["ice-cream", "yogurt-cup", "pudding"]);
const SPOONED = /\b(?:ice cream|gelato|sherbet|sorbet|mcflurry|frozen yogurt)\b/i;
/** The food's name leads with what it is: "Juice, tart cherry", "Beverages, almond milk". */
const DRINK_NAME = /^(?:juice|beverages?|soft drinks?|alcoholic beverages?)\b/i;
const POURED_SERVING = /\bfl\.?\s*oz\b|\d\s*(?:ml|mL|cl|dl|l|L)\b|\bfluid ounces?\b/;
const POURED_OIL = /^(?:oil\b|[a-z\s-]*\boil$)/i;

/** Is this food poured, so it is measured in mL? Read from its drink art and its own fluid serving; dry mixes, powders and
 *  frozen drinks are not. */
export function isLiquidFood(food: Pick<Food, "name" | "qualifier" | "servings" | "supplement">): boolean {
  if (food.supplement) return false;
  const text = `${food.name}, ${food.qualifier ?? ""}`;
  const { icon } = iconForFood(food.name);
  if (SPOONED_ICONS.has(icon) || SPOONED.test(food.name)) return false;
  const fluidServing = food.servings.some((serving) => POURED_SERVING.test(serving.label));
  if (!MADE_UP.test(text)) {
    if (NOT_POURED.test(text) || (DRY.test(text) && icon !== "wine")) return false;
    if (/\binstant\b/i.test(text) && !fluidServing) return false;
  }
  if (LIQUID_ICONS.has(icon) || DRINK_NAME.test(food.name)) return true;
  if (POURED_OIL.test(food.name.split(",")[0]!.trim())) return true;
  return fluidServing;
}

/** The person's most recent log of this food, or undefined. */
export function lastLoggedRow<T extends LoggedRow>(foodId: string, diary: readonly T[]): T | undefined {
  let latest: T | undefined;
  for (const row of diary) {
    if (row.foodId === foodId && row.grams > 0 && (!latest || row.addedAt >= latest.addedAt)) latest = row;
  }
  return latest;
}

/** The food's servings plus the unit a row was logged in when the food no longer lists it ("serving" from chat, a renamed
 *  package size), weighed by the row itself. The unit then stays pickable and is never swapped for grams. */
export function servingsWithLoggedUnit(servings: readonly Serving[], row: Omit<LoggedRow, "foodId" | "addedAt"> | undefined): Serving[] {
  if (!row || !isLoggedAmount(row) || gramsForLoggedAmount({ amount: row.amount, unit: row.unit }, servings) != null) return [...servings];
  return [...servings, { label: row.unit, grams: gramsPerUnitOf(row) }];
}

export function startingAmountFor(food: Food, diary: readonly LoggedRow[]): StartingAmount {
  const last = lastLoggedRow(food.id, diary);
  if (last) {
    const logged = loggedAmountOf(last);
    const servings = servingsWithLoggedUnit(food.servings, last);
    return { ...logged, grams: gramsForLoggedAmount(logged, servings) ?? last.grams, from: "logged" };
  }
  if (food.custom || food.customMeal) {
    const unit = CUSTOM_FOOD_UNITS.find((u) => u.id === food.customServingUnitId);
    const serving = food.servings[0];
    if (unit && food.customServingAmount) {
      return { amount: food.customServingAmount, unit: unit.shortLabel, grams: serving?.grams ?? food.customServingAmount * unit.gramsPerUnit, from: "custom" };
    }
    if (serving) return { amount: 1, unit: serving.label, grams: serving.grams, from: "custom" };
  }
  const first: LoggedAmount = { amount: FIRST_AMOUNT, unit: isLiquidFood(food) ? "ml" : "g" };
  return { ...first, grams: gramsForLoggedAmount(first, food.servings) ?? FIRST_AMOUNT, from: "default" };
}
