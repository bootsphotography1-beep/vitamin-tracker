import { liveSessions } from "../stats";
import { epleyE1rm, toKg } from "../progress";
import type { WeightUnit, WorkoutSession } from "../types";
import { kgToDisplayHalf, roundHalf, roundWhole, volumeIn } from "../units";

/* Fallback for the trends selectors. See ./index.ts. */

export type TrendRange = "1M" | "3M" | "1Y" | "all";
/** Local date keys, both inclusive. */
export interface TrendWindow { from: string; to: string }

export function trendWindow(range: TrendRange, end: string): TrendWindow {
  if (range === "all") return { from: "0000-01-01", to: end };
  const [y, m, d] = end.split("-").map(Number);
  const months = range === "1M" ? 1 : range === "3M" ? 3 : 12;
  const at = new Date(y, m - 1 - months, 1);
  const day = Math.min(d, new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate());
  return { from: `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`, to: end };
}

export function sessionsInWindow(sessions: readonly WorkoutSession[], window: TrendWindow): WorkoutSession[] {
  return liveSessions(sessions).filter(s => s.date >= window.from && s.date <= window.to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.startedAt.localeCompare(b.startedAt));
}

export interface TrendWeightPoint { date: string; kg: number }
export interface ExerciseTrendPoint {
  sessionId: string; date: string; sets: number;
  topSetLoad: number | null; avgSetLoad: number | null; est1rm: number | null;
  maxReps: number; volume: number; pctBodyWeight: number | null;
}
export interface ExerciseTrend { exerciseId: string; window: TrendWindow; unit: WeightUnit; points: ExerciseTrendPoint[] }

/** One point per workout with counted (non-warm-up) sets of this lift, oldest first. */
export function exerciseTrend(sessions: readonly WorkoutSession[], exerciseId: string, window: TrendWindow, unit: WeightUnit,
  weight: readonly TrendWeightPoint[] = []): ExerciseTrend {
  const byDate = [...weight].sort((a, b) => a.date.localeCompare(b.date));
  const points: ExerciseTrendPoint[] = [];
  for (const session of sessionsInWindow(sessions, window)) {
    const sets = session.exercises.filter(e => e.exerciseId === exerciseId).flatMap(e => e.sets).filter(s => s.kind !== "warmup" && s.reps > 0);
    if (!sets.length) continue;
    const loads = sets.filter(s => s.load && s.load.amount > 0).map(s => ({ kg: toKg(s.load!), reps: s.reps }));
    const top = loads.length ? Math.max(...loads.map(l => l.kg)) : null;
    const best = Math.max(0, ...loads.map(l => epleyE1rm(l.kg, l.reps) ?? 0));
    const body = byDate.filter(w => w.date <= session.date).at(-1)?.kg;
    points.push({ sessionId: session.id, date: session.date, sets: sets.length,
      topSetLoad: top == null ? null : kgToDisplayHalf(top, unit),
      avgSetLoad: loads.length ? kgToDisplayHalf(loads.reduce((n, l) => n + l.kg, 0) / loads.length, unit) : null,
      est1rm: best ? kgToDisplayHalf(best, unit) : null,
      maxReps: Math.max(...sets.map(s => s.reps)), volume: roundWhole(volumeIn(sets, unit)),
      pctBodyWeight: top != null && body ? roundHalf(top / body * 100) : null });
  }
  return { exerciseId, window, unit, points };
}

/** Every lift with a counted set in the window, sorted by id. */
export function trendExerciseIds(sessions: readonly WorkoutSession[], window: TrendWindow): string[] {
  return [...new Set(sessionsInWindow(sessions, window).flatMap(s => s.exercises)
    .filter(e => e.sets.some(set => set.kind !== "warmup" && set.reps > 0)).map(e => e.exerciseId))].sort();
}
