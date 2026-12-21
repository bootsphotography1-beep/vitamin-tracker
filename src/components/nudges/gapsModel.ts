import type { Food } from "../../data/foodTypes";
import type { NutrientId } from "../../data/nutrients";
import { addDays } from "../../lib/dates";
import {
  LOW_NUTRIENT_LOOKBACK_DAYS,
  type DailyNutrients,
  type LowNutrientItem,
  type SevenDayLowNutrientsResult,
} from "../../lib/lowNutrients";
import { remainingAmount, joinNutrientNames, NUDGE_LABELS, type NudgeNote } from "../../lib/nutrientNudges";
import { scaleFood } from "../../lib/nutrition";
import type { DiaryEntry } from "../../lib/storage";
import { toneOf } from "../../lib/v7Micros";
import { t } from "../../i18n";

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
  targetAmount: number;
  /** Rounded percentage of the daily target or seven-day average. */
  pct: number;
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
    ? t("{count, plural, one {# day} other {# days}}", { count: item.countedDays })
    : t("{count, plural, one {# logged day} other {# logged days}}", { count: item.countedDays });
  return t("Low on {under} of {of}", { under: item.daysUnder75, of });
}

function rowOf(item: LowNutrientItem): GapRow {
  return {
    id: item.nutrientId,
    label: NUDGE_LABELS[item.nutrientId] ?? item.label,
    targetAmount: item.targetAmount,
    pct: item.roundedPct,
    detail: gapDetail(item),
    tone: gapTone(item.nutrientId),
  };
}

/** Re-evaluate a tapped alert against the current log, even if the person
 * has changed a portion or met the target since the notification arrived. */
export function buildDailyGapsView(daily: DailyNutrients, picked: readonly NutrientId[], note: NudgeNote): GapsView {
  const view: GapsView = { named: [], others: [] };
  for (const item of daily.deficits) {
    const id = item.nutrientId;
    if (!picked.includes(id)) continue;
    const group = note.date === daily.todayDate && note.nutrients.includes(id) ? view.named : view.others;
    group.push({
      id, label: NUDGE_LABELS[id] ?? id, tone: gapTone(id),
      targetAmount: item.targetAmount,
      pct: Math.min(99, Math.round(item.pct)), detail: t("{amount} left", { amount: remainingAmount(item) }),
    });
  }
  return view;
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
export const MAX_EASY_IDEAS = 2;

/** Foods the person has logged before (last 60 days) whose usual portion is a good
 *  source of the given nutrients, best first. They chose these foods, so they fit
 *  their diet by construction. */
export function easyIdeasFromHistory(params: {
  diary: readonly DiaryEntry[];
  todayDate: string;
  getFood: (id: string) => Food | undefined;
  rows: readonly Pick<GapRow, "id" | "targetAmount">[];
}): EasyIdea[] {
  const { diary, todayDate, getFood, rows } = params;
  if (rows.length === 0) return [];
  const since = addDays(todayDate, -EASY_IDEA_LOOKBACK_DAYS);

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
    for (const { id, targetAmount } of rows) {
      const amount = scaled[id];
      if (amount == null) continue;
      const pct = (amount / targetAmount) * 100;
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
