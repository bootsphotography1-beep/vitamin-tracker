/** Pure data shaping for the exercise detail's session graph: stored sessions
 *  to one point per session, plus the axis maths. Nothing here formats text. */

import { epleyE1rm } from "./progress";
import { countedSets, liveSessions } from "./stats";
import type { LoggedSet, WeightUnit, WorkoutSession } from "./types";
import { convert, roundHalf, roundWhole, volumeIn } from "./units";

export const SESSION_METRICS = ["volume", "top", "e1rm", "sets", "reps"] as const;
export type SessionMetric = typeof SESSION_METRICS[number];

/** How many of the newest sessions the graph shows. */
export const SESSION_LIMIT = 16;

export interface SessionPoint {
  id: string;
  /** Local day, YYYY-MM-DD. */
  date: string;
  sets: LoggedSet[];
  /** True when any load was logged in the other unit and is converted here. */
  approx: boolean;
  /** In the display unit; null when the session has nothing to plot for it. */
  values: Record<SessionMetric, number | null>;
}

/** Completed working sets, or (for sessions with none) whatever was filled in. */
export function setsForDisplay(sets: readonly LoggedSet[]): LoggedSet[] {
  const counted = countedSets(sets);
  return counted.length ? counted : sets.filter(s => s.reps > 0 || s.load);
}

function point(session: WorkoutSession, sets: LoggedSet[], unit: WeightUnit): SessionPoint {
  let top: number | null = null;
  let e1rm: number | null = null;
  let approx = false;
  for (const s of sets) {
    if (!s.load || !(s.load.amount > 0)) continue;
    const amount = convert(s.load.amount, s.load.unit, unit);
    if (s.load.unit !== unit) approx = true;
    // Same rounding as a single set's load anywhere else: exact as typed, else nearest 0.5.
    const shown = s.load.unit === unit ? s.load.amount : roundHalf(amount);
    if (top === null || shown > top) top = shown;
    const estimate = epleyE1rm(amount, s.reps);
    if (estimate !== null && (e1rm === null || estimate > e1rm)) e1rm = estimate;
  }
  const volume = roundWhole(volumeIn(sets, unit));
  return {
    id: session.id,
    date: session.date,
    sets,
    approx,
    values: {
      volume: volume > 0 ? volume : null,
      top,
      e1rm: e1rm === null ? null : roundHalf(e1rm),
      sets: sets.length,
      reps: sets.reduce((n, s) => n + s.reps, 0),
    },
  };
}

/** The newest `limit` sessions that logged this exercise, oldest first, and
 *  how many such sessions there are in all. */
export function sessionPoints(
  sessions: readonly WorkoutSession[], exerciseId: string, unit: WeightUnit, limit = SESSION_LIMIT,
): { points: SessionPoint[]; total: number } {
  const when = (s: WorkoutSession) => s.date + "|" + (s.endedAt ?? "");
  const all: { session: WorkoutSession; sets: LoggedSet[] }[] = [];
  for (const session of liveSessions(sessions)) {
    const sets = setsForDisplay(session.exercises.filter(e => e.exerciseId === exerciseId).flatMap(e => e.sets));
    if (sets.length) all.push({ session, sets });
  }
  all.sort((a, b) => (when(a.session) < when(b.session) ? -1 : when(a.session) > when(b.session) ? 1 : 0));
  return { points: all.slice(-limit).map(x => point(x.session, x.sets, unit)), total: all.length };
}

/** The metrics worth offering: a bodyweight lift has no load to chart. */
export function availableMetrics(points: readonly SessionPoint[]): SessionMetric[] {
  return SESSION_METRICS.filter(m => points.some(p => p.values[m] !== null));
}

/** Round y-axis bounds and ticks around the values: steps of 1, 2, 2.5 or 5
 *  times a power of ten, never below zero. `whole` keeps counts on integers. */
export function niceScale(values: readonly number[], whole = false, intervals = 3): { min: number; max: number; ticks: number[] } {
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return { min: 0, max: 1, ticks: [0, 1] };
  let lo = Math.min(...finite), hi = Math.max(...finite);
  if (lo === hi) {
    const pad = Math.max(1, Math.abs(lo) * 0.1);
    lo -= pad;
    hi += pad;
  }
  lo = Math.max(0, lo);
  const raw = (hi - lo) / intervals;
  const power = 10 ** Math.floor(Math.log10(raw));
  const steps = whole ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  let step = power * (steps.find(s => s * power >= raw - 1e-9) ?? 10);
  if (whole) step = Math.max(1, Math.round(step));
  const clean = (v: number) => Math.round(v * 1e6) / 1e6;
  const min = clean(Math.floor(lo / step + 1e-9) * step);
  const max = clean(Math.ceil(hi / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let i = 0; min + i * step <= max + step / 2; i++) ticks.push(clean(min + i * step));
  return { min, max, ticks };
}

/** Where each date sits along x, 0..1, in time. Sessions close together are
 *  pushed at least `minGap` apart so every dot can still be picked. */
export function timePositions(dates: readonly string[], minGap = 0.045): number[] {
  const n = dates.length;
  if (n < 2) return n ? [0.5] : [];
  const days = dates.map(d => Date.parse(d + "T12:00:00Z") / 86_400_000);
  const span = days[n - 1] - days[0];
  const at = days.map((d, i) => (span > 0 ? (d - days[0]) / span : i / (n - 1)));
  const gap = Math.min(minGap, 1 / (n - 1));
  for (let i = 1; i < n; i++) at[i] = Math.max(at[i], at[i - 1] + gap);
  at[n - 1] = Math.min(at[n - 1], 1);
  for (let i = n - 2; i >= 0; i--) at[i] = Math.max(0, Math.min(at[i], at[i + 1] - gap));
  return at;
}

/** The index whose x is closest, skipping points with nothing drawn; -1 if none. */
export function nearestIndex(xs: readonly number[], drawn: readonly boolean[], x: number): number {
  let best = -1;
  for (let i = 0; i < xs.length; i++) {
    if (drawn[i] && (best < 0 || Math.abs(xs[i] - x) < Math.abs(xs[best] - x))) best = i;
  }
  return best;
}
