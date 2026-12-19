import type { Food } from "../data/foodTypes";

/** Every food a barcode lookup returns was already checked against the scanned code, so two hits are two records of ONE
 *  product. Rank the sources before comparing energy. Lower is better. */
export function barcodeSourceRank(food: Food): number {
  if (food.custom) return 0; // the person's own food always wins
  if (food.sharedSource === "openfoodfacts" || food.dataset === "openfoodfacts") return 4;
  if (food.dataset === "branded") return 1; // a USDA branded label: the product's own panel
  if (food.sharedSource === "usda" || food.source === "usda") return 2;
  return 3;
}

const energyOf = (food: Food): number | null => {
  const energy = food.per100g?.energy;
  return typeof energy === "number" && Number.isFinite(energy) ? energy : null;
};

/** Compare on a common weight basis. A large absolute or relative gap merits a choice. */
export const ENERGY_CONFLICT_KCAL_PER_100G = 15;
export const ENERGY_CONFLICT_RATIO = 0.2;

/** True when two foods report energy values that differ enough to be a real
 *  conflict (not label rounding). Either an absolute gap or a ratio gap. */
export function energyConflicts(a: Food, b: Food): boolean {
  const ea = energyOf(a);
  const eb = energyOf(b);
  if (ea === null || eb === null) return false;
  const diff = Math.abs(ea - eb);
  if (diff >= ENERGY_CONFLICT_KCAL_PER_100G) return true;
  const larger = Math.max(ea, eb);
  if (larger <= 0) return false;
  return diff / larger >= ENERGY_CONFLICT_RATIO;
}

export interface MergedBarcodeFoods {
  /** A single selection, or choices when saved foods or energy values differ. */
  foods: Food[];
  /** The remaining records for this barcode, best first. */
  fallbacks: Food[];
}

/** Keep distinct saved foods and conflicting energy values as choices.
 * Otherwise open one record, preferring a source that reports calories. */
export function mergeBarcodeFoods(foods: readonly Food[]): MergedBarcodeFoods {
  if (foods.length <= 1) return { foods: [...foods], fallbacks: [] };
  const own = foods.filter((food) => food.custom);
  if (own.length > 1) return { foods: own, fallbacks: foods.filter((food) => !food.custom) };
  const ranked = foods
    .map((food, index) => ({ food, index }))
    .sort((a, b) => barcodeSourceRank(a.food) - barcodeSourceRank(b.food) || a.index - b.index)
    .map(({ food }) => food);
  const best = own[0] ?? ranked.find((food) => energyOf(food) !== null) ?? ranked[0];
  const rest = ranked.filter((food) => food !== best);
  // A custom food always wins outright — the person already chose these values.
  if (best.custom) return { foods: [best], fallbacks: rest };
  // Surface sources that disagree on energy as separate choices.
  const conflicting = rest.filter((food) => energyConflicts(best, food));
  if (conflicting.length > 0) {
    return { foods: [best, ...conflicting], fallbacks: rest.filter((food) => !conflicting.includes(food)) };
  }
  return { foods: [best], fallbacks: rest };
}
