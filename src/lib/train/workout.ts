import { COACH_STORAGE_KEY, type CoachSettings, type CoachDismissal } from "../coach/types";
import { DEFAULT_INCREMENTS } from "../coach/rules";
import { localDateKey, todayKey } from "../dates";
import { exercises, programs } from "./catalog";
import type { Equipment, Exercise, ExerciseSlot, LoadKind, MovementPattern, MuscleGroup, Program, SetKind, WeightUnit, WorkoutSession } from "./types";
import { deviceDefaultUnit } from "./units";
import { startRest } from "./rest";
import { acceptHint, hintFromSets, lastSets, withHints } from "./suggestions";
import type { CustomPlan } from "./plans";

export const byId = new Map(exercises.map(e => [e.id, e]));
export const equipment = [...new Set(exercises.flatMap(e => e.equipment))];

function circuit(name: string, minutes: number, ids: string): Program {
  const lifts = ids.split(" ").map(id => byId.get(id)!);
  return {
    id: name, name, sessionMinutes: minutes, daysPerWeek: 1, level: "beginner", goal: "muscle",
    equipment: [...new Set(lifts.flatMap(e => e.equipment))],
    summary: lifts.map(e => e.name).join(", ") + " · " + minutes + " min",
    days: [{ id: name, name, slots: lifts.map(e => ({
      exerciseId: e.id, id: name + e.id, role: "accessory", sets: minutes <= 10 ? 2 : 3,
      reps: { min: 6, max: 10 }, targetRir: 2, restSeconds: 60, progression: "double"
    })) }]
  };
}

