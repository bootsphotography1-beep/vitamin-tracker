import type { Food } from "../../data/foodTypes";
import type { NutrientId } from "../../data/nutrients";
import { computeTotals, type DiaryEntryLike } from "../../lib/nutrition";
import type { NutritionProfile } from "../../lib/nutrientReference";
import { SCORE_NUTRIENT_IDS } from "../diaryNutrientPreviewModel";
import { buildProgressRow } from "../nutrientProgressModel";
import { earnReaches } from "./evaluateCompletion";

/**
 * Entries carry no supplement flag, so a food counts as a supplement when its own name says so. This is a name
 * heuristic, kept in one place; a real flag on the food would replace it without touching the cap itself.
 */
const SUPPLEMENT_NAME = /\b(supplements?|multi-?vitamins?|gummies|softgels?|capsules?|tablets?|chewables?|vitamin [a-z0-9]{1,3} (?:pills?|drops?))\b/i;

export function isSupplementFood(food: Pick<Food, "name" | "description"> | undefined): boolean {
  if (!food) return false;
  return SUPPLEMENT_NAME.test(`${food.name} ${food.description ?? ""}`);
}

/** Nutrients that reach 100% for EARNING: food counts fully, supplements at most half of the target. */
export function computeEarnCovered(
  entries: DiaryEntryLike[],
  getFood: (id: string) => Food | undefined,
  profile: NutritionProfile,
): Set<NutrientId> {
  const foodEntries = entries.filter((e) => !isSupplementFood(getFood(e.foodId)));
  const suppEntries = entries.filter((e) => isSupplementFood(getFood(e.foodId)));
  const food = computeTotals(foodEntries, getFood).totals;
  const supp = suppEntries.length ? computeTotals(suppEntries, getFood).totals : null;
  const out = new Set<NutrientId>();
  for (const id of SCORE_NUTRIENT_IDS) {
    const f = buildProgressRow(id, food[id], profile).percent;
    const s = supp ? buildProgressRow(id, supp[id], profile).percent : null;
    if (earnReaches(f == null ? null : f / 100, s == null ? null : s / 100)) out.add(id);
  }
  return out;
}
