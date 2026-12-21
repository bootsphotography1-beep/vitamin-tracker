import { msg, t } from "../../i18n";
import { countedSets, liveSessions } from "./stats";
import { focusRange } from "./muscleFocus";
import { byId } from "./workout";
import type { MuscleGroup, WorkoutSession } from "./types";

/**
 * Muscle map (build 158, Train hub): how hard each muscle was worked in one
 * workout, a week or a month, from logged sets only.
 *
 * Each counted set (completed working, drop or failure; warm-ups never count)
 * gives a full set to every primary muscle of its exercise and half a set to
 * every secondary one. The weighted total sets the muscle's level against
 * fixed per-scope bands, so a light week looks light instead of being
 * stretched to fill the scale.
 */
export type MapScope = "workout" | "week" | "month";

/** 0 not worked, 1 light, 2 moderate, 3 strong, 4 max. */
export type MuscleLevel = 0 | 1 | 2 | 3 | 4;

export const LEVEL_LABELS = [msg("Not worked"), msg("Light"), msg("Moderate"), msg("Strong"), msg("Max")] as const;

/** Weighted sets at which a muscle reaches Moderate, Strong and Max. */
export const LEVEL_BANDS: Record<MapScope, readonly [number, number, number]> = {
  // Equal steps, scaled to two sessions per week and four weeks per month.
  workout: [2, 4, 6],
  week: [4, 8, 12],
  month: [16, 32, 48],
};

export interface MuscleLoad {
  /** Weighted sets: primary 1, secondary 0.5. */
  sets: number;
  /** Whether any exercise worked it as a primary mover. */
  primary: boolean;
  level: MuscleLevel;
}

export interface MuscleMapData {
  scope: MapScope;
  /** The workouts counted. */
  workouts: number;
  muscles: Partial<Record<MuscleGroup, MuscleLoad>>;
  /** Worked muscles, most weighted sets first. */
  ranking: MuscleGroup[];
}

export function levelFor(sets: number, scope: MapScope): MuscleLevel {
  if (sets <= 0) return 0;
  // Secondary work is already discounted when credited.
  const [moderate, strong, max] = LEVEL_BANDS[scope];
  if (sets >= max) return 4;
  if (sets >= strong) return 3;
  if (sets >= moderate) return 2;
  return 1;
}

/** Finished, not deleted workouts, newest first. */
export function recentWorkouts(all: readonly WorkoutSession[], limit = 12): WorkoutSession[] {
  return liveSessions(all)
    .filter((s) => s.exercises.some((e) => countedSets(e.sets).length > 0))
    .sort((a, b) => (b.date === a.date ? (b.endedAt ?? "").localeCompare(a.endedAt ?? "") : b.date.localeCompare(a.date)))
    .slice(0, limit);
}

export function muscleMap(sessions: readonly WorkoutSession[], scope: MapScope): MuscleMapData {
  const sets = new Map<MuscleGroup, number>();
  const primary = new Set<MuscleGroup>();
  let workouts = 0;
  for (const session of sessions) {
    let counted = false;
    for (const entry of session.exercises) {
      const n = countedSets(entry.sets).length;
      if (!n) continue;
      counted = true;
      const exercise = byId.get(entry.exerciseId);
      if (!exercise) continue;
      const credit = new Map<MuscleGroup, number>();
      for (const m of exercise.secondary) credit.set(m, 0.5);
      for (const m of exercise.primary) {
        credit.set(m, 1);
        primary.add(m);
      }
      credit.forEach((w, m) => sets.set(m, (sets.get(m) ?? 0) + w * n));
    }
    if (counted) workouts += 1;
  }
  const muscles: Partial<Record<MuscleGroup, MuscleLoad>> = {};
  sets.forEach((value, m) => {
    const rounded = Math.round(value * 10) / 10;
    muscles[m] = { sets: rounded, primary: primary.has(m), level: levelFor(rounded, scope) };
  });
  const ranking = [...sets.keys()].sort((a, b) => (sets.get(b) ?? 0) - (sets.get(a) ?? 0));
  return { scope, workouts, muscles, ranking };
}

/** The map for one workout, or for the week or month that contains `today`. */
export function muscleMapFor(
  all: readonly WorkoutSession[],
  scope: MapScope,
  today: string,
  workoutId?: string | null,
): MuscleMapData {
  if (scope === "workout") {
    const session = recentWorkouts(all, Number.MAX_SAFE_INTEGER).find((s) => s.id === workoutId);
    return muscleMap(session ? [session] : [], "workout");
  }
  const { start, end } = focusRange(today, scope);
  return muscleMap(liveSessions(all).filter((s) => s.date >= start && s.date <= end), scope);
}

const MUSCLE_NAMES: Record<MuscleGroup, string> = {
  chest: msg("Chest"),
  "upper-back": msg("Upper back"),
  lats: msg("Lats"),
  shoulders: msg("Shoulders"),
  "rear-delts": msg("Rear delts"),
  biceps: msg("Biceps"),
  triceps: msg("Triceps"),
  forearms: msg("Forearms"),
  core: msg("Core"),
  quads: msg("Quads"),
  hamstrings: msg("Hamstrings"),
  glutes: msg("Glutes"),
  calves: msg("Calves"),
  adductors: msg("Adductors"),
};

export function muscleName(m: MuscleGroup): string {
  return t(MUSCLE_NAMES[m]);
}
