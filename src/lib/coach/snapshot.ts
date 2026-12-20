import { MAX_COACH_LIFTS, type CoachDay, type CoachLift, type CoachSnapshot } from "../../../services/llm-gateway/src/shared/coach";
import { mergeWeightSeries, type ManualWeightEntry } from "../bodyMetrics";
import { addDays, isValidKey } from "../dates";
import { buildDiaryHistory, round } from "../nutrition";
import { epleyE1rm, isCompletedWorkingSet, toKg } from "../train/progress";
import { byId, type Training } from "../train/workout";

/** Local calendar days, including today. No HealthKit samples, food names, notes or IDs. */
export function buildCoachSnapshot(
  today: string,
  data: Pick<Training, "sessions" | "settings">,
  diary: Parameters<typeof buildDiaryHistory>[0],
  getFood: Parameters<typeof buildDiaryHistory>[1],
  manualWeights: readonly ManualWeightEntry[],
): CoachSnapshot {
  const start = addDays(today, -13);
  const days = new Map<string, CoachDay>();
  const dayFor = (date: string): CoachDay => {
    const day = days.get(date) ?? { date };
    days.set(date, day);
    return day;
  };
  const history = buildDiaryHistory(diary.filter(entry => entry.date >= start), getFood, today);
  for (const [date, { energy, protein }] of history) {
    if (energy.complete && energy.sum != null) dayFor(date).kcal = Math.round(energy.sum);
    if (protein.complete && protein.sum != null) dayFor(date).protein_g = round(protein.sum, 1);
  }
  const weights = mergeWeightSeries([], manualWeights).filter(w => w.date >= start && w.date <= today);
  for (const w of weights) dayFor(w.date).weight_kg = round(w.kg, 1);

  const workouts: CoachLift[] = [];
  const sessions = data.sessions
    .filter(s => s.endedAt && !s.deletedAt && isValidKey(s.date) && s.date >= start && s.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || b.startedAt.localeCompare(a.startedAt));
  for (const session of sessions) {
    for (const exercise of session.exercises) {
      const sets = exercise.sets.filter(isCompletedWorkingSet);
      if (!sets.length) continue;
      const day = dayFor(session.date);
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
        date: session.date, name: (lift?.name || "Exercise").slice(0, 40),
        sets: sets.length, top_weight_kg: round(top, 1), reps,
        ...(rir.length ? { avg_rir: round(rir.reduce((a, b) => a + b, 0) / rir.length, 1) } : {}),
        ...(best ? { e1rm_kg: round(best, 1) } : {}),
      });
    }
  }
  return {
    profile: { units: data.settings.unit === "lb" ? "lb" : "kg" },
    workouts,
    ...(days.size ? { days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)) } : {}),
    ...(weights.length >= 2 ? { weight_change_kg: round(weights[0].kg - weights[weights.length - 1].kg, 1) } : {}),
    ...(workouts.length ? { recovery_days_since_lift: (Date.parse(today) - Date.parse(workouts[0].date)) / 86_400_000 } : {}),
  };
}
