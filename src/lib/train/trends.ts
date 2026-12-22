/** Trends selectors (pure): overall volume over time, per-exercise trends,
 *  a training × nutrition/body overlay and a 12-calendar-month consistency
 *  heatmap.
 *
 *  Every selector takes explicit local date keys (YYYY-MM-DD) — nothing reads
 *  the clock, storage or the network. Deleted and unfinished sessions are
 *  always excluded (`liveSessions`); warm-up sets never count toward load,
 *  rep or volume metrics (`countedSets`). Missing body/nutrition data is
 *  null, never zero, and every average carries its sample size. Weeks run
 *  Monday to Sunday, like the rest of Train.
 */

import { addDays } from "../dates";
import { epleyE1rm, toKg } from "./progress";
import { countedSets, liveSessions, sessionVolume, weekStart } from "./stats";
import type { LoggedSet, WeightUnit, WorkoutSession } from "./types";
import { kgToDisplayHalf, roundWhole, volumeIn } from "./units";

/* ── Windows ─────────────────────────────────────────────────────────────── */

export type TrendRange = "1M" | "3M" | "1Y" | "all";

export interface TrendWindow {
  /** Inclusive local date key (YYYY-MM-DD). */
  from: string;
  /** Inclusive local date key (YYYY-MM-DD). */
  to: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad4(n: number): string {
  return String(n).padStart(4, "0");
}

/** `key` moved back `months` calendar months, clamping the day to the target
 *  month's length (2026-03-31 − 1M → 2026-02-28). */
function subtractMonths(key: string, months: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const total = y * 12 + (m - 1) - months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const daysInMonth = new Date(ny, nm, 0).getDate();
  return `${pad4(ny)}-${pad2(nm)}-${pad2(Math.min(d, daysInMonth))}`;
}

/** The explicit window for a preset range ending on `end` (inclusive). "all"
 *  starts at year 0 so every real session date compares inside it. */
export function trendWindow(range: TrendRange, end: string): TrendWindow {
  switch (range) {
    case "1M":
      return { from: subtractMonths(end, 1), to: end };
    case "3M":
      return { from: subtractMonths(end, 3), to: end };
    case "1Y":
      return { from: subtractMonths(end, 12), to: end };
    case "all":
      return { from: "0000-01-01", to: end };
  }
}

/** Live (not deleted, finished) sessions inside the window, ascending by
 *  date, start time, then id. An inverted window yields nothing. */
export function sessionsInWindow(
  sessions: readonly WorkoutSession[],
  window: TrendWindow,
): WorkoutSession[] {
  if (window.from > window.to) return [];
  return liveSessions(sessions)
    .filter((s) => s.date >= window.from && s.date <= window.to)
    .sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1
      : a.startedAt < b.startedAt ? -1 : a.startedAt > b.startedAt ? 1
      : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
    );
}

/* ── Overall volume over time ────────────────────────────────────────────── */

export interface VolumeTrendPoint {
  date: string;
  /** Whole number, display unit. */
  volume: number;
  workouts: number;
  /** Counted (non-warm-up) sets across the day's sessions. */
  sets: number;
  workoutIds: string[];
}

export interface OverallVolumeTrend {
  window: TrendWindow;
  unit: WeightUnit;
  /** One point per day with at least one live session, ascending. Rest days
   *  are genuine zeros and are simply absent from the series. */
  points: VolumeTrendPoint[];
  /** Whole number, display unit, summed at full precision then rounded. */
  totalVolume: number;
  activeDays: number;
  workouts: number;
}

export function overallVolumeTrend(
  sessions: readonly WorkoutSession[],
  window: TrendWindow,
  unit: WeightUnit,
): OverallVolumeTrend {
  const inWindow = sessionsInWindow(sessions, window);
  const byDate = new Map<string, WorkoutSession[]>();
  for (const s of inWindow) {
    const list = byDate.get(s.date);
    if (list) list.push(s);
    else byDate.set(s.date, [s]);
  }
  const points: VolumeTrendPoint[] = [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, list]) => ({
      date,
      volume: roundWhole(list.reduce((sum, s) => sum + sessionVolume(s, unit), 0)),
      workouts: list.length,
      sets: list.reduce(
        (n, s) => n + s.exercises.reduce((m, e) => m + countedSets(e.sets).length, 0),
        0,
      ),
      workoutIds: list.map((s) => s.id),
    }));
  return {
    window,
    unit,
    points,
    totalVolume: roundWhole(inWindow.reduce((sum, s) => sum + sessionVolume(s, unit), 0)),
    activeDays: points.length,
    workouts: inWindow.length,
  };
}

