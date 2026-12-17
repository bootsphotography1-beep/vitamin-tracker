import type { Food } from "../data/foodTypes";

/** Every food a barcode lookup returns was already checked against the scanned code, so two hits are two records of ONE
 *  product (a USDA branded label and an Open Food Facts entry, for example), not two choices. This ranks the sources and
 *  keeps the best one; the rest stay as fallbacks. Lower is better. */
export function barcodeSourceRank(food: Food): number {
  if (food.custom) return 0; // the person's own food always wins
  if (food.sharedSource === "openfoodfacts" || food.dataset === "openfoodfacts") return 4;
  if (food.dataset === "branded") return 1; // a USDA branded label: the product's own panel
  if (food.sharedSource === "usda" || food.source === "usda") return 2;
  return 3;
}

const hasEnergy = (food: Food): boolean => {
  const energy = food.per100g?.energy;
  return typeof energy === "number" && Number.isFinite(energy);
};

export interface MergedBarcodeFoods {
  /** The one food to open (or, for several distinct own foods, those foods). */
  foods: Food[];
  /** The other hits for the same barcode, best first. Used when the first has no usable energy. */
  fallbacks: Food[];
}

/** Collapse the hits for one barcode into one food, preferring the better source and one that reports calories. The
 *  person's own foods are never merged with each other: two saved foods under one barcode stay two choices. */
export function mergeBarcodeFoods(foods: readonly Food[]): MergedBarcodeFoods {
  if (foods.length <= 1) return { foods: [...foods], fallbacks: [] };
  const own = foods.filter((food) => food.custom);
  if (own.length > 1) return { foods: own, fallbacks: foods.filter((food) => !food.custom) };
  const ranked = foods
    .map((food, index) => ({ food, index }))
    .sort((a, b) => barcodeSourceRank(a.food) - barcodeSourceRank(b.food) || a.index - b.index)
    .map(({ food }) => food);
  const best = ranked.find(hasEnergy) ?? ranked[0];
  return { foods: [best], fallbacks: ranked.filter((food) => food !== best) };
}