export const groups = [
  { name: "Quick at home", icon: "home", plans: [
    circuit("Living room 15", 15, "push-up bodyweight-squat dead-bug plank"),
    circuit("Ten-minute reset", 10, "reverse-lunge hip-thrust push-up"),
    circuit("Chair and floor 20", 20, "step-up split-squat plank dead-bug")
  ] },
  { name: "Full body", icon: "spark", plans: programs },
  { name: "Intervals", icon: "energy", plans: [
    circuit("Quick rounds", 15, "bodyweight-squat push-up reverse-lunge"),
    circuit("Kettlebell rounds", 20, "kettlebell-swing kettlebell-front-squat suitcase-carry"),
    circuit("Core circuit", 15, "plank dead-bug hanging-leg-raise")
  ] },
  { name: "Powerlifting", icon: "train", plans: [
    circuit("Squat and bench", 40, "barbell-back-squat barbell-bench-press barbell-bent-over-row"),
    circuit("Deadlift and press", 40, "barbell-deadlift barbell-overhead-press pull-up")
  ] },
  { name: "Bodybuilding", icon: "trophy", plans: [
    circuit("Push", 40, "incline-dumbbell-press machine-chest-press dumbbell-lateral-raise rope-triceps-pushdown"),
    circuit("Pull", 40, "lat-pulldown seated-cable-row face-pull hammer-curl"),
    circuit("Legs", 40, "leg-press dumbbell-rdl seated-leg-curl leg-extension standing-calf-raise")
  ] }
] as const;
export const plans = groups.flatMap(g => g.plans);
/** Last session's values (or the plan's), shown as grey placeholders. Never counted until accepted with ✓ or typed over. */
/** Last time's values as placeholders, in the unit they were logged in. */
export interface Hint { weight: string; reps: string; unit: WeightUnit }
export interface Row {
  id: string; kind: SetKind; weight: string; reps: string; rest: number; done?: string; pain?: boolean; hint?: Hint;
  /** Recovery recorded the set. Missing load or reps still need entry before finishing. */
  autoLogged?: boolean;
  /** Unit of `weight` when it differs from the workout's (an accepted lbs hint in a kg workout). */
  unit?: WeightUnit;
}
export interface Lift { id: string; slot: ExerciseSlot; rows: Row[]; note?: string; added?: boolean }
export interface Draft {
  id: string; name: string; programId?: string; dayId?: string; start: number; unit: WeightUnit;
  lifts: Lift[]; timer?: { id: string; endAt: number; seconds: number };
  activeLiftId?: string;
  /** The custom plan this workout started from. */
  customPlanId?: string;
  /** The past session this workout was copied from ("Copy and start"). */
  sourceSessionId?: string;
}
export interface Training {
  v: 1; settings: CoachSettings; planId: string; day: number; sessions: WorkoutSession[];
  draft?: Draft; earnedOn?: string; rewardPending?: boolean; dismissed: CoachDismissal[];
  resets: Record<string, number>; quick?: string; chat?: string;
  /** Custom plans the person built. Stored with the rest of Train, never synced. */
  plans: CustomPlan[];
  /** Exercises the person added from the picker. Ids start with "custom-"; no media. */
  customExercises?: Exercise[];
  /** Storage schema marker: 1 means Start workout opens blank (drops stale pre-156 untouched program drafts). */
  blankStartVersion?: number;
}
/** True when the person has entered or completed anything in a workout draft. */
export function hasLoggedDraftWork(draft: Draft): boolean {
  return draft.lifts.some(
    (l) => Boolean(l.added || l.note?.trim()) || l.rows.some((r) => Boolean(r.done || r.weight.trim() || r.reps.trim())),
  );
}
export function initialTraining(): Training {
  const unit = deviceDefaultUnit();
  return { v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
    settings: { enabled: true, unit, increments: DEFAULT_INCREMENTS[unit], equipment,
      excludedExercises: [], restTimerSound: true } };
}
export function readTraining(): Training {
  try {
    const raw = localStorage.getItem(COACH_STORAGE_KEY);
    if (raw) {
      const value = JSON.parse(raw);
      if (value && Array.isArray(value.customExercises)) registerCustomExercises(value.customExercises);
      if (value.v === 1 && Array.isArray(value.sessions) && value.settings &&
         (!value.draft || (Array.isArray(value.draft.lifts) && value.draft.lifts.every((l: Lift) => byId.has(l.slot.exerciseId) && Array.isArray(l.rows))))) {
        const base = initialTraining();
        let draft: Draft | undefined = value.draft;
        // Pre-156 builds prefilled "Full body A" on Start workout and persisted it immediately.
        // Drop untouched legacy drafts (and abandoned untouched drafts from earlier days) so
        // upgrading users start blank while preserving any workout with real logged progress.
        if (draft && !hasLoggedDraftWork(draft)) {
          const isLegacyPreBlank = value.blankStartVersion !== 1;
          const startedDay = typeof draft.start === "number" && Number.isFinite(draft.start)
            ? localDateKey(new Date(draft.start))
            : null;
          const isStaleDay = startedDay !== null && startedDay !== todayKey();
          if (isLegacyPreBlank || isStaleDay) draft = undefined;
        }
        return { ...base, ...value, draft, blankStartVersion: 1, plans: Array.isArray(value.plans) ? value.plans : [],
          customExercises: Array.isArray(value.customExercises) ? value.customExercises.filter(isCustomExercise) : [] };
      }
    }
  } catch { /* Storage can be unavailable in private browsing. */ }
  return initialTraining();
}
export function newRow(rest: number): Row {
  return { id: crypto.randomUUID(), weight: "", reps: "", kind: "working", rest };
}
export function newLift(exerciseId: string, slot?: ExerciseSlot): Lift {
  const id = crypto.randomUUID();
  const spec: ExerciseSlot = slot ? { ...slot, exerciseId } : {
    id, exerciseId, role: "secondary", sets: 1, reps: { min: 6, max: 10 }, restSeconds: 90, targetRir: 2, progression: "double"
  };
  return { id, slot: spec, rows: Array.from({ length: spec.sets }, () => newRow(spec.restSeconds)) };
}
export function startDraft(unit: WeightUnit, plan?: Program, index = 0): Draft {
  const day = plan?.days[index];
  return { id: crypto.randomUUID(), unit, name: day?.name ?? "Workout", start: Date.now(),
    programId: plan?.id, dayId: day?.id, lifts: day?.slots.map(s => newLift(s.exerciseId, s)) ?? [] };
}
/** A program workout whose rows start empty, with last session's values as hints. */
export function startHintedDraft(unit: WeightUnit, sessions: readonly WorkoutSession[], plan?: Program, index = 0): Draft {
  const draft = startDraft(unit, plan, index);
  return { ...draft, lifts: draft.lifts.map(l => withHints(l, sessions, unit)) };
}
export function canComplete(row: Row, exercise: Exercise, unit: WeightUnit) {
  if (!/^\d+$/.test(row.reps) || +row.reps < 1 || +row.reps > 999) return false;
  if (exercise.loadKind === "bodyweight") return true;
  const kg = +row.weight * (unit === "kg" ? 1 : 0.45359237);
  const limit = exercise.loadKind.startsWith("dumbbell") ? 200 : exercise.loadKind === "machine-stack" ? 1000 : 600;
  return (kg > 0 || (exercise.loadKind === "bodyweight-plus" && !row.weight)) && kg <= limit;
}
/** The selected exercise stays active until its working rows are exhausted. */
export function heartRateTarget(d: Draft) {
  const pending = (r: Row) => r.kind === "working" && !r.done;
  const lift = d.lifts.find(l => l.id === d.activeLiftId && l.rows.some(pending))
    ?? d.lifts.find(l => l.rows.some(pending));
  const row = lift?.rows.find(pending);
  return lift && row ? { lift, row } : undefined;
}