/* ── Per-exercise trends ─────────────────────────────────────────────────── */

/** A body-weight reading. Structural: `MergedWeightPoint` from bodyMetrics
 *  satisfies this. */
export interface TrendWeightPoint {
  date: string;
  kg: number;
}

export interface ExerciseTrendPoint {
  sessionId: string;
  date: string;
  /** Counted (non-warm-up) sets for this exercise in the session. */
  sets: number;
  /** Heaviest counted set load, display unit (0.5 rounding). Null when no
   *  counted set has a load (pure bodyweight). */
  topSetLoad: number | null;
  /** Mean load across the counted sets that have a load, display unit (0.5
   *  rounding) — the "per set" trend. Null when no set has a load. */
  avgSetLoad: number | null;
  /** Best Epley estimated 1RM of the session, display unit (0.5 rounding).
   *  Null when no counted set qualifies (no load, or reps above 12). */
  est1rm: number | null;
  /** Most reps in a single counted set. */
  maxReps: number;
  /** Session volume for this exercise, whole display unit. */
  volume: number;
  /** Top set load as a percentage of the latest body-weight reading on or
   *  before the session date (0.1 rounding). Null when either side is
   *  missing. */
  pctBodyWeight: number | null;
}

export type LiftMetric = "topSetLoad" | "avgSetLoad" | "est1rm" | "maxReps" | "volume" | "pctBodyWeight";

/** Project one metric for the chart. Keep nulls so the UI can show gaps. */
export function liftMetricSeries(trend: ExerciseTrend, metric: LiftMetric) {
  return trend.points.map(point => ({ date: point.date, sessionId: point.sessionId, value: point[metric] }));
}

export interface ExerciseTrend {
  exerciseId: string;
  window: TrendWindow;
  unit: WeightUnit;
  /** One point per session that logged counted sets for the exercise,
   *  ascending. */
  points: ExerciseTrendPoint[];
}

function exerciseSets(session: WorkoutSession, exerciseId: string): LoggedSet[] {
  const sets: LoggedSet[] = [];
  for (const ex of session.exercises) {
    if (ex.exerciseId === exerciseId) sets.push(...ex.sets);
  }
  return sets;
}

/** The kg of the latest reading dated on or before `date`, or null. */
function latestReadingOnOrBefore(readings: readonly TrendWeightPoint[], date: string): number | null {
  let lo = 0;
  let hi = readings.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (readings[mid]!.date <= date) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best === -1 ? null : readings[best]!.kg;
}

export function exerciseTrend(
  sessions: readonly WorkoutSession[],
  exerciseId: string,
  window: TrendWindow,
  unit: WeightUnit,
  weight: readonly TrendWeightPoint[] = [],
): ExerciseTrend {
  const readings = weight
    .filter((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.date) && Number.isFinite(w.kg) && w.kg > 0)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const points: ExerciseTrendPoint[] = [];
  for (const s of sessionsInWindow(sessions, window)) {
    const sets = countedSets(exerciseSets(s, exerciseId));
    if (sets.length === 0) continue;
    let topKg = 0;
    let loadSumKg = 0;
    let loaded = 0;
    let bestE1rm: number | null = null;
    let maxReps = 0;
    for (const set of sets) {
      if (set.reps > maxReps) maxReps = set.reps;
      const load = set.load;
      if (!load || !Number.isFinite(load.amount) || load.amount <= 0) continue;
      const kg = toKg(load);
      loadSumKg += kg;
      loaded += 1;
      if (kg > topKg) topKg = kg;
      const e = epleyE1rm(kg, set.reps);
      if (e !== null && (bestE1rm === null || e > bestE1rm)) bestE1rm = e;
    }
    const bodyKg = latestReadingOnOrBefore(readings, s.date);
    points.push({
      sessionId: s.id,
      date: s.date,
      sets: sets.length,
      topSetLoad: topKg > 0 ? kgToDisplayHalf(topKg, unit) : null,
      avgSetLoad: loaded > 0 ? kgToDisplayHalf(loadSumKg / loaded, unit) : null,
      est1rm: bestE1rm !== null ? kgToDisplayHalf(bestE1rm, unit) : null,
      maxReps,
      volume: roundWhole(volumeIn(sets, unit)),
      pctBodyWeight:
        topKg > 0 && bodyKg !== null ? Math.round((topKg / bodyKg) * 1000) / 10 : null,
    });
  }
  return { exerciseId, window, unit, points };
}

