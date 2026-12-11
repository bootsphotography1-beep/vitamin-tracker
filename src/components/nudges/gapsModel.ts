import type { Food } from "../../data/foodTypes";
import type { NutrientId } from "../../data/nutrients";
import { addDays } from "../../lib/dates";
import {
  LOW_NUTRIENT_LOOKBACK_DAYS,
  resolveLowNutrientTarget,
  type LowNutrientItem,
  type LowNutrientTargetsInput,
  type SevenDayLowNutrientsResult,
} from "../../lib/lowNutrients";
import { joinNutrientNames, NUDGE_LABELS, type NudgeNote } from "../../lib/nutrientNudges";
import { scaleFood } from "../../lib/nutrition";
import type { DiaryEntry } from "../../lib/storage";
import { toneOf } from "../../lib/v7Micros";

/** Colour family for a row: the v7 micro tones, plus protein and fiber in their macro colours. */
export type GapTone = "vitamin" | "mineral" | "electrolyte" | "protein" | "fiber";

export function gapTone(id: NutrientId): GapTone {
  if (id === "protein") return "protein";
  if (id === "fiber") return "fiber";
  return toneOf(id);
}

export interface GapRow {
  id: NutrientId;
  label: string;
  /** Rounded 7-day average, % of target. */
  pct: number;
  /** "Low on 6 of 7 days" / "Low on 5 of 6 logged days". */
  detail: string;
  tone: GapTone;
}

export interface GapsView {
  /** Nutrients the tapped nudge named, outlined. Empty when Gaps opens without a nudge. */
  named: GapRow[];
  /** Everything else low this week among the picked nutrients. */
  others: GapRow[];
}

export function gapDetail(item: Pick<LowNutrientItem, "daysUnder75" | "countedDays">): string {
  const of = item.countedDays === LOW_NUTRIENT_LOOKBACK_DAYS
    ? `${item.countedDays} days`
    : `${item.countedDays} logged ${item.countedDays === 1 ? "day" : "days"}`;
  return `Low on ${item.daysUnder75} of ${of}`;
}

function rowOf(item: LowNutrientItem): GapRow {
  return {
    id: item.nutrientId,
    label: NUDGE_LABELS[item.nutrientId] ?? item.label,
    pct: item.roundedPct,
    detail: gapDetail(item),
    tone: gapTone(item.nutrientId),
  };
}

export function buildGapsView(
  evaluation: SevenDayLowNutrientsResult,
  picked: readonly NutrientId[],
  note: NudgeNote | null,
): GapsView {
  const byId = new Map(evaluation.evaluated.map((item) => [item.nutrientId, item]));
  const namedIds = note?.nutrients ?? [];
  const named = namedIds.map((id) => byId.get(id)).filter((item): item is LowNutrientItem => item != null).map(rowOf);
  const namedSet = new Set(namedIds);
  const pickedSet = new Set(picked);
  const others = evaluation.lowNutrients
    .filter((item) => pickedSet.has(item.nutrientId) && !namedSet.has(item.nutrientId))
    .map(rowOf);
  return { named, others };
}

export interface EasyIdea {
  foodId: string;
  name: string;
  /** "Fiber and magnesium". */
  goodFor: string;
  /** The amount the person usually logs. */
  grams: number;
}

/** A usual portion that brings at least this share of the target counts as a good source. */
export const GOOD_SOURCE_PCT = 10;
export const EASY_IDEA_LOOKBACK_DAYS = 60;
export const MAX_EASY_IDEAS = 3;

/** Foods the person has logged before (last 60 days) whose usual portion is a good
 *  source of the given nutrients, best first. They chose these foods, so they fit
 *  their diet by construction. */
export function easyIdeasFromHistory(params: {
  diary: readonly DiaryEntry[];
  todayDate: string;
  getFood: (id: string) => Food | undefined;
  nutrientIds: readonly NutrientId[];
  targets: LowNutrientTargetsInput;
}): EasyIdea[] {
  const { diary, todayDate, getFood, nutrientIds, targets } = params;
  if (nutrientIds.length === 0) return [];
  const since = addDays(todayDate, -EASY_IDEA_LOOKBACK_DAYS);
  const resolved = nutrientIds
    .map((id) => ({ id, target: resolveLowNutrientTarget(id, targets) }))
    .filter((t): t is { id: NutrientId; target: { value: number; label: string } } => t.target != null);
  if (resolved.length === 0) return [];

  // The most recent portion of each food stands for "what you usually log".
  const latest = new Map<string, DiaryEntry>();
  for (const entry of diary) {
    if (entry.id.startsWith("demo-") || entry.date < since || entry.date > todayDate) continue;
    const prev = latest.get(entry.foodId);
    if (!prev || entry.date > prev.date || (entry.date === prev.date && entry.addedAt > prev.addedAt)) {
      latest.set(entry.foodId, entry);
    }
  }

  const scored: Array<EasyIdea & { score: number }> = [];
  for (const entry of latest.values()) {
    const food = getFood(entry.foodId);
    if (!food || !(entry.grams > 0)) continue;
    const scaled = scaleFood(food, entry.grams);
    const good: NutrientId[] = [];
    let score = 0;
    for (const { id, target } of resolved) {
      const amount = scaled[id];
      if (amount == null) continue;
      const pct = (amount / target.value) * 100;
      if (pct >= GOOD_SOURCE_PCT) {
        good.push(id);
        score += Math.min(pct, 100);
      }
    }
    if (good.length === 0) continue;
    scored.push({ foodId: entry.foodId, name: entry.name || food.name, goodFor: joinNutrientNames(good), grams: entry.grams, score });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, MAX_EASY_IDEAS).map(({ score: _score, ...idea }) => idea);
}
