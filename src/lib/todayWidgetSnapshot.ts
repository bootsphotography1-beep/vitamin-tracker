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
import { computeTotals } from "./nutrition";
import type { NutritionProfile } from "./nutrientReference";
import type { NutritionTargets } from "./nutritionTargets";
import type { DiaryEntry } from "./storage";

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
