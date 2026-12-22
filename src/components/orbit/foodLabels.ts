import type { Food } from "../../data/foodTypes";
import { msg, t } from "../../i18n";
import { databaseName } from "../FoodSourceLine";
import { findUniversalUnit, GRAMS_UNIT_VALUE } from "../../lib/portionUnits";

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

/** "Grams", "Cups", or the food's own serving ("1 medium"), for a unit picker value. */
export function unitName(pickerValue: string): string {
  const name = UNIT_NAMES[findUniversalUnit(pickerValue)?.id ?? pickerValue];
  return name ? t(name) : pickerValue;
}
