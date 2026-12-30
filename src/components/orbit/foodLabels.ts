import type { Food, Serving } from "../../data/foodTypes";
import { msg, t } from "../../i18n";
import { databaseName } from "../FoodSourceLine";
import { findUniversalUnit, GRAMS_UNIT_VALUE } from "../../lib/portionUnits";
import { readServing } from "../../lib/servingReader";

/** Where a food comes from, in a word or two, for the quiet line under its name. The full source is at the end of the
 *  food detail. */
export function shortSource(food: Food): string {
  if (food.customMeal) return t("Custom meal");
  if (food.custom) return t("Custom food");
  const { label } = databaseName(food);
  if (label === "Open Food Facts") return label;
  return label === "USDA branded" ? food.brand?.trim() || label : t("Generic");
}

const UNIT_NAMES: Record<string, string> = {
  [GRAMS_UNIT_VALUE]: msg("Grams"),
  "__unit:oz__": msg("Ounces"),
  "__unit:lb__": msg("Pounds"),
  "__unit:ml__": msg("Milliliters"),
  "__unit:fl_oz__": msg("Fluid ounces"),
  "__unit:tsp__": msg("Teaspoons"),
  "__unit:tbsp__": msg("Tablespoons"),
  "__unit:cup__": msg("Cups"),
};

/** The food's own serving as the picker writes it: "2 tortillas" and "40 g". A label that is only a weight is "1 serving".
 *  The stored label itself never changes. */
export function servingText(serving: Serving): { name: string; weight: string } {
  const { name, weight } = readServing(serving.label, serving.grams);
  const round = serving.grams >= 10 ? Math.round(serving.grams) : serving.grams >= 1 ? Math.round(serving.grams * 10) / 10 : Number(serving.grams.toPrecision(2));
  const poured = weight?.volume && Math.abs(weight.amount - serving.grams) <= serving.grams * 0.005 && (weight.printed || /^\S+(?: \S+)? (?:fl oz|pints?|quarts?|gallons?)\b/.test(name));
  return { name: !name || /^1 serving$/i.test(name) ? t("1 serving") : name, weight: poured ? `${round} mL` : `${round} g` };
}

/** "Grams", "Cups", or the food's own serving ("1 medium"), for a unit picker value. */
export function unitName(pickerValue: string): string {
  const name = UNIT_NAMES[findUniversalUnit(pickerValue)?.id ?? pickerValue];
  return name ? t(name) : pickerValue;
}
