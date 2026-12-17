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
 * stretched to fill the scale. A muscle that only ever came up as a secondary
 * mover is always Light: that is the yellow on the map.
 */
export type MapScope = "workout" | "week" | "month";

/** 0 not worked, 1 light, 2 moderate, 3 strong, 4 max. */
export type MuscleLevel = 0 | 1 | 2 | 3 | 4;

export const LEVEL_LABELS = ["Not worked", "Light", "Moderate", "Strong", "Max"] as const;

/** Weighted sets at which a muscle reaches Moderate, Strong and Max. */
export const LEVEL_BANDS: Record<MapScope, readonly [number, number, number]> = {
  // One session: 3 sets is a real dose, 9 or more is everything that muscle had.
  workout: [3, 6, 9],
  // A week: about 10 to 20 hard sets per muscle is the usual growth range.
  week: [4, 10, 16],
  // A month: the weekly bands over about four weeks.
  month: [16, 40, 64],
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

export function levelFor(sets: number, primary: boolean, scope: MapScope): MuscleLevel {
  if (sets <= 0) return 0;
  if (!primary) return 1;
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
    muscles[m] = { sets: rounded, primary: primary.has(m), level: levelFor(rounded, primary.has(m), scope) };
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
  chest: "Chest",
  "upper-back": "Upper back",
  lats: "Lats",
  shoulders: "Shoulders",
  "rear-delts": "Rear delts",
  biceps: "Biceps",
  triceps: "Triceps",
  forearms: "Forearms",
  core: "Core",
  quads: "Quads",
  hamstrings: "Hamstrings",
  glutes: "Glutes",
  calves: "Calves",
  adductors: "Adductors",
};

export function muscleName(m: MuscleGroup): string {
  return MUSCLE_NAMES[m];
}
