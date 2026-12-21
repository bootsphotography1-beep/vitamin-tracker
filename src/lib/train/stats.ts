import { formatNumber, t } from "../../i18n";
import { addDays } from "../dates";
import { exercises } from "./catalog";
import { newRecords, type LiftRecord } from "./progress";
import type { LoggedSet, MuscleGroup, WeightUnit, WorkoutSession } from "./types";
import { kgToDisplayHalf, kgToDisplayWhole, roundWhole, volumeIn } from "./units";

const byId = new Map(exercises.map(e => [e.id, e]));

/** Monday of the week that contains `day` (YYYY-MM-DD). Weeks run Monday to Sunday, like the calendar. */
export function weekStart(day: string): string {
  const d = new Date(day + "T12:00");
  return addDays(day, -((d.getDay() + 6) % 7));
}

export function liveSessions(sessions: readonly WorkoutSession[]): WorkoutSession[] {
  return sessions.filter(s => !s.deletedAt && s.endedAt);
}

/** Sets that count toward volume and stats: completed working, drop and failure sets (warm-ups never count). */
export function countedSets(sets: readonly LoggedSet[]): LoggedSet[] {
  return sets.filter(s => s.kind !== "warmup" && s.reps > 0 && !!s.completedAt);
}

/** A session's volume in the display unit, unrounded (round only the final total). */
export function sessionVolume(session: WorkoutSession, unit: WeightUnit): number {
  return session.exercises.reduce((sum, e) => sum + volumeIn(countedSets(e.sets), unit), 0);
}

export function sessionMinutes(session: WorkoutSession): number {
  if (!session.endedAt || session.untimed) return 0;
  if (session.durationSeconds && session.durationSeconds > 0) return Math.max(1, Math.round(session.durationSeconds / 60));
  return Math.max(1, Math.round((Date.parse(session.endedAt) - Date.parse(session.startedAt)) / 60000));
}

export function sessionDurationLabel(session: WorkoutSession): string {
  return session.untimed ? t("Quick log") : t("{minutes} min", { minutes: sessionMinutes(session) });
}

/** Body regions on the weekly stats card. */
export type Region = "Legs & glutes" | "Chest" | "Back" | "Arms, shoulders & core";
const REGION: Record<MuscleGroup, Region> = {
  quads: "Legs & glutes", hamstrings: "Legs & glutes", glutes: "Legs & glutes", calves: "Legs & glutes", adductors: "Legs & glutes",
  chest: "Chest",
  "upper-back": "Back", lats: "Back", "rear-delts": "Back",
  shoulders: "Arms, shoulders & core", biceps: "Arms, shoulders & core", triceps: "Arms, shoulders & core",
  forearms: "Arms, shoulders & core", core: "Arms, shoulders & core",
};
export const REGIONS: Region[] = ["Legs & glutes", "Chest", "Back", "Arms, shoulders & core"];

export interface WeekPR {
  exerciseId: string;
  /** "Heaviest weight", "Best set volume" or "Best session volume". */
  label: string;
  kind: LiftRecord["kind"];
  basis: LiftRecord["basis"];
  /** In the display unit: weight PRs to 0.5, volume PRs whole. */
  value: number;
  gain: number;
  /** Detail line, e.g. "6 reps" or "22 kg × 10". */
  detail: string;
  sessionId: string;
  date: string;
}

export interface WeekStats {
  start: string;
  end: string;
  unit: WeightUnit;
  /** Whole number, display unit. */
  volume: number;
  /** Change vs the week before, whole number (can be negative). */
  delta: number;
  workouts: number;
  sets: number;
  minutes: number;
  /** Monday..Sunday volumes, display unit, unrounded. */
  days: number[];
  /** Mean volume of the days that had a workout, whole number; 0 when none. */
  average: number;
  regions: { region: Region; sets: number }[];
  /** Every muscle touched (primary or secondary) this week. */
  muscles: Set<MuscleGroup>;
  prs: WeekPR[];
}

/**
 * The PRs a session set: at most one per exercise (heaviest weight first, then
 * best set volume, then best session volume), and never on the first time an
 * exercise is logged, since there is nothing to beat yet. Compared in kg.
 */
export function sessionPRs(session: WorkoutSession, history: readonly WorkoutSession[]): LiftRecord[] {
  const rank = (r: LiftRecord) => (r.kind === "heaviest" ? 0 : r.basis === "set" ? 1 : 2);
  const best = new Map<string, LiftRecord>();
  for (const r of newRecords(session, history as WorkoutSession[])) {
    if (!(r.previous > 0)) continue;
    const kept = best.get(r.exerciseId);
    if (!kept || rank(r) < rank(kept)) best.set(r.exerciseId, r);
  }
  return [...best.values()];
}

function prLabel(r: LiftRecord): string {
  return r.kind === "heaviest" ? t("Heaviest weight") : r.basis === "session" ? t("Best session volume") : t("Best set volume");
}

