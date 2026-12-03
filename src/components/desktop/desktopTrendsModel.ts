import { NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../../data/nutrients";
import type { Food } from "../../data/foodTypes";
import { addDays, isValidKey } from "../../lib/dates";
import { computeTotals, scaleFood } from "../../lib/nutrition";
import type { DiaryEntry } from "../../lib/storage";
import type { NutritionProfile } from "../../lib/nutrientReference";
import { estimateNutritionTargets } from "../../lib/nutritionTargets";
import { resolveReference, activeTableLabel } from "../reference/referenceState";
import { selectDiaryTargets } from "../diaryNutrientPreviewModel";

export type TrendsRange = 7 | 30 | 90;
export type TrendsGroup = "Macros" | "Vitamins" | "Minerals" | "Other";
export interface TrendRow {
  id: NutrientId; label: string; unit: string; group: TrendsGroup;
  average: number | null; percent: number | null; daysMet: number; daysObserved: number;
  points: readonly { date: string; value: number | null }[]; target: number | null;
  referenceBasis: string; referenceNote: string | null;
}

export function buildDesktopHistory(
  diary: readonly DiaryEntry[],
  getFood: (id: string) => Food | undefined,
  today: string,
) {
  const days = new Map<string, DiaryEntry[]>();
  for (const entry of diary) {
    if (!isValidKey(entry.date) || entry.date > today) continue;
    const entries = days.get(entry.date) ?? [];
    entries.push(entry);
    days.set(entry.date, entries);
  }
  return new Map([...days].sort(([a], [b]) => a.localeCompare(b)).map(
    ([date, entries]) => [date, computeTotals(entries, getFood).totals] as const,
  ));
}

export function buildDesktopTrendRows(args: {
  diary: readonly DiaryEntry[]; getFood: (id: string) => Food | undefined;
  profile: NutritionProfile; today: string; range: TrendsRange;
  history?: ReturnType<typeof buildDesktopHistory>;
}): TrendRow[] {
  const { diary, getFood, profile, today, range } = args;
  const history = args.history ?? buildDesktopHistory(diary, getFood, today);
  const ids = NUTRIENTS.map(({ id }) => id);
  const start = addDays(today, 1 - range);
  const dates = Array.from({ length: range }, (_, i) => addDays(start, i));
  const personalizedTargets = estimateNutritionTargets(profile);
  const targets = selectDiaryTargets(profile, personalizedTargets);
  const rows = ids.map((id): TrendRow => {
    const reference = resolveReference(id, profile);
    const referenceComparable = reference.unit === NUTRIENT_MAP[id].unit;
    const target = id === "energy" ? targets.energy
      : id === "protein" ? targets.protein
      : id === "carbohydrates" ? (personalizedTargets ? targets.carbohydrates : referenceComparable ? reference.value : null)
      : id === "totalFat" ? targets.totalFat : referenceComparable ? reference.value : null;
    const points = dates.map((date) => {
      const total = history.get(date)?.[id];
      return { date, value: total?.complete ? total.sum : null };
    });
    const observed = points.flatMap(({ value }) => value == null ? [] : [value]);
    const average = observed.length ? observed.reduce((sum, value) => sum + value, 0) / observed.length : null;
    const daysMet = target == null ? 0 : observed.filter((value) => value >= target).length;
    const def = NUTRIENT_MAP[id];
    const group: TrendsGroup = id === "energy" || def.category === "highlighted" ? "Macros"
      : def.category === "vitamins" ? "Vitamins" : def.category === "minerals" ? "Minerals" : "Other";
    const basis = id === "energy" || ["protein", "carbohydrates", "totalFat"].includes(id)
      ? personalizedTargets ? "Your nutrition profile" : "General daily reference"
      : reference.kind ? reference.kind === "DV" ? "FDA Daily Value" : `${reference.kind} · ${activeTableLabel(profile)}` : "No published daily reference";
    return { id, label: def.label, unit: def.unit, group, average, percent: average == null || target == null ? null : average / target * 100,
      daysMet, daysObserved: observed.length, points, target: target ?? null, referenceBasis: basis, referenceNote: reference.note };
  });
  return rows;
}

export function contributorsForDay(entries: readonly DiaryEntry[], getFood: (id: string) => Food | undefined, id: NutrientId) {
  return entries.flatMap((entry) => {
    const food = getFood(entry.foodId); const value = food ? scaleFood(food, entry.grams)[id] : null;
    return value == null ? [] : [{ id: entry.id, name: entry.name, value }];
  }).sort((a, b) => b.value - a.value);
}
