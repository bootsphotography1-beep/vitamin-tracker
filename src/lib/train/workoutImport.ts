import { COACH_STORAGE_KEY } from "../coach/types";
import { hashValue } from "../hash";
import { matchWorkoutExercise } from "./exerciseMatch";
import type { WorkoutSource } from "./exportGuides";
import type { Exercise, WeightUnit, WorkoutSession } from "./types";
import { allExercises, customExercise, registerCustomExercises, type Training } from "./workout";
import { parseWorkoutCsv, type CsvProblem } from "./workoutCsv";

export interface WorkoutImportOptions {
  /** For unitless exports (especially Strong), ask the user to confirm this before applying. */
  defaultUnit?: WeightUnit;
  dateOrder?: "MDY" | "DMY";
  /** Source name to a catalog or registered custom exercise ID. */
  matches?: ReadonlyMap<string, string>;
}

export interface WorkoutImportPreview {
  source: WorkoutSource;
  defaultUnit: WeightUnit;
  assumedUnitSets: number;
  workouts: number;
  sets: number;
  dateRange: { from: string; to: string } | null;
  unmatched: string[];
  problems: CsvProblem[];
  duplicateWorkouts: number;
  sessions: WorkoutSession[];
  customExercises: Exercise[];
}

function sessionKey(session: WorkoutSession) {
  return hashValue([session.date, Date.parse(session.startedAt), session.exercises.map(e =>
    [e.exerciseId, e.sets.map(s => [s.kind, s.reps, s.load])])]);
}

function newSessions(data: Training, sessions: WorkoutSession[]) {
  // Also respect tombstones and sessions the user has edited since a previous import.
  const ids = new Set(data.sessions.map(s => s.id));
  const keys = new Set(data.sessions.filter(s => s.endedAt).map(sessionKey));
  return sessions.filter(s => {
    const key = sessionKey(s);
    if (ids.has(s.id) || keys.has(key)) return false;
    ids.add(s.id);
    keys.add(key);
    return true;
  });
}

/** No registration, storage or sync during preview. Pass the same name overrides when re-previewing. */
export function previewWorkoutImport(data: Training, source: WorkoutSource, csv: string,
  options: WorkoutImportOptions = {}): WorkoutImportPreview {
  const defaultUnit = options.defaultUnit ?? data.settings.unit;
  const { sets, problems } = parseWorkoutCsv(source, csv, defaultUnit, options.dateOrder);
  const catalog = allExercises(data);
  const cache = new Map<string, Exercise>();
  const custom = new Map<string, Exercise>();
  const grouped = new Map<string, WorkoutSession>();
  const assumed = new Map<string, number>();
  for (const row of sets) {
    const id = "csv-" + source + "-" + hashValue([row.date, row.start, row.title, row.workoutNumber]);
    let session = grouped.get(id);
    if (!session) {
      session = { id, date: row.date, startedAt: row.start, endedAt: row.end, updatedAt: row.end,
        untimed: row.start === row.end, name: row.title || undefined, note: row.workoutNote || undefined,
        editVersion: 1, deletedAt: null, deload: false, exercises: [] };
      grouped.set(id, session);
    }
    if (row.assumedUnit) assumed.set(id, (assumed.get(id) ?? 0) + 1);
    const name = row.exercise.replace(/\s+/g, " ");
    let exercise = cache.get(name);
    if (!exercise) {
      const override = options.matches?.get(name);
      exercise = catalog.find(e => e.id === override) ?? matchWorkoutExercise(name, catalog);
      if (!exercise) {
        const customId = "custom-csv-" + hashValue(name.toLowerCase());
        // No muscle attribution until the user maps an unknown lift. Allow both unloaded and weighted sets.
        exercise = { ...customExercise({ name, primary: "core", equipment: "bodyweight" }, customId)!,
          name, primary: [], loadKind: "bodyweight-plus" };
        custom.set(customId, exercise);
      }
      cache.set(name, exercise);
    }
    let lift = session.exercises.find(e => e.exerciseId === exercise.id && e.supersetId === row.supersetId);
    if (!lift) {
      lift = { exerciseId: exercise.id, supersetId: row.supersetId, sets: [] };
      session.exercises.push(lift);
    }
    if (row.note && lift.note !== row.note) lift.note = lift.note ? lift.note + "\n" + row.note : row.note;
    lift.sets.push({ id: id + "-" + session.exercises.indexOf(lift) + "-" + lift.sets.length,
      kind: row.kind, rir: row.rir, load: row.load, reps: row.reps, completedAt: row.end });
  }

  const sessions = newSessions(data, [...grouped.values()]).sort((a, b) => a.date.localeCompare(b.date));
  const lifts = sessions.flatMap(s => s.exercises);
  const used = new Set(lifts.map(e => e.exerciseId));
  const customExercises = [...custom.values()].filter(e => used.has(e.id));
  return { source, defaultUnit, assumedUnitSets: sessions.reduce((n, s) => n + (assumed.get(s.id) ?? 0), 0),
    sessions, customExercises, problems, duplicateWorkouts: grouped.size - sessions.length,
    workouts: sessions.length, sets: lifts.reduce((n, e) => n + e.sets.length, 0),
    dateRange: sessions.length ? { from: sessions[0].date, to: sessions[sessions.length - 1].date } : null,
    unmatched: customExercises.map(e => e.name) };
}

/** Recheck the latest store at confirmation. Existing sessions, draft and sync preferences are untouched. */
export function applyWorkoutImport(data: Training, preview: WorkoutImportPreview): Training {
  const sessions = newSessions(data, preview.sessions);
  if (!sessions.length) return data;
  const used = new Set(sessions.flatMap(s => s.exercises.map(e => e.exerciseId)));
  const existing = data.customExercises ?? [];
  const additions = preview.customExercises.filter(e => used.has(e.id) && !existing.some(x => x.id === e.id));
  return { ...data, sessions: [...data.sessions, ...sessions],
    customExercises: additions.length ? [...existing, ...additions] : data.customExercises };
}

/** Call once in the confirmation handler, then setData(result). A quota error throws before any registration.
 * The existing provider owns opt-in workout sync. This function makes no network requests. */
export function saveWorkoutImport(data: Training, preview: WorkoutImportPreview, storage: Pick<Storage, "setItem"> = localStorage): Training {
  const next = applyWorkoutImport(data, preview);
  if (next !== data) {
    storage.setItem(COACH_STORAGE_KEY, JSON.stringify(next));
    registerCustomExercises(next.customExercises);
  }
  return next;
}