export function withRowHint(d: Draft, sessions: Training["sessions"], lift: Lift, row: Row): Row {
  if (row.hint) return row;
  const sets = lastSets(lift.slot.exerciseId, sessions, d.sourceSessionId);
  const index = lift.rows.findIndex(r => r.id === row.id);
  return sets ? { ...row, hint: hintFromSets(sets, Math.max(0, index), d.unit, row.kind) } : row;
}

export function completeSet(d: Draft, lift: Lift, row: Row, at: number): Draft {
  const timer = startRest(row.id, row.rest, at) ?? (d.timer?.id === row.id ? undefined : d.timer);
  const done = new Date(at).toISOString();
  return { ...d, timer, activeLiftId: row.autoLogged ? d.activeLiftId : lift.id,
    lifts: d.lifts.map(l => l.id === lift.id
      ? { ...l, rows: l.rows.map(r => r.id === row.id ? { ...row, done } : r) } : l) };
}

/** Recheck the exact target against the latest state, including batched bridge events. */
export function logDetectedSet(data: Training, draftId: string, rowId: string, at: number): Training {
  const d = data.draft;
  if (!data.settings.heartRate || !d || d.id !== draftId || (d.timer?.endAt ?? 0) > at) return data;
  const target = heartRateTarget(d);
  if (!target || target.row.id !== rowId) return data;
  const { lift, row } = target;
  // A pulse cannot tell us the weight or reps. Use only entered values and visible hints.
  const accepted = acceptHint(withRowHint(d, data.sessions, lift, row));
  return { ...data, draft: completeSet(d, lift, { ...accepted, autoLogged: true }, at) };
}

export function undoDetectedSet(data: Training, draftId: string, before: Row, logged: Row): Training {
  const d = data.draft;
  if (!d || d.id !== draftId) return data;
  const lift = d.lifts.find(l => l.rows.some(r => r.id === logged.id && r.autoLogged && r.done === logged.done));
  if (!lift) return data;
  const rows = lift.rows.map(r => r.id !== logged.id ? r : {
    ...r, done: undefined, autoLogged: undefined, hint: before.hint,
    reps: r.reps === logged.reps ? before.reps : r.reps,
    ...(r.weight === logged.weight && r.unit === logged.unit ? { weight: before.weight, unit: before.unit } : {}),
  });
  return { ...data, draft: { ...d, timer: d.timer?.id === logged.id ? undefined : d.timer,
    lifts: d.lifts.map(l => l === lift ? { ...l, rows } : l) } };
}

export function needsSetDetails(d: Draft, lift: Lift, row: Row) {
  return !row.done || !canComplete(row, byId.get(lift.slot.exerciseId)!, row.unit ?? d.unit);
}

export function finishDraft(d: Draft): WorkoutSession | null {
  if (!d.lifts.length || d.lifts.some(l => !l.rows.length || l.rows.some(r => needsSetDetails(d, l, r)))) return null;
  const now = new Date().toISOString();
  return { id: d.id, programId: d.programId, dayId: d.dayId, name: d.name, customPlanId: d.customPlanId, date: todayKey(), startedAt: new Date(d.start).toISOString(),
    endedAt: now, updatedAt: now, editVersion: 1, deletedAt: null, deload: false,
    exercises: d.lifts.map(l => ({ exerciseId: l.slot.exerciseId, slotId: l.slot.id, note: l.note,
      sets: l.rows.map(r => ({ id: r.id, kind: r.kind, reps: +r.reps, pain: r.pain,
        load: +r.weight ? { amount: +r.weight, unit: r.unit ?? d.unit } : null, completedAt: r.done! })) })) };
}
export function clock(seconds: number) {
  const n = Math.max(0, Math.ceil(seconds));
  return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
}
export function restInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(-4);
  const sec = +digits.slice(-2), min = +digits.slice(0,-2);
  return sec < 60 && min < 60 ? min * 60 + sec : null;
}
export function jump(e: Exercise, settings: CoachSettings) {
  const i = settings.increments;
  if (e.loadKind.startsWith("dumbbell")) return i.dumbbell;
  if (e.loadKind === "machine-stack") return i.machine;
  return e.primary.some(m => ["quads","hamstrings","glutes"].includes(m)) ? i.barbellLower : i.barbellUpper;
}