/** Exercise ids with at least one counted set inside the window, sorted. */
export function trendExerciseIds(
  sessions: readonly WorkoutSession[],
  window: TrendWindow,
): string[] {
  const ids = new Set<string>();
  for (const s of sessionsInWindow(sessions, window)) {
    for (const e of s.exercises) {
      if (countedSets(e.sets).length > 0) ids.add(e.exerciseId);
    }
  }
  return [...ids].sort();
}

/* ── Training × nutrition & body overlay ─────────────────────────────────── */

/** One night's sleep, keyed by the wake-up day. Structural. */
export interface TrendSleepPoint {
  date: string;
  minutes: number;
}

/** One day's nutrition. `kcal`/`proteinG` are null when nothing was logged
 *  or the value is unknown — never treated as zero. Targets are optional;
 *  adherence is null when the target is missing or not positive. */
export interface TrendNutritionDay {
  date: string;
  kcal: number | null;
  proteinG: number | null;
  calorieTargetKcal?: number | null;
  proteinTargetG?: number | null;
}

export interface TrendBodyInputs {
  weight?: readonly TrendWeightPoint[];
  sleep?: readonly TrendSleepPoint[];
  nutrition?: readonly TrendNutritionDay[];
}

/** An average plus the number of days that contributed to it. `avg` is null
 *  when `n` is 0 — missing data is never reported as zero. */
export interface MetricAvg {
  avg: number | null;
  n: number;
}

export interface OverlayWeek {
  /** Monday of the week. */
  weekStart: string;
  /** Sunday of the week. */
  weekEnd: string;
  /** Distinct days with at least one live session (within the window). */
  trainingDays: number;
  workoutIds: string[];
  /** Whole display unit; a genuine 0 when the week had no workouts. */
  weeklyVolume: number;
  bodyWeightKg: MetricAvg;
  sleepMinutes: MetricAvg;
  proteinG: MetricAvg;
  /** Mean of the daily consumed/target ratios. */
  proteinAdherence: MetricAvg;
  kcal: MetricAvg;
  /** Mean of the daily consumed/target ratios. */
  calorieAdherence: MetricAvg;
}

export interface DaySplit {
  /** Days in this bucket. Training: days with a live session. Rest: days with
   *  body or nutrition data but no session (days with no data at all are not
   *  counted anywhere). */
  days: number;
  bodyWeightKg: MetricAvg;
  sleepMinutes: MetricAvg;
  proteinG: MetricAvg;
  proteinAdherence: MetricAvg;
  kcal: MetricAvg;
  calorieAdherence: MetricAvg;
}

export interface TrainingBodyOverlay {
  window: TrendWindow;
  unit: WeightUnit;
  /** Monday-start weeks that intersect the window and the data span,
   *  ascending. Weeks inside the data span with no data still appear, with
   *  null averages. */
  weeks: OverlayWeek[];
  /** Averages over the window's training days. */
  trainingDays: DaySplit;
  /** Averages over days with body/nutrition data but no workout. */
  restDays: DaySplit;
}

interface Accumulator {
  weight: number[];
  sleep: number[];
  protein: number[];
  proteinAdherence: number[];
  kcal: number[];
  calorieAdherence: number[];
}

function newAccumulator(): Accumulator {
  return { weight: [], sleep: [], protein: [], proteinAdherence: [], kcal: [], calorieAdherence: [] };
}

