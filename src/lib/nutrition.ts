import { foodEnergy } from "../../supabase/functions/_shared/foodEnergy";
import { t } from "../i18n";
import type { Food } from "../data/foodTypes";
import { NUTRIENTS, NUTRIENT_MAP, type NutrientId, type Unit } from "../data/nutrients";
import { isValidKey } from "./dates";

/** Scale a food's per-100g nutrients to an arbitrary gram amount.
 *  Estimate missing energy before scaling. Other unknown nutrients stay null.
 *  Non-finite or non-positive grams yield all-unknown (never a partial guess). */
export function scaleFood(food: Pick<Food, "per100g"> & Partial<Pick<Food, "name" | "ingredients">>, grams: number): Record<NutrientId, number | null> {
  const out = {} as Record<NutrientId, number | null>;
  const valid = Number.isFinite(grams) && grams > 0;
  for (const n of NUTRIENTS) {
    const reported = food.per100g[n.id];
    const v = n.id === "energy" && (reported == null || !Number.isFinite(reported) || reported < 0)
      ? foodEnergy(food.per100g, food.name, food.ingredients) : reported;
    out[n.id] = valid && typeof v === "number" ? round(v * (grams / 100), 2) : null;
  }
  return out;
}

export function round(v: number, dp: number): number {
  const f = Math.pow(10, dp);
  return Math.round(v * f) / f;
}

export interface NutrientTotal {
  id: NutrientId;
  label: string;
  unit: Unit;
  /** Sum of known contributions, or null when nothing is known. */
  sum: number | null;
  /** true when every logged entry contributed a known value for this nutrient. */
  complete: boolean;
}

export interface DayTotals {
  entries: DiaryEntryLike[];
  kcal: number | null;
  totals: Record<NutrientId, NutrientTotal>;
}

export interface DiaryEntryLike {
  foodId: string;
  grams: number;
  /** A default meal id or a lowercase uuid (see MealId in diaryMeals.ts). */
  meal: string;
}

export type MealSlot = "breakfast" | "lunch" | "dinner" | "snacks";

export const MEALS: { id: MealSlot; label: string }[] = [
  { id: "breakfast", get label() { return t("Breakfast"); } },
  { id: "lunch", get label() { return t("Lunch"); } },
  { id: "dinner", get label() { return t("Dinner"); } },
  { id: "snacks", get label() { return t("Snacks"); } },
];

/** Totals across a set of entries. Totals may be partial sums when some
 *  entries report unknown values for a nutrient; `complete` says whether the
 *  sum covers every entry (so callers can show "partial data" honestly). */
export function computeTotals(
  entries: DiaryEntryLike[],
  getFood: (id: string) => Food | undefined,
): DayTotals {
  const scaled = entries
    .map((e) => {
      const food = getFood(e.foodId);
      return food ? scaleFood(food, e.grams) : null;
    })
    .filter((s): s is Record<NutrientId, number | null> => s !== null);

  const totals = {} as Record<NutrientId, NutrientTotal>;
  for (const n of NUTRIENTS) {
    const known = scaled.map((s) => s[n.id]).filter((v): v is number => v !== null);
    // unknown food lookups also break completeness
    const complete = scaled.length === entries.length && known.length === scaled.length;
    const sum = known.length > 0 ? round(known.reduce((a, b) => a + b, 0), 2) : null;
    totals[n.id] = { id: n.id, label: n.label, unit: n.unit, sum, complete };
  }
  return { entries, kcal: totals.energy.sum, totals };
}

/** Calculate totals once per logged calendar day for trend and range views. */
export function buildDiaryHistory(
  diary: readonly (DiaryEntryLike & { date: string })[],
  getFood: (id: string) => Food | undefined,
  throughDate: string,
) {
  const days = new Map<string, DiaryEntryLike[]>();
  for (const entry of diary) {
    if (!isValidKey(entry.date) || entry.date > throughDate) continue;
    const entries = days.get(entry.date) ?? [];
    entries.push(entry);
    days.set(entry.date, entries);
  }
  return new Map([...days].sort(([a], [b]) => a.localeCompare(b)).map(
    ([date, entries]) => [date, computeTotals(entries, getFood).totals] as const,
  ));
}

/** Percent of the general FDA Daily Value. Returns null when there is no DV
 *  or the sum is unknown. Never used as a personalized target. */
export function percentOfDailyValue(total: NutrientTotal): number | null {
  const { dailyValue, referenceFormNote } = NUTRIENT_MAP[total.id];
  if (dailyValue == null || total.sum == null || referenceFormNote) return null;
  return round((total.sum / dailyValue) * 100, 1);
}