/* ── Custom exercises ─────────────────────────────────────────────────── */
const isCustomExercise = (e: unknown): e is Exercise => {
  const x = e as Partial<Exercise> | null;
  return !!x && typeof x.id === "string" && x.id.startsWith("custom-") && typeof x.name === "string"
    && Array.isArray(x.primary) && Array.isArray(x.equipment);
};
/** Makes custom exercises resolvable everywhere `byId` is used. Catalog ids are never overwritten. */
export function registerCustomExercises(list: readonly unknown[] = []) {
  for (const e of list) if (isCustomExercise(e) && !exercises.some(c => c.id === e.id)) byId.set(e.id, e);
}
const PATTERN_FOR: Record<MuscleGroup, MovementPattern> = {
  chest: "horizontal-push", "upper-back": "horizontal-pull", lats: "vertical-pull", shoulders: "vertical-push",
  "rear-delts": "horizontal-pull", biceps: "elbow-flexion", triceps: "elbow-extension", forearms: "carry",
  quads: "squat", hamstrings: "hinge", glutes: "hip-extension", calves: "calf-raise", adductors: "lunge",
  core: "core-anti-extension"
};
const LOAD_FOR: Record<Equipment, LoadKind> = {
  barbell: "barbell", "ez-bar": "barbell", "trap-bar": "barbell", "smith-machine": "barbell",
  dumbbell: "dumbbell-pair", kettlebell: "dumbbell-single", cable: "machine-stack", machine: "machine-stack",
  bench: "bodyweight-plus", "pull-up-bar": "bodyweight-plus", band: "bodyweight", bodyweight: "bodyweight"
};
/** A custom exercise from a typed name, one main muscle and one piece of equipment. Returns null for a blank name. */
export function customExercise(input: { name: string; primary: MuscleGroup; equipment: Equipment },
  id = "custom-" + Math.random().toString(36).slice(2, 10)): Exercise | null {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) return null;
  return { id, name: name[0].toUpperCase() + name.slice(1), pattern: PATTERN_FOR[input.primary],
    primary: [input.primary], secondary: [], equipment: [input.equipment], loadKind: LOAD_FOR[input.equipment],
    difficulty: "beginner", compound: false, cues: [], media: null };
}
/** Adds a custom exercise to Train and registers it for lookups. */
export function addCustomExercise(t: Training, e: Exercise): Training {
  registerCustomExercises([e]);
  return { ...t, customExercises: [...(t.customExercises ?? []).filter(x => x.id !== e.id), e] };
}
/** Every exercise the picker can offer: the catalog, then the person's own, newest last. */
export function allExercises(t: Pick<Training, "customExercises">): Exercise[] {
  return [...exercises, ...(t.customExercises ?? [])];
}

/* ── Edit workout ─────────────────────────────────────────────────────── */
/** Replaces a finished session with an edited copy. Keeps id, dates and start; bumps editVersion.
 *  Sets left with no reps are dropped, then exercises left with no sets. */
export function replaceSession(sessions: readonly WorkoutSession[], edited: WorkoutSession, now = new Date().toISOString()): WorkoutSession[] {
  return sessions.map(s => s.id !== edited.id ? s : {
    ...edited, id: s.id, date: s.date, startedAt: s.startedAt, endedAt: s.endedAt, deletedAt: s.deletedAt,
    updatedAt: now, editVersion: (s.editVersion ?? 1) + 1,
    exercises: edited.exercises
      .map(x => ({ ...x, sets: x.sets.filter(set => set.reps > 0) }))
      .filter(x => x.sets.length > 0)
  });
}