const round0 = (v: number) => Math.round(v);
const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

function metricAvg(values: readonly number[], round: (v: number) => number): MetricAvg {
  if (values.length === 0) return { avg: null, n: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { avg: round(mean), n: values.length };
}

function toSplit(acc: Accumulator, days: number): DaySplit {
  return {
    days,
    bodyWeightKg: metricAvg(acc.weight, round2),
    sleepMinutes: metricAvg(acc.sleep, round0),
    proteinG: metricAvg(acc.protein, round1),
    proteinAdherence: metricAvg(acc.proteinAdherence, round3),
    kcal: metricAvg(acc.kcal, round0),
    calorieAdherence: metricAvg(acc.calorieAdherence, round3),
  };
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** One value per date; duplicate dates are averaged (a day has one weight and
 *  one night of sleep, however many sources reported them). */
function averageByDate(points: readonly { date: string; value: number }[]): Map<string, number> {
  const sums = new Map<string, { sum: number; n: number }>();
  for (const p of points) {
    if (!DATE_KEY.test(p.date) || !Number.isFinite(p.value)) continue;
    const cur = sums.get(p.date);
    if (cur) {
      cur.sum += p.value;
      cur.n += 1;
    } else {
      sums.set(p.date, { sum: p.value, n: 1 });
    }
  }
  const out = new Map<string, number>();
  for (const [date, { sum, n }] of sums) out.set(date, sum / n);
  return out;
}

interface MergedNutrition {
  kcal: number | null;
  proteinG: number | null;
  calorieTargetKcal: number | null;
  proteinTargetG: number | null;
}

/** One entry per date; duplicate dates sum their consumed values (partial
 *  logs of one day) and keep the first target seen. */
function mergeNutrition(days: readonly TrendNutritionDay[]): Map<string, MergedNutrition> {
  const out = new Map<string, MergedNutrition>();
  for (const d of days) {
    if (!DATE_KEY.test(d.date)) continue;
    const cur = out.get(d.date);
    const kcal = typeof d.kcal === "number" && Number.isFinite(d.kcal) ? d.kcal : null;
    const proteinG = typeof d.proteinG === "number" && Number.isFinite(d.proteinG) ? d.proteinG : null;
    if (!cur) {
      out.set(d.date, {
        kcal,
        proteinG,
        calorieTargetKcal: d.calorieTargetKcal ?? null,
        proteinTargetG: d.proteinTargetG ?? null,
      });
      continue;
    }
    cur.kcal = cur.kcal === null ? kcal : kcal === null ? cur.kcal : cur.kcal + kcal;
    cur.proteinG = cur.proteinG === null ? proteinG : proteinG === null ? cur.proteinG : cur.proteinG + proteinG;
    if (cur.calorieTargetKcal === null) cur.calorieTargetKcal = d.calorieTargetKcal ?? null;
    if (cur.proteinTargetG === null) cur.proteinTargetG = d.proteinTargetG ?? null;
  }
  for (const [date, day] of out) if (day.kcal === null && day.proteinG === null) out.delete(date);
  return out;
}

function feedDay(
  acc: Accumulator,
  date: string,
  weightByDate: ReadonlyMap<string, number>,
  sleepByDate: ReadonlyMap<string, number>,
  nutritionByDate: ReadonlyMap<string, MergedNutrition>,
): void {
  const w = weightByDate.get(date);
  if (w !== undefined) acc.weight.push(w);
  const sl = sleepByDate.get(date);
  if (sl !== undefined) acc.sleep.push(sl);
  const n = nutritionByDate.get(date);
  if (!n) return;
  if (n.kcal !== null) {
    acc.kcal.push(n.kcal);
    if (n.calorieTargetKcal !== null && n.calorieTargetKcal > 0) {
      acc.calorieAdherence.push(n.kcal / n.calorieTargetKcal);
    }
  }
  if (n.proteinG !== null) {
    acc.protein.push(n.proteinG);
    if (n.proteinTargetG !== null && n.proteinTargetG > 0) {
      acc.proteinAdherence.push(n.proteinG / n.proteinTargetG);
    }
  }
}

export function trainingBodyOverlay(
  sessions: readonly WorkoutSession[],
  window: TrendWindow,
  unit: WeightUnit,
  inputs: TrendBodyInputs = {},
): TrainingBodyOverlay {
  const empty = (): TrainingBodyOverlay => ({
    window,
    unit,
    weeks: [],
    trainingDays: toSplit(newAccumulator(), 0),
    restDays: toSplit(newAccumulator(), 0),
  });
  if (window.from > window.to) return empty();

  const inWindow = sessionsInWindow(sessions, window);
  const weightByDate = averageByDate(
    (inputs.weight ?? []).filter(w => w.kg > 0).map((w) => ({ date: w.date, value: w.kg })),
  );
  const sleepByDate = averageByDate(
    (inputs.sleep ?? []).filter(s => s.minutes >= 0).map((s) => ({ date: s.date, value: s.minutes })),
  );
  const nutritionByDate = mergeNutrition(inputs.nutrition ?? []);

  // Every date that carries any data inside the window. The week loop and the
  // day split are bounded by this span, so an "all" window over sparse data
  // stays small, and missing days are never invented as zeros.
  const relevant = new Set<string>();
  const sessionDates = new Set<string>();
  for (const s of inWindow) {
    sessionDates.add(s.date);
    relevant.add(s.date);
  }
  for (const map of [weightByDate, sleepByDate, nutritionByDate]) {
    for (const date of map.keys()) {
      if (date >= window.from && date <= window.to) relevant.add(date);
    }
  }
  if (relevant.size === 0) return empty();

  // Relevant dates are already inside the window, so the data span is bounded
  // by the data itself, not by the (possibly year-0) window edges.
  const sorted = [...relevant].sort();
  const dataFrom = sorted[0]!;
  const dataTo = sorted[sorted.length - 1]!;

  const byWeek = new Map<string, WorkoutSession[]>();
  for (const s of inWindow) {
    const monday = weekStart(s.date);
    const bucket = byWeek.get(monday) ?? [];
    bucket.push(s);
    byWeek.set(monday, bucket);
  }
  const weeks: OverlayWeek[] = [];
  for (let ws = weekStart(dataFrom); ws <= dataTo; ws = addDays(ws, 7)) {
    const we = addDays(ws, 6);
    const lo = ws < window.from ? window.from : ws;
    const hi = we > window.to ? window.to : we;
    if (lo > hi) continue;
    const weekSessions = byWeek.get(ws) ?? [];
    const acc = newAccumulator();
    for (let d = lo; d <= hi; d = addDays(d, 1)) {
      feedDay(acc, d, weightByDate, sleepByDate, nutritionByDate);
    }
    weeks.push({
      weekStart: ws,
      weekEnd: we,
      trainingDays: new Set(weekSessions.map((s) => s.date)).size,
      workoutIds: weekSessions.map((s) => s.id),
      weeklyVolume: roundWhole(weekSessions.reduce((sum, s) => sum + sessionVolume(s, unit), 0)),
      bodyWeightKg: metricAvg(acc.weight, round2),
      sleepMinutes: metricAvg(acc.sleep, round0),
      proteinG: metricAvg(acc.protein, round1),
      proteinAdherence: metricAvg(acc.proteinAdherence, round3),
      kcal: metricAvg(acc.kcal, round0),
      calorieAdherence: metricAvg(acc.calorieAdherence, round3),
    });
  }

  const training = newAccumulator();
  const rest = newAccumulator();
  let trainingDayCount = 0;
  let restDayCount = 0;
  for (const date of sorted) {
    if (sessionDates.has(date)) {
      trainingDayCount += 1;
      feedDay(training, date, weightByDate, sleepByDate, nutritionByDate);
    } else {
      restDayCount += 1;
      feedDay(rest, date, weightByDate, sleepByDate, nutritionByDate);
    }
  }

  return {
    window,
    unit,
    weeks,
    trainingDays: toSplit(training, trainingDayCount),
    restDays: toSplit(rest, restDayCount),
  };
}

/* ── 12-calendar-month consistency heatmap ───────────────────────────────── */

/** Compare equally weighted weekly averages. Omit empty gaps and report how
 * many weeks actually contributed to each metric, including partial weeks. */
export function compareTrainingWeeks(overlay: TrainingBodyOverlay) {
  function summarize(training: boolean) {
    const weeks = overlay.weeks.filter(w => (w.trainingDays > 0) === training &&
      (training || w.bodyWeightKg.n + w.sleepMinutes.n + w.kcal.n + w.proteinG.n > 0));
    const mean = (key: keyof Omit<OverlayWeek, "weekStart" | "weekEnd" | "trainingDays" | "workoutIds" | "weeklyVolume">,
      round: (value: number) => number) =>
      metricAvg(weeks.flatMap(w => w[key].avg ?? []), round);
    return {
      weeks: weeks.length, volume: metricAvg(weeks.map(w => w.weeklyVolume), round0),
      bodyWeightKg: mean("bodyWeightKg", round2), sleepMinutes: mean("sleepMinutes", round0),
      proteinG: mean("proteinG", round1), kcal: mean("kcal", round0),
      proteinAdherence: mean("proteinAdherence", round3), calorieAdherence: mean("calorieAdherence", round3),
    };
  }
  return { training: summarize(true), rest: summarize(false) };
}

export interface HeatmapDay {
  date: string;
  /** Live sessions that day. */
  count: number;
  /** Whole display unit. */
  volume: number;
  /** 0..1: the day's volume over the year's maximum daily volume (3-decimal
   *  rounding). Rest days are a genuine 0. */
  intensity: number;
  workoutIds: string[];
}

export interface HeatmapMonth {
  /** 1–12. */
  month: number;
  /** "YYYY-MM". */
  key: string;
  /** Calendar days through the requested cutoff, ascending. */
  days: HeatmapDay[];
}

export interface ConsistencyHeatmap {
  year: number;
  unit: WeightUnit;
  /** Twelve chronological months through the supplied year or end date. */
  months: HeatmapMonth[];
  /** Whole display unit. */
  maxDailyVolume: number;
  totalWorkouts: number;
  activeDays: number;
}

export function consistencyHeatmap(
  sessions: readonly WorkoutSession[],
  end: number | string,
  unit: WeightUnit,
): ConsistencyHeatmap {
  const to = typeof end === "number" ? pad4(end) + "-12-31" : end;
  const year = Number(to.slice(0, 4));
  const from = subtractMonths(to.slice(0, 8) + "01", 11);
  const inYear = sessionsInWindow(sessions, { from, to });
  const byDate = new Map<string, { volume: number; ids: string[] }>();
  for (const s of inYear) {
    const cur = byDate.get(s.date);
    if (cur) {
      cur.volume += sessionVolume(s, unit);
      cur.ids.push(s.id);
    } else {
      byDate.set(s.date, { volume: sessionVolume(s, unit), ids: [s.id] });
    }
  }
  let maxRaw = 0;
  for (const entry of byDate.values()) if (entry.volume > maxRaw) maxRaw = entry.volume;

  const months: HeatmapMonth[] = [];
  for (let i = 11; i >= 0; i--) {
    const key = subtractMonths(to, i).slice(0, 7);
    const m = Number(key.slice(5));
    const daysInMonth = i ? new Date(Number(key.slice(0, 4)), m, 0).getDate() : Number(to.slice(8));
    const days: HeatmapDay[] = [];
    for (let d = 1; d <= daysInMonth; d += 1) {
      const date = key + "-" + pad2(d);
      const entry = byDate.get(date);
      const raw = entry ? entry.volume : 0;
      days.push({
        date,
        count: entry ? entry.ids.length : 0,
        volume: roundWhole(raw),
        intensity: raw > 0 && maxRaw > 0 ? Math.round((raw / maxRaw) * 1000) / 1000 : 0,
        workoutIds: entry ? entry.ids : [],
      });
    }
    months.push({ month: m, key, days });
  }

  return {
    year,
    unit,
    months,
    maxDailyVolume: roundWhole(maxRaw),
    totalWorkouts: inYear.length,
    activeDays: byDate.size,
  };
}
