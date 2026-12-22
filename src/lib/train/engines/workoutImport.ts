import { COACH_STORAGE_KEY } from "../../coach/types";
import { hashString } from "../../hash";
import type { Exercise, SetKind, WeightUnit, WorkoutSession } from "../types";
import { allExercises, customExercise, registerCustomExercises, type Training } from "../workout";

/* Fallback for the workout import engine. See ./index.ts. Reads well-formed
 * exports from the three apps; the engine adds the odd dialects. */

export type WorkoutSource = "strong" | "hevy" | "fitnotes";
export interface CsvProblem { line: number; reason: "header" | "columns" | "date" | "exercise" | "reps" | "weight" | "unit" | "duplicate" }
export interface WorkoutImportOptions {
  /** For exports that never name a unit (Strong): the unit the person confirmed. */
  defaultUnit?: WeightUnit;
  dateOrder?: "MDY" | "DMY";
  /** Source exercise name to a catalog or custom exercise id. */
  matches?: ReadonlyMap<string, string>;
}
export interface WorkoutImportPreview {
  source: WorkoutSource; defaultUnit: WeightUnit; assumedUnitSets: number; workouts: number; sets: number;
  dateRange: { from: string; to: string } | null; unmatched: string[]; problems: CsvProblem[]; duplicateWorkouts: number;
  sessions: WorkoutSession[]; customExercises: Exercise[];
}

function readCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const head = input.split("\n", 1)[0];
  const cut = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i <= input.length; i++) {
    const c = input[i] ?? "\n";
    if (quoted && i < input.length) {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') { field += c; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === cut || c === "\n") {
      row.push(field.trim()); field = "";
      if (c === "\n") { if (row.some(Boolean)) rows.push(row); row = []; }
    } else field += c;
  }
  return rows;
}