/** Stats for the week starting on `start` (a Monday). PRs compare in kg against everything logged before. */
export function weekStats(all: readonly WorkoutSession[], start: string, unit: WeightUnit): WeekStats {
  const sessions = liveSessions(all).sort((a, b) => (a.endedAt! < b.endedAt! ? -1 : 1));
  const end = addDays(start, 6);
  const inWeek = (s: WorkoutSession, from: string, to: string) => s.date >= from && s.date <= to;
  const week = sessions.filter(s => inWeek(s, start, end));
  const prior = sessions.filter(s => inWeek(s, addDays(start, -7), addDays(start, -1)));
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(start, i);
    return week.filter(s => s.date === day).reduce((sum, s) => sum + sessionVolume(s, unit), 0);
  });
  const total = days.reduce((a, b) => a + b, 0);
  const active = days.filter(v => v > 0);
  const regionSets = new Map<Region, number>();
  const muscles = new Set<MuscleGroup>();
  let sets = 0;
  for (const s of week) for (const e of s.exercises) {
    const n = countedSets(e.sets).length;
    sets += n;
    const ex = byId.get(e.exerciseId);
    if (!ex || !n) continue;
    ex.primary.forEach(m => muscles.add(m));
    ex.secondary.forEach(m => muscles.add(m));
    const region = REGION[ex.primary[0]];
    regionSets.set(region, (regionSets.get(region) ?? 0) + n);
  }
  // One row per exercise for the week: heaviest beats set volume beats session volume,
  // and a later session replaces an earlier one of the same kind.
  const rank = (p: WeekPR) => (p.kind === "heaviest" ? 0 : p.basis === "set" ? 1 : 2);
  const perExercise = new Map<string, WeekPR>();
  for (const s of week) {
    const history = sessions.filter(h => h.endedAt! < s.endedAt!);
    for (const r of sessionPRs(s, history)) {
      const weight = r.kind === "heaviest";
      const value = weight ? kgToDisplayHalf(r.value, unit) : kgToDisplayWhole(r.value, unit);
      const before = weight ? kgToDisplayHalf(r.previous, unit) : kgToDisplayWhole(r.previous, unit);
      const load = r.set.load;
      const detail = weight
        ? t("{n} reps", { n: r.set.reps })
        : r.basis === "session"
          ? t("{n} sets", { n: countedSets(s.exercises.find(e => e.exerciseId === r.exerciseId)?.sets ?? []).length })
          : load
            ? t("{amount} {unit} × {reps}", { amount: load.amount, unit: load.unit === "kg" ? "kg" : "lbs", reps: r.set.reps })
            : String(r.set.reps);
      const pr: WeekPR = { exerciseId: r.exerciseId, label: prLabel(r), kind: r.kind, basis: r.basis, value,
        gain: Math.max(0, roundHalfOrWhole(value - before, weight)), detail, sessionId: s.id, date: s.date };
      const kept = perExercise.get(r.exerciseId);
      if (!kept || rank(pr) <= rank(kept)) perExercise.set(r.exerciseId, pr);
    }
  }
  const prs = [...perExercise.values()];
  return {
    start, end, unit,
    volume: roundWhole(total),
    delta: roundWhole(total) - roundWhole(prior.reduce((sum, s) => sum + sessionVolume(s, unit), 0)),
    workouts: week.length, sets,
    minutes: week.reduce((m, s) => m + sessionMinutes(s), 0),
    days, average: active.length ? roundWhole(total / active.length) : 0,
    regions: REGIONS.map(region => ({ region, sets: regionSets.get(region) ?? 0 })),
    muscles, prs,
  };
}

function roundHalfOrWhole(v: number, half: boolean) {
  return half ? Math.round(v * 2) / 2 : Math.round(v);
}

/** "2h 58m", "45m". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h ? t("{h}h {m}m", { h, m: String(m).padStart(2, "0") }) : t("{m}m", { m });
}

/** Compact bar label: 4,900 → "4.9k", 850 → "850". */
export function compact(value: number): string {
  if (value >= 1000) return formatNumber(Math.round(value / 100) / 10) + "k";
  return String(Math.round(value));
}

/**
 * Where the average label sits on the weekly chart (Fin's change 2): never on
 * top of a bar. Heights are fractions of the plot (0 bottom, 1 top). The label
 * goes above the taller of the tallest bar (plus its value label) and the
 * average line, or, if that would leave the plot, just below the average line
 * in a gap where no bar reaches.
 */
export function averageLabelPlacement(
  bars: readonly number[], average: number,
  opts: { labelHeight: number; valueLabelHeight: number; gap: number } = { labelHeight: 0.1, valueLabelHeight: 0.1, gap: 0.03 },
): { y: number; align: "above" } {
  const max = Math.max(0, ...bars);
  const top = Math.max(max + opts.valueLabelHeight, average) + opts.gap;
  return { y: Math.min(1 + opts.labelHeight, top), align: "above" };
}
