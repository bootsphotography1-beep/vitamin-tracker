import {
  buildCaloriesLeft,
  buildMacroColumns,
  buildMicronutrientScore,
  hasPersonalMacroTargets,
  selectDiaryTargets,
} from "../components/diaryNutrientPreviewModel";
import { buildProgressRow } from "../components/nutrientProgressModel";
import { EM_DASH } from "../components/macroTotalsModel";
import type { Food } from "../data/foodTypes";
import { formatNumber } from "../i18n";
import { arrival, eatenSlices } from "./eatenRing";
import { computeTotals } from "./nutrition";
import type { NutritionProfile } from "./nutrientReference";
import type { NutritionTargets } from "./nutritionTargets";
import type { DiaryEntry } from "./storage";

type Column = ReturnType<typeof buildMacroColumns>[number];
/** The Ring card of Today, worked out here once: `from`, `to` and `mark` are parts of the circle, 0 to 1. The circle is the goal; past it, everything
 *  eaten, and `mark` is where the goal was. An empty day has zeros and its goals, so the widget can show a fresh morning by itself. */
function buildRing(energy: number | null, asked: number | null, columns: readonly Column[], hasEntries: boolean) {
  const kcal = energy != null && Number.isFinite(energy) ? Math.max(0, energy) : null, had = kcal ?? 0, goal = asked && asked > 0 ? asked : null;
  const span = Math.max(goal ?? 0, had, 1), state = arrival(had, goal), whole = (n: number) => formatNumber(Math.round(n));
  const part = (n: number) => Math.round(n / span * 10_000) / 10_000;
  return {
    state,
    eaten: kcal == null ? EM_DASH : whole(had),
    goal: goal == null ? null : whole(goal),
    arcs: eatenSlices(kcal, columns.map(({ id, grams }) => ({ id, eaten: grams }))).map(({ id, from, to }) => ({ id, from: part(from), to: part(to) })),
    mark: state === "past" ? part(goal!) : null,
    macros: columns.map(({ id, label, grams, targetGrams }) => ({ id, label, grams: grams ?? (hasEntries ? null : 0), goal: targetGrams })),
  };
}

export function buildTodayWidgetSnapshot(
  diary: readonly DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  profile: NutritionProfile,
  personalTargets: NutritionTargets | null,
  date: string,
  cutoffHour: number,
  updatedAt: number,
  /** Today shows calories without a target (protein focus): so does the widget. */
  hideCalorieTarget = false,
) {
  const entries = diary.filter((entry) => entry.date === date);
  const { totals } = computeTotals(entries, getFood);
  const hasEntries = entries.length > 0;
  const micro = buildMicronutrientScore(totals, profile, hasEntries);
  const targets = selectDiaryTargets(profile, personalTargets);
  const kcal = buildCaloriesLeft(totals, targets.energy, hasEntries, profile.goal === "track-only" || hideCalorieTarget);
  const columns = buildMacroColumns(
    totals,
    targets,
    hasEntries,
    profile.goal === "track-only",
    hasPersonalMacroTargets(profile, personalTargets),
  );

  return {
    date,
    cutoffHour,
    updatedAt,
    micro: {
      score: micro.score,
      covered: micro.covered,
      total: micro.total,
      /** Today's ring has one arc per family. In the ring's own order; builds before this sent none. */
      families: ([["vitamin", micro.vitamins], ["mineral", micro.minerals], ["electrolyte", micro.electrolytes]] as const)
        .map(([id, { covered, total }]) => ({ id, covered, total })),
    },
    /** Null when nothing is logged or the energy is unknown. */
    calories: hasEntries && kcal.eatenAmount && kcal.eatenAmount !== EM_DASH
      ? { value: kcal.eatenAmount, target: kcal.targetAmount || null, fill: kcal.fill }
      : null,
    ring: buildRing(hasEntries ? totals.energy?.sum ?? null : 0, profile.goal === "track-only" || hideCalorieTarget ? null : targets.energy, columns, hasEntries),
    lowest: micro.segments
      .filter((segment) => segment.state === "low" || segment.state === "partial")
      .sort((a, b) => a.coverage - b.coverage)
      .slice(0, 4)
      .map(({ id, label, group, coverage }) => ({
        id,
        label,
        group,
        fill: coverage,
        value: buildProgressRow(id, totals[id], profile).percentText,
      })),
    macros: hasEntries ? columns.map(({ id, label, fill, grams, targetGrams }) => {
      const amount = grams == null ? EM_DASH : String(grams);
      const value = targetGrams == null
        ? grams == null ? EM_DASH : `${amount} g`
        : `${amount} / ${targetGrams} g`;
      return { id, label, grams, targetGrams, fill, value };
    }) : [],
  };
}

export type TodayWidgetSnapshot = ReturnType<typeof buildTodayWidgetSnapshot>;
