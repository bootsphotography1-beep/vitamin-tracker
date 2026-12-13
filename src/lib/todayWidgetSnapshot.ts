import {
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
) {
  const entries = diary.filter((entry) => entry.date === date);
  const { totals } = computeTotals(entries, getFood);
  const hasEntries = entries.length > 0;
  const micro = buildMicronutrientScore(totals, profile, hasEntries);
  const columns = buildMacroColumns(
    totals,
    selectDiaryTargets(profile, personalTargets),
    hasEntries,
    profile.goal === "track-only",
    hasPersonalMacroTargets(profile, personalTargets),
  );

  return {
    date,
    cutoffHour,
    updatedAt,
    micro: { score: micro.score, covered: micro.covered, total: micro.total },
    lowest: micro.segments
      .filter((segment) => segment.state === "low" || segment.state === "partial")
      .sort((a, b) => a.coverage - b.coverage)
      .slice(0, 4)
      .map(({ id, label, coverage }) => ({
        id,
        label,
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
