import { addDays } from "../dates";
import { consistencyHeatmap, exerciseTrend, liftMetricSeries, overallVolumeTrend, sessionsInWindow, trendExerciseIds, trendWindow, type LiftMetric as EngineMetric, type TrendRange, type TrendWeightPoint } from "./engines";
import { liveSessions, weekStart } from "./stats";
import type { WeightUnit, WorkoutSession } from "./types";

/* Shapes the engine's numbers for the Trends cards. No maths of its own beyond
 * grouping by week and averaging. */

export type LiftMetric = "top" | "e1rm" | "perSet" | "reps" | "bw";
export const LIFT_METRICS: readonly LiftMetric[] = ["top", "e1rm", "perSet", "reps", "bw"];
const METRIC: Record<LiftMetric, EngineMetric> = {
  top: "topSetLoad", e1rm: "est1rm", perSet: "avgSetLoad", reps: "maxReps", bw: "pctBodyWeight",
};

export interface WeekVolume { start: string; volume: number; workouts: number }
/** Monday weeks ending with the one that holds `today`, oldest first. */
export function weeklyVolumes(sessions: readonly WorkoutSession[], today: string, unit: WeightUnit, weeks: number): WeekVolume[] {
  const last = weekStart(today);
  const lifts = sessions.filter(s => s.exercises.length);
  return Array.from({ length: weeks }, (_, i) => {
    const start = addDays(last, -7 * (weeks - 1 - i));
    const { totalVolume, workouts } = overallVolumeTrend(lifts, { from: start, to: start === last ? today : addDays(start, 6) }, unit);
    return { start, volume: totalVolume, workouts };
  });
}

export interface TrendValue { date: string; value: number; sessionId: string }
export function liftTrend(sessions: readonly WorkoutSession[], exerciseId: string, range: TrendRange, today: string, unit: WeightUnit,
  metric: LiftMetric, weight: readonly TrendWeightPoint[]): TrendValue[] {
  const trend = exerciseTrend(sessions, exerciseId, trendWindow(range, today), unit, weight);
  return liftMetricSeries(trend, METRIC[metric]).filter((p): p is TrendValue => p.value != null);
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

/** `date` is the Monday of the week, `value` the strength against each lift's first number (100 = start). */
export interface GrowthPoint { date: string; value: number }
/**
 * One line for "are the main lifts going up": the last three months, week by week. Each of the most
 * trained lifts (up to `max`) is measured against its own first value in the window, so a squat and a curl
 * count the same, and the weekly point is their average. A week without a lift carries its last number
 * forward, and a lift that has not started yet sits at 100. One session is no trend, so it is left out.
 */
export function liftGrowth(sessions: readonly WorkoutSession[], today: string, unit: WeightUnit, metric: LiftMetric,
  weight: readonly TrendWeightPoint[], max = 5): GrowthPoint[] {
  const series = rankedLifts(sessions, today).map(id => liftTrend(sessions, id, "3M", today, unit, metric, weight))
    .filter(points => points.length > 1 && points[0].value > 0).slice(0, max);
  if (!series.length) return [];
  const first = series.map(points => points[0].date).sort()[0];
  const out: GrowthPoint[] = [];
  const held = series.map(() => 100);
  for (let week = weekStart(first); week <= weekStart(today); week = addDays(week, 7)) {
    const end = addDays(week, 6);
    series.forEach((points, i) => {
      const inWeek = points.filter(p => p.date >= week && p.date <= end);
      if (inWeek.length) held[i] = Math.max(...inWeek.map(p => p.value)) / points[0].value * 100;
    });
    out.push({ date: week, value: average(held)! });
  }
  // All of it inside one week still has a start and an end.
  return out.length > 1 ? out : [{ date: first, value: 100 }, ...out];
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

/** Keep empty cells after today so the current month retains its calendar shape. */
export function twelveMonths(today: string, sessions: readonly WorkoutSession[] = [], unit: WeightUnit = "kg") {
  const heatmap = consistencyHeatmap(sessions, today, unit);
  return heatmap.months.map(({ key, days }) => {
    const first = new Date(key + "-01T12:00");
    const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const cells = Array.from({ length: count }, (_, i) => days[i] ?? {
      date: addDays(key + "-01", i), count: 0, intensity: 0, workoutIds: [], volume: 0,
    });
    return { key, first, blanks: (first.getDay() + 6) % 7, days: cells };
  });
}

export interface RecentDay { date: string; mark?: DayMark; intensity: number; later: boolean }
/** The last `weeks` Monday weeks as one list, week after week, Monday first: the Consistency square's dots.
 *  Days after today are kept so the current week has its shape. */
export function recentWeeks(today: string, sessions: readonly WorkoutSession[], unit: WeightUnit, weeks = 13): RecentDay[] {
  const start = addDays(weekStart(today), -7 * (weeks - 1));
  const trained = trainedDays(sessions);
  const strength = new Map(twelveMonths(today, sessions, unit).flatMap(m => m.days.map(d => [d.date, d.intensity] as const)));
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const date = addDays(start, i), later = date > today;
    return { date, mark: later ? undefined : trained.get(date)?.mark, intensity: strength.get(date) ?? 0, later };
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
