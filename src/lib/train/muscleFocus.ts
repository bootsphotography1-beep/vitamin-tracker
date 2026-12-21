import { t } from "../../i18n";
import { addDays } from "../dates";
import { countedSets, liveSessions, weekStart } from "./stats";
import { byId } from "./workout";
import type { MuscleGroup, WorkoutSession } from "./types";

/**
 * Muscle focus (build 158, Train hub polar chart): how much of a week's or a
 * month's training went to each muscle group, from logged workouts only.
 *
 * Each completed working, drop or failure set (warm-ups never count, see
 * `countedSets`) gives a full set to every primary muscle of its exercise and
 * half a set to every secondary one. Muscles fold into nine readable axes.
 */
export type FocusPeriod = "week" | "month";

export interface FocusAxisDef {
  id: string;
  label: string;
  muscles: readonly MuscleGroup[];
}

/** Clockwise from the top: upper body first, then core, then the legs. */
export const FOCUS_AXES: readonly FocusAxisDef[] = [
  { id: "chest", get label() { return t("Chest"); }, muscles: ["chest"] },
  { id: "shoulders", get label() { return t("Shoulders"); }, muscles: ["shoulders", "rear-delts"] },
  { id: "arms", get label() { return t("Arms"); }, muscles: ["biceps", "triceps", "forearms"] },
  { id: "core", get label() { return t("Core"); }, muscles: ["core"] },
  { id: "quads", get label() { return t("Quads"); }, muscles: ["quads", "adductors"] },
  { id: "calves", get label() { return t("Calves"); }, muscles: ["calves"] },
  { id: "hamstrings", get label() { return t("Hamstrings"); }, muscles: ["hamstrings"] },
  { id: "glutes", get label() { return t("Glutes"); }, muscles: ["glutes"] },
  { id: "back", get label() { return t.ctx("muscle", "Back"); }, muscles: ["upper-back", "lats"] },
];

const AXIS_OF = new Map<MuscleGroup, string>();
for (const axis of FOCUS_AXES) for (const m of axis.muscles) AXIS_OF.set(m, axis.id);

export interface FocusAxis {
  id: string;
  label: string;
  /** Weighted sets (primary 1, secondary 0.5), to one decimal. */
  sets: number;
  /** Share of the period's weighted sets, 0..1. */
  share: number;
  /** Size against the most-worked axis, 0..1: the wedge's reach on the chart. */
  reach: number;
}

export interface MuscleFocus {
  period: FocusPeriod;
  start: string;
  end: string;
  workouts: number;
  /** Counted (unweighted) sets in the period. */
  sets: number;
  axes: FocusAxis[];
  /** Axis ids from most to least worked, worked axes only. */
  ranking: string[];
}

/** First and last day (YYYY-MM-DD) of the period that contains `today`. Weeks run Monday to Sunday. */
export function focusRange(today: string, period: FocusPeriod): { start: string; end: string } {
  if (period === "week") {
    const start = weekStart(today);
    return { start, end: addDays(start, 6) };
  }
  const [y, m] = today.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  const month = today.slice(0, 7);
  return { start: month + "-01", end: month + "-" + String(last).padStart(2, "0") };
}

export function muscleFocus(all: readonly WorkoutSession[], today: string, period: FocusPeriod): MuscleFocus {
  const { start, end } = focusRange(today, period);
  const sessions = liveSessions(all).filter((s) => s.date >= start && s.date <= end);
  const weighted = new Map<string, number>();
  let sets = 0;
  for (const session of sessions) {
    for (const entry of session.exercises) {
      const n = countedSets(entry.sets).length;
      if (!n) continue;
      sets += n;
      const exercise = byId.get(entry.exerciseId);
      if (!exercise) continue;
      // An axis is credited once per exercise, at its strongest role (two primary arm muscles do not double count).
      const credit = new Map<string, number>();
      for (const m of exercise.secondary) {
        const axis = AXIS_OF.get(m);
        if (axis) credit.set(axis, Math.max(credit.get(axis) ?? 0, 0.5));
      }
      for (const m of exercise.primary) {
        const axis = AXIS_OF.get(m);
        if (axis) credit.set(axis, 1);
      }
      credit.forEach((w, axis) => weighted.set(axis, (weighted.get(axis) ?? 0) + w * n));
    }
  }
  const total = [...weighted.values()].reduce((a, b) => a + b, 0);
  const most = Math.max(0, ...weighted.values());
  const axes = FOCUS_AXES.map((axis) => {
    const value = weighted.get(axis.id) ?? 0;
    return {
      id: axis.id,
      label: axis.label,
      sets: Math.round(value * 10) / 10,
      share: total > 0 ? value / total : 0,
      reach: most > 0 ? value / most : 0,
    };
  });
  const ranking = axes.filter((a) => a.sets > 0).sort((a, b) => b.sets - a.sets).map((a) => a.id);
  return { period, start, end, workouts: sessions.length, sets, axes, ranking };
}

/** "12 sets", "1 set", "4.5 sets". */
export function formatFocusSets(value: number): string {
  const text = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return t("{value, plural, one {{count} set} other {{count} sets}}", { value, count: text });
}