/** Wall-clock time, read the same way in every browser. */
function readDate(raw: string, order: "MDY" | "DMY"): Date | null {
  const m = /^(?:(\d{4})[-/](\d\d?)[-/](\d\d?)|(\d\d?) ([a-z]{3})[a-z]* (\d{4})|(\d\d?)[./-](\d\d?)[./-](\d{4}))(?:,?[ T]+(\d\d?):(\d\d)(?::(\d\d))?\s*(am|pm)?)?/i.exec(raw);
  if (!m) return null;
  const [y, mo, d] = m[1] ? [+m[1], +m[2], +m[3]]
    : m[4] ? [+m[6], "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(m[5].toLowerCase()) / 3 + 1, +m[4]]
    : order === "DMY" ? [+m[9], +m[8], +m[7]] : [+m[9], +m[7], +m[8]];
  const hour = m[13] ? +m[10] % 12 + (/pm/i.test(m[13]) ? 12 : 0) : +(m[10] ?? 12);
  const at = new Date(y, mo - 1, d, hour, +(m[11] ?? 0), +(m[12] ?? 0));
  return at.getMonth() === mo - 1 && at.getDate() === d ? at : null;
}
/** "1h 5m" or "01:05:00" in seconds. */
function readDuration(raw: string): number {
  const clock = /^(\d+):(\d\d):(\d\d)$/.exec(raw);
  if (clock) return +clock[1] * 3600 + +clock[2] * 60 + +clock[3];
  const m = /^(?:(\d+)h)?\s*(?:(\d+)m(?:in)?)?\s*(?:(\d+)s)?$/i.exec(raw);
  return m ? +(m[1] ?? 0) * 3600 + +(m[2] ?? 0) * 60 + +(m[3] ?? 0) : 0;
}

const words = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").map(w => w.replace(/(?<=[a-z]{3})s$/, "")).sort();
const ALIASES: Record<string, string> = { "Squat (Barbell)": "barbell-back-squat", "Bent Over Row (Barbell)": "barbell-bent-over-row",
  "Romanian Deadlift (Barbell)": "barbell-rdl", "Triceps Pushdown (Cable - Straight Bar)": "cable-triceps-pushdown", "Triceps Pushdown": "cable-triceps-pushdown" };
function match(name: string, catalog: readonly Exercise[]): Exercise | undefined {
  const want = words(name).join(" ");
  const loose = words(name).filter(w => w !== "machine" && w !== "cable").join(" ");
  return catalog.find(e => words(e.name).join(" ") === want) ?? catalog.find(e => e.id === ALIASES[name])
    ?? catalog.find(e => words(e.name).join(" ") === loose);
}
const kindOf = (raw: string): SetKind => /^w/i.test(raw) ? "warmup" : /^d/i.test(raw) ? "drop" : /^f/i.test(raw) ? "failure" : "working";
const dayKey = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;

function fresh(data: Training, sessions: readonly WorkoutSession[]) {
  const known = new Set(data.sessions.map(s => s.id));
  return sessions.filter(s => !known.has(s.id));
}

/** Reads the file and saves nothing. */
export function previewWorkoutImport(data: Training, source: WorkoutSource, csv: string, options: WorkoutImportOptions = {}): WorkoutImportPreview {
  const defaultUnit = options.defaultUnit ?? data.settings.unit;
  const [head = [], ...rows] = readCsv(csv);
  const columns = head.map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const problems: CsvProblem[] = [];
  const preview: WorkoutImportPreview = { source, defaultUnit, assumedUnitSets: 0, workouts: 0, sets: 0, dateRange: null,
    unmatched: [], problems, duplicateWorkouts: 0, sessions: [], customExercises: [] };
  const names = { strong: ["date", "exercisename"], hevy: ["starttime", "exercisetitle"], fitnotes: ["date", "exercise"] }[source];
  if (![...names, "reps"].every(k => columns.includes(k))) { problems.push({ line: 1, reason: "header" }); return preview; }
  const weightColumn = columns.find(k => /^weight(kgs?|lbs?)?$/.test(k));
  const catalog = allExercises(data);
  const found = new Map<string, Exercise>(), custom = new Map<string, Exercise>(), sessions = new Map<string, WorkoutSession>();
  const assumed = new Map<string, number>();
  rows.forEach((row, i) => {
    const line = i + 2;
    const at = (key: string) => row[columns.indexOf(key)] ?? "";
    const start = readDate(at(names[0]), options.dateOrder ?? "MDY");
    if (!start) { problems.push({ line, reason: "date" }); return; }
    const name = at(names[1]);
    if (!name) { problems.push({ line, reason: "exercise" }); return; }
    const reps = Number(at("reps"));
    if (!Number.isInteger(reps) || reps < 1 || reps > 999) { problems.push({ line, reason: "reps" }); return; }
    const amount = Number((weightColumn ? at(weightColumn) : "").replace(",", ".") || 0);
    if (!Number.isFinite(amount) || amount < 0) { problems.push({ line, reason: "weight" }); return; }
    const named = (at("weightunit") || weightColumn?.slice(6) || "").toLowerCase();
    const unit: WeightUnit = named ? (named.startsWith("k") ? "kg" : "lb") : defaultUnit;
    const title = at("workoutname") || at("title");
    const id = `csv-${source}-${hashString(start.toISOString() + title)}`;
    let session = sessions.get(id);
    if (!session) {
      const last = readDate(at("endtime"), "MDY");
      const end = last && last > start ? last : new Date(start.getTime() + readDuration(at("duration")) * 1000);
      session = { id, name: title || undefined, date: dayKey(start), startedAt: start.toISOString(), endedAt: end.toISOString(), updatedAt: end.toISOString(),
        untimed: end.getTime() === start.getTime(), note: at("workoutnotes") || at("description") || undefined,
        editVersion: 1, deletedAt: null, deload: false, exercises: [] };
      sessions.set(id, session);
    }
    let exercise = found.get(name) ?? catalog.find(e => e.id === options.matches?.get(name)) ?? match(name, catalog);
    if (!exercise) {
      exercise = { ...customExercise({ name, primary: "core", equipment: "bodyweight" }, "custom-csv-" + hashString(name.toLowerCase()))!, primary: [], loadKind: "bodyweight-plus" };
      custom.set(exercise.id, exercise);
    }
    found.set(name, exercise);
    const lifts = session.exercises;
    let lift = lifts.find(e => e.exerciseId === exercise!.id);
    if (!lift) lifts.push(lift = { exerciseId: exercise.id, sets: [] });
    lift.sets.push({ id: `${id}-${lifts.indexOf(lift)}-${lift.sets.length}`, kind: kindOf(at("settype") || at("setorder")),
      load: amount ? { amount, unit } : null, reps, completedAt: session.endedAt! });
    if (amount && !named) assumed.set(id, (assumed.get(id) ?? 0) + 1);
  });
  preview.sessions = fresh(data, [...sessions.values()]).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const used = new Set(preview.sessions.flatMap(s => s.exercises.map(e => e.exerciseId)));
  preview.customExercises = [...custom.values()].filter(e => used.has(e.id));
  preview.unmatched = preview.customExercises.map(e => e.name);
  preview.workouts = preview.sessions.length;
  preview.duplicateWorkouts = sessions.size - preview.workouts;
  preview.sets = preview.sessions.reduce((n, s) => n + s.exercises.reduce((m, e) => m + e.sets.length, 0), 0);
  preview.assumedUnitSets = preview.sessions.reduce((n, s) => n + (assumed.get(s.id) ?? 0), 0);
  if (preview.workouts) preview.dateRange = { from: preview.sessions[0].date, to: preview.sessions.at(-1)!.date };
  return preview;
}

export function applyWorkoutImport(data: Training, preview: WorkoutImportPreview): Training {
  const sessions = fresh(data, preview.sessions);
  if (!sessions.length) return data;
  const existing = data.customExercises ?? [];
  const added = preview.customExercises.filter(e => !existing.some(x => x.id === e.id));
  return { ...data, sessions: [...data.sessions, ...sessions], customExercises: added.length ? [...existing, ...added] : data.customExercises };
}

/** Saves first, so a full store throws before anything on screen changes. */
export function saveWorkoutImport(data: Training, preview: WorkoutImportPreview, storage: Pick<Storage, "setItem"> = localStorage): Training {
  const next = applyWorkoutImport(data, preview);
  if (next !== data) {
    storage.setItem(COACH_STORAGE_KEY, JSON.stringify(next));
    registerCustomExercises(next.customExercises);
  }
  return next;
}
