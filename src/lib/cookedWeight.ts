/** Cooked (yield) weight for custom foods and saved meals. Pure maths, no React.
 *
 *  Food: the amounts typed are for the serving as entered (400 g raw). With a cooked weight (300 g) those same amounts
 *  now weigh 300 g, so the saved record's serving weight IS the cooked weight and every consumer scales correctly.
 *  `uncookedServing` remembers what was typed, for the form and for public submissions (which stay label-true).
 *
 *  Meal: a logged portion is `portion cooked weight / total cooked weight` of every ingredient. */

import { CUSTOM_FOOD_UNITS } from "./portionUnits";
import type { CustomFood } from "./storage";

export type CookedUnit = "g" | "oz";

export interface CookedWeight {
  /** As typed, in `unit`. */
  amount: number;
  unit: CookedUnit;
  grams: number;
}

export type UncookedServing = NonNullable<CustomFood["uncookedServing"]>;

/** A portion of at most this many times the cooked weight, the same reach the servings field has (0.01 servings). */
export const MAX_PORTION_MULTIPLE = 100;

const round2 = (value: number) => Math.round(value * 100) / 100;

const gramsPerCookedUnit = (unit: CookedUnit) => CUSTOM_FOOD_UNITS.find((u) => u.id === unit)!.gramsPerUnit;

export function isCookedUnit(unit: unknown): unit is CookedUnit {
  return unit === "g" || unit === "oz";
}

/** Typed text to a number: "1,5" reads as 1.5. NaN for blank. */
function typedNumber(text: string): number {
  return text.trim() ? Number(text.trim().replace(",", ".")) : NaN;
}

/** The typed cooked weight, or null when blank or unusable (see cookedWeightInvalid). */
export function parseCookedWeight(text: string | undefined, unit: string | undefined = "g"): CookedWeight | null {
  const amount = round2(typedNumber(text ?? ""));
  if (!isCookedUnit(unit) || !Number.isFinite(amount) || amount <= 0) return null;
  const grams = round2(amount * gramsPerCookedUnit(unit));
  return grams > 0 && Number.isFinite(grams) ? { amount, unit, grams } : null;
}

/** Something is typed and it is not a usable weight. Blank is simply "no cooked weight". */
export function cookedWeightInvalid(text: string | undefined, unit: string | undefined = "g"): boolean {
  return Boolean(text?.trim()) && !parseCookedWeight(text, unit);
}

/** A stored gram weight back in its own unit, as the field shows it. */
export function cookedAmountFromGrams(grams: number, unit: CookedUnit): number {
  return round2(grams / gramsPerCookedUnit(unit));
}

/** What one serving weighs: the cooked weight when given, else the serving as entered. */
export function effectiveServingGrams(enteredGrams: number, cooked: CookedWeight | null): number {
  return cooked ? cooked.grams : enteredGrams;
}

/** The portion a meal of `servings` starts with, in the cooked weight's unit. */
export function defaultPortion(cookedAmount: number, servings: number): number {
  return round2(cookedAmount / servings);
}

/** A typed portion in the cooked weight's unit, or null when unusable. */
export function parsePortion(text: string, cookedAmount: number): number | null {
  const amount = round2(typedNumber(text));
  if (!Number.isFinite(amount) || amount <= 0 || amount > cookedAmount * MAX_PORTION_MULTIPLE) return null;
  return amount;
}

/** The part of a meal that is eaten, kept as a fraction so no rounding creeps in. */
export interface Share {
  eaten: number;
  whole: number;
}

/** A typed portion of the cooked weight; without one (or without a cooked weight) it is one of `servings`. */
export function recipeShare(servings: number, cookedAmount: number | null, portion: number | null): Share {
  return cookedAmount !== null && portion !== null ? { eaten: portion, whole: cookedAmount } : { eaten: 1, whole: servings };
}

export function takeShare(value: number, share: Share): number {
  return (value * share.eaten) / share.whole;
}

/** A stored or synced `uncookedServing`, or undefined when it is not one. */
export function sanitizeUncookedServing(value: unknown): UncookedServing | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { amount, unitId, grams } = value as Partial<UncookedServing>;
  const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  return positive(amount) && positive(grams) && CUSTOM_FOOD_UNITS.some((u) => u.id === unitId)
    ? { amount, unitId: unitId!, grams }
    : undefined;
}

/** The serving the label states. Anything leaving the device for a public database uses this, never the cooked weight. */
export function labelServingOf(food: CustomFood): Pick<CustomFood, "servingGrams" | "servingLabel"> {
  const typed = sanitizeUncookedServing(food.uncookedServing);
  if (!typed) return { servingGrams: food.servingGrams, servingLabel: food.servingLabel };
  const unit = CUSTOM_FOOD_UNITS.find((u) => u.id === typed.unitId)!;
  return { servingGrams: typed.grams, servingLabel: `${typed.amount} ${unit.shortLabel}` };
}
