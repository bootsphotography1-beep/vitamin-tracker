import { servingDisplayLabel } from "./servingQuantity";
import type { Food, Serving } from "../data/foodTypes";
import { iconForFood, type FoodIconId } from "./foodIconMap";
import { GRAMS_UNIT, gramsForLoggedAmount, gramsPerUnitOf, isLoggedAmount, loggedAmountOf, UNIVERSAL_SHORT_LABELS, type LoggedAmount } from "./loggedAmount";
import { findUniversalUnit } from "./portionUnits";

/**
 * The amount a food opens at (Fin, 2026-12-22 and 2026-12-23). One rule for the search rows and the food detail, so the calories on a
 * row are always the calories the detail opens with:
 *
 *  1. Logged before: the last logged amount in the unit it was logged in. The one exception is a log in plain grams that
 *     weighs exactly one package serving: it opens as that serving, with the same nutrition.
 *  2. First time: one package serving (the label's, USDA's, or the one typed for a custom food).
 *  3. No package serving: 100 g.
 */
export interface StartingAmount extends LoggedAmount {
  grams: number;
  from: "logged" | "package" | "default";
}

/** The amount a food without a package serving starts at, in grams. */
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
export function servingsWithLoggedUnit(servings: readonly Serving[], row: Omit<LoggedRow, "foodId" | "addedAt"> & { foodId?: string } | undefined): Serving[] {
  if (!row || !isLoggedAmount(row)) return [...servings];
  const logged = loggedAmountOf(row);
  if (gramsForLoggedAmount(logged, servings) != null) return [...servings];
  return [...servings, { label: logged.unit, grams: gramsPerUnitOf(row) }];
}

const BARE_WEIGHT = /^\d+(?:[.,]\d+)?\s*(?:g|gr|gms?|grams?|ml|millilit(?:er|re)s?)\.?$/i;
const WEIGHT_NOTE = /\s*\(\s*\d+(?:[.,]\d+)?\s*(g|gr|gms?|grams?|ml|millilit(?:er|re)s?)\.?\s*\)/gi;

/** A serving label without its weight: "2 tortillas (40 g)" is "2 tortillas", and "40 g" on its own is "". `volume` says
 *  the weight was written in millilitres. */
export function servingLabelParts(label: string): { name: string; volume: boolean } {
  label = servingDisplayLabel(label);
  const notes = [...label.matchAll(WEIGHT_NOTE)].map((match) => match[1]!);
  const name = label.replace(WEIGHT_NOTE, "").replace(/\s+/g, " ").trim();
  const bare = !name || BARE_WEIGHT.test(name);
  const units = notes.length > 0 ? notes : bare ? [name.replace(/[\d.,\s]/g, "")] : [];
  return { name: bare ? "" : name, volume: units.length > 0 && units.every((unit) => /^m/i.test(unit)) };
}

/** A serving that belongs to this food, not the "100 g" every record carries or a unit the picker always lists. */
export function isPackageServing(serving: Serving): boolean {
  if (!(serving.grams > 0) || serving.label === GRAMS_UNIT || findUniversalUnit(serving.label) || UNIVERSAL_SHORT_LABELS.includes(serving.label)) return false;
  return serving.grams !== 100 || servingLabelParts(serving.label).name !== "";
}

/** One package serving of this food, or null when its record has none. */
function packageAmountFor(food: Pick<Food, "servings">): StartingAmount | null {
  const serving = food.servings.find(isPackageServing);
  return serving ? { amount: 1, unit: serving.label, grams: serving.grams, from: "package" } : null;
}

/** Plain grams that weigh exactly one package serving, as that serving; null for any other weight. */
export function gramsAsPackageServing(food: Pick<Food, "servings">, grams: number): StartingAmount | null {
  const serving = packageAmountFor(food);
  return serving && Math.abs(serving.grams - grams) < 0.01 ? serving : null;
}

export function startingAmountFor(food: Food, diary: readonly LoggedRow[]): StartingAmount {
  const last = lastLoggedRow(food.id, diary);
  if (last) {
    const logged = loggedAmountOf(last);
    const asServing = logged.unit === GRAMS_UNIT ? gramsAsPackageServing(food, last.grams) : null;
    if (asServing) return asServing;
    const servings = servingsWithLoggedUnit(food.servings, last);
    return { ...logged, grams: gramsForLoggedAmount(logged, servings) ?? last.grams, from: "logged" };
  }
  return packageAmountFor(food) ?? { amount: FIRST_AMOUNT, unit: GRAMS_UNIT, grams: FIRST_AMOUNT, from: "default" };
}
