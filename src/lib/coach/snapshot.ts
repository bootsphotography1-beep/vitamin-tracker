import {
  coachLabel, sensitiveCoachText, weeklyContext, microKeys, mealSlots, MAX_COACH_LIFTS,
  type Macros, type CoachMeal, type CoachDay, type CoachLift, type CoachSnapshot,
} from "../../../services/llm-gateway/src/shared/coach";
import { mergeWeightSeries, type ManualWeightEntry } from "../bodyMetrics";
import { addDays, isValidKey } from "../dates";
import { sessionPRs } from "../train/stats";
import type { NutritionTargets } from "../nutritionTargets";
import { buildDiaryHistory, computeTotals, percentOfDailyValue, type DayTotals, round } from "../nutrition";
import { epleyE1rm, isCompletedWorkingSet, toKg } from "../train/progress";
import { byId, type Training } from "../train/workout";

function macros(totals: DayTotals["totals"]): Macros {
  const result: Macros = {};
  const fields = { kcal: "energy", protein_g: "protein", carbs_g: "carbohydrates", fat_g: "totalFat", fiber_g: "fiber" } as const;
  for (const key of Object.keys(fields) as (keyof Macros)[]) {
    const { complete, sum } = totals[fields[key]];
    if (complete && sum != null && Number.isFinite(sum) && sum >= 0) result[key] = round(sum, key === "kcal" ? 0 : 1);
  }
  return result;
}

/** No HealthKit samples, free-form notes, custom meal names or IDs. */
export function buildCoachSnapshot(
  today: string,
  data: Pick<Training, "sessions" | "settings">,
  diary: Parameters<typeof buildDiaryHistory>[0],
  getFood: Parameters<typeof buildDiaryHistory>[1],
  manualWeights: readonly ManualWeightEntry[],
  goals?: NutritionTargets | null,
): CoachSnapshot {
  const start = addDays(today, -13);
  const days = new Map<string, CoachDay>();
  const dayFor = (date: string): CoachDay => {
    const day = days.get(date) ?? { date };
    days.set(date, day);
    return day;
  };
  const entries = diary.filter(entry => {
    if (entry.date < start || entry.date > today || !isValidKey(entry.date)) return false;
    const food = getFood(entry.foodId);
    return !food?.supplement && !food?.dose && !sensitiveCoachText(food?.name ?? "");
  });
  const history = buildDiaryHistory(entries, getFood, today);
  for (const [date, totals] of history) {
    const values = macros(totals);
    if (Object.keys(values).length) Object.assign(dayFor(date), values);
  }
  const nutrition: CoachSnapshot = {};
  if (goals) nutrition.targets = { kcal: goals.energy, protein_g: goals.protein, carbs_g: goals.carbohydrates, fat_g: goals.totalFat };
  const current = history.get(today);
  if (current) {
    for (const key of microKeys) {
      const pct = percentOfDailyValue(current[key]);
      if (current[key].complete && pct != null) (nutrition.today_pct_dv ??= {})[key] = pct;
    }
    const groups = new Map<string, typeof entries>();
    for (const entry of entries) {
      if (entry.date !== today) continue;
      const group = groups.get(entry.meal) ?? [];
      group.push(entry);
      groups.set(entry.meal, group);
    }
    const meals: CoachMeal[] = [];
    for (const [id, group] of groups) {
      const foods = group.map(e => coachLabel(getFood(e.foodId)?.name)).filter(Boolean).slice(0, 5);
      const values = macros(computeTotals(group, getFood).totals);
      if (foods.length || Object.keys(values).length) meals.push({
        slot: mealSlots.find(slot => slot === id) ?? "other", foods, ...values,
      });
      if (meals.length === 6) break;
    }
    if (meals.length) nutrition.meals_today = meals;
  }
  const weights = mergeWeightSeries([], manualWeights).filter(w => w.date >= start && w.date <= today);
  for (const w of weights) dayFor(w.date).weight_kg = round(w.kg, 1);

  const workouts: CoachLift[] = [];
  const sessions = data.sessions
    .filter(s => s.endedAt && !s.deletedAt && isValidKey(s.date) && s.date >= start && s.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || b.startedAt.localeCompare(a.startedAt));
  for (const session of sessions) {
    const records = workouts.length < MAX_COACH_LIFTS
      ? sessionPRs(session, data.sessions.filter(h => h.endedAt && !h.deletedAt && h.endedAt < session.endedAt! && h.date <= session.date))
      : [];
    let counted = false;
    for (const exercise of session.exercises) {
      const sets = exercise.sets.filter(isCompletedWorkingSet);
      if (!sets.length) continue;
      const day = dayFor(session.date);
      if (!counted) day.sessions = (day.sessions ?? 0) + 1;
      counted = true;
      const pr = records.find(record => record.exerciseId === exercise.exerciseId)?.basis;
      const lift = byId.get(exercise.exerciseId);
      const rir: number[] = [];
      let top = 0, reps = 0, best = 0, volume = 0;
      for (const set of sets) {
        if (set.rir != null && set.rir >= 0 && set.rir <= 10) rir.push(set.rir);
        const kg = set.load ? toKg(set.load) : 0;
        if (kg > top || (kg === top && set.reps > reps)) {
          top = kg;
          reps = set.reps;
        }
        volume += kg * set.reps;
        // Added weight alone cannot estimate a bodyweight lift's one-rep maximum.
        if (lift?.loadKind !== "bodyweight-plus") best = Math.max(best, epleyE1rm(kg, set.reps) ?? 0);
      }
      day.working_sets = (day.working_sets ?? 0) + sets.length;
      if (volume > 0) day.volume_kg = round((day.volume_kg ?? 0) + volume, 1);
      if (rir.length) day.hard_sets = (day.hard_sets ?? 0) + rir.filter(r => r <= 3).length;
      if (workouts.length < MAX_COACH_LIFTS) workouts.push({
        date: session.date, name: coachLabel(lift?.name) || "Exercise",
        sets: sets.length, top_weight_kg: round(top, 1), reps,
        ...(pr ? { pr } : {}),
        ...(rir.length ? { avg_rir: round(rir.reduce((a, b) => a + b, 0) / rir.length, 1) } : {}),
        ...(best ? { e1rm_kg: round(best, 1) } : {}),
      });
    }
  }
  const snapshot: CoachSnapshot = {
    ...nutrition,
    ...weeklyContext(today, [...days.values()], nutrition.targets),
    profile: { units: data.settings.unit === "lb" ? "lb" : "kg" },
    workouts,
    ...(days.size ? { days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)) } : {}),
    ...(weights.length >= 2 ? { weight_change_kg: round(weights[0].kg - weights[weights.length - 1].kg, 1) } : {}),
    ...(workouts.length ? { recovery_days_since_lift: (Date.parse(today) - Date.parse(workouts[0].date)) / 86_400_000 } : {}),
  };
  // Reserve room under the gateway's 16 KB cap for a 1000-character message.
  const encoder = new TextEncoder();
  while (workouts.length && encoder.encode(JSON.stringify(snapshot)).length > 11500) workouts.pop();
  return snapshot;
}
