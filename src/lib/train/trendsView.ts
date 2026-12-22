import { addDays } from "../dates";
import { exerciseTrend, sessionsInWindow, trendExerciseIds, trendWindow, type ExerciseTrendPoint, type TrendRange, type TrendWeightPoint } from "./engines";
import { liveSessions, sessionVolume, weekStart } from "./stats";
import type { WeightUnit, WorkoutSession } from "./types";

/* Shapes the engine's numbers for the Trends cards. No maths of its own beyond
 * grouping by week and averaging. */

export type LiftMetric = "top" | "e1rm" | "perSet" | "reps" | "bw";
export const LIFT_METRICS: readonly LiftMetric[] = ["top", "e1rm", "perSet", "reps", "bw"];
export function metricValue(point: ExerciseTrendPoint, metric: LiftMetric): number | null {
  switch (metric) {
    case "top": return point.topSetLoad;
    case "e1rm": return point.est1rm;
    case "perSet": return point.avgSetLoad;
    case "reps": return point.maxReps;
    case "bw": return point.pctBodyWeight;
  }
}

export interface WeekVolume { start: string; volume: number; workouts: number }
/** Monday weeks ending with the one that holds `today`, oldest first. */
export function weeklyVolumes(sessions: readonly WorkoutSession[], today: string, unit: WeightUnit, weeks: number): WeekVolume[] {
  const last = weekStart(today);
  const list = Array.from({ length: weeks }, (_, i) => ({ start: addDays(last, -7 * (weeks - 1 - i)), volume: 0, workouts: 0 }));
  const at = new Map(list.map(w => [w.start, w]));
  for (const s of liveSessions(sessions)) {
    const week = s.exercises.length ? at.get(weekStart(s.date)) : undefined;
    if (week) { week.volume += sessionVolume(s, unit); week.workouts++; }
  }
  return list.map(w => ({ ...w, volume: Math.round(w.volume) }));
}

export interface TrendValue { date: string; value: number; sessionId: string }
export function liftTrend(sessions: readonly WorkoutSession[], exerciseId: string, range: TrendRange, today: string, unit: WeightUnit,
  metric: LiftMetric, weight: readonly TrendWeightPoint[]): TrendValue[] {
  return exerciseTrend(sessions, exerciseId, trendWindow(range, today), unit, weight).points.flatMap(p => {
    const value = metricValue(p, metric);
    return value == null ? [] : [{ date: p.date, value, sessionId: p.sessionId }];
  });
}

/** The lifts trained most in the last three months, or ever when there were none lately. */
export function rankedLifts(sessions: readonly WorkoutSession[], today: string): string[] {
  for (const range of ["3M", "all"] as const) {
    const window = trendWindow(range, today);
    const ids = trendExerciseIds(sessions, window);
    if (!ids.length) continue;
    const times = new Map<string, number>();
    for (const s of sessionsInWindow(sessions, window)) for (const id of new Set(s.exercises.map(e => e.exerciseId))) times.set(id, (times.get(id) ?? 0) + 1);
    return ids.sort((a, b) => times.get(b)! - times.get(a)!);
  }
  return [];
}

export type DayMark = "lift" | "other";
export interface TrainedDay { mark: DayMark; sessionId: string }
/** Each trained day's biggest workout. Lifts win over workouts that came in without sets. */
export function trainedDays(sessions: readonly WorkoutSession[]): Map<string, TrainedDay> {
  const days = new Map<string, TrainedDay & { sets: number }>();
  for (const s of liveSessions(sessions)) {
    const sets = s.exercises.reduce((n, e) => n + e.sets.length, 0);
    const seen = days.get(s.date);
    if (!seen || sets > seen.sets) days.set(s.date, { mark: sets ? "lift" : "other", sessionId: s.id, sets });
  }
  return days;
}

export interface MonthGrid { key: string; first: Date; blanks: number; days: string[] }
/** Twelve calendar months ending with this one. */
export function twelveMonths(today: string): MonthGrid[] {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const first = new Date(y, m - 12 + i, 1, 12);
    const key = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, "0")}`;
    const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return { key, first, blanks: (first.getDay() + 6) % 7, days: Array.from({ length: count }, (_, d) => `${key}-${String(d + 1).padStart(2, "0")}`) };
  });
}

export const average = (values: readonly number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

/** A value for every day: real ones as they are, gaps between two real ones on the line between them. */
export function fillDays(days: readonly string[], values: ReadonlyMap<string, number>): (number | null)[] {
  const known = days.flatMap((d, i) => values.has(d) ? [i] : []);
  return days.map((d, i) => {
    if (values.has(d)) return values.get(d)!;
    const next = known.findIndex(k => k > i);
    if (next <= 0) return null;
    const a = known[next - 1], b = known[next];
    return values.get(days[a])! + (values.get(days[b])! - values.get(days[a])!) * (i - a) / (b - a);
  });
}
