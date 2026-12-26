import { msg, t } from "../../i18n";
import { COACH_STORAGE_KEY, type CoachSettings, type CoachDismissal } from "../coach/types";
import { DEFAULT_INCREMENTS } from "../coach/rules";
import { localDateKey, todayKey } from "../dates";
import { exercises, programs } from "./catalog";
import { SET_KINDS } from "./types";
import type { Equipment, Exercise, ExerciseSlot, LoadKind, MovementPattern, MuscleGroup, Program, SetKind, WeightUnit, WorkoutSession } from "./types";
import { deviceDefaultUnit } from "./units";
import { startRest } from "./rest";
import type { DetectedSet } from "./heartRateStream";
import { acceptHint, hintFromSets, lastSets, withHints } from "./suggestions";
import type { CustomPlan } from "./plans";
import type { LoadingPreferences } from "./plateCalculator";
import { nextTarget } from "./progress";
import { nextHint } from "./nextHint";

export const byId = new Map(exercises.map(e => [e.id, e]));
export const equipment = [...new Set(exercises.flatMap(e => e.equipment))];

function circuit(name: string, minutes: number, ids: string): Program {
  const lifts = ids.split(" ").map(id => byId.get(id)!);
  return {
    id: name, get name() { return t(name); }, sessionMinutes: minutes, daysPerWeek: 1, level: "beginner", goal: "muscle",
    equipment: [...new Set(lifts.flatMap(e => e.equipment))],
    get summary() { return t("{list} · {minutes} min", { list: lifts.map(e => t(e.name)).join(", "), minutes }); },
    days: [{ id: name, get name() { return t(name); }, slots: lifts.map(e => ({
      exerciseId: e.id, id: name + e.id, role: "accessory", sets: minutes <= 10 ? 2 : 3,
      reps: { min: 6, max: 10 }, targetRir: 2, restSeconds: 60, progression: "double"
    })) }]
  };
}

export const groups = [
  { get name() { return t("Quick at home"); }, icon: "home", plans: [
    circuit(msg("Living room 15"), 15, "push-up bodyweight-squat dead-bug plank"),
    circuit(msg("Ten-minute reset"), 10, "reverse-lunge hip-thrust push-up"),
    circuit(msg("Chair and floor 20"), 20, "step-up split-squat plank dead-bug")
  ] },
  { get name() { return t("Full body"); }, icon: "spark", plans: programs },
  { get name() { return t("Intervals"); }, icon: "energy", plans: [
    circuit(msg("Quick rounds"), 15, "bodyweight-squat push-up reverse-lunge"),
    circuit(msg("Kettlebell rounds"), 20, "kettlebell-swing kettlebell-front-squat suitcase-carry"),
    circuit(msg("Core circuit"), 15, "plank dead-bug hanging-leg-raise")
  ] },
  { get name() { return t("Powerlifting"); }, icon: "train", plans: [
    circuit(msg("Squat and bench"), 40, "barbell-back-squat barbell-bench-press barbell-bent-over-row"),
    circuit(msg("Deadlift and press"), 40, "barbell-deadlift barbell-overhead-press pull-up")
  ] },
  { get name() { return t("Bodybuilding"); }, icon: "trophy", plans: [
    circuit(msg("Push"), 40, "incline-dumbbell-press machine-chest-press dumbbell-lateral-raise rope-triceps-pushdown"),
    circuit(msg("Pull"), 40, "lat-pulldown seated-cable-row face-pull hammer-curl"),
    circuit(msg("Legs"), 40, "leg-press dumbbell-rdl seated-leg-curl leg-extension standing-calf-raise")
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
  /** About the whole workout; saved on the finished session. */
  note?: string;
  /** An otherwise empty program draft has been intentionally rearranged. */
  reordered?: boolean;
  /** Ids of detected sets already merged into this draft. Never applied twice,
   *  even after Undo; acknowledged to the native detector via the snapshot. */
  mergedSets?: string[];
  /** Ids of Apple Watch actions already applied to this draft. Never applied twice. */
  watchActions?: string[];
  /** The custom plan this workout started from. */
  customPlanId?: string;
  /** The past session this workout was copied from ("Copy and start"). */
  sourceSessionId?: string;
}
export interface Training {
  v: 1; settings: CoachSettings; planId: string; day: number; sessions: WorkoutSession[];
  draft?: Draft; earnedOn?: string; rewardPending?: boolean; dismissed: CoachDismissal[];
  resets: Record<string, number>; quick?: string; chat?: string;
  /** Custom plans the person built. Stored with the rest of Train; leave the device only through workoutSync (opt-in). */
  plans: CustomPlan[];
  /** Exercises the person added from the picker. Ids start with "custom-"; no media. */
  customExercises?: Exercise[];
  /** Device-local choices: bar, machine and quick swap per exercise or plan slot. Never synced. */
  loadingByExercise?: Record<string, LoadingPreferences>;
  quickSwapBySlot?: Record<string, string>;
  /** The "bring your history" prompt was closed or used. */
  importPromptSeen?: boolean;
  /** An explicit library choice, including Full Body which is also the initial planId. */
  programPicked?: boolean;
  /** Storage schema marker: 1 means Start workout opens blank (drops stale pre-156 untouched program drafts). */
  blankStartVersion?: number;
}
/** True when the person has entered or completed anything in a workout draft. */
export function hasLoggedDraftWork(draft: Draft): boolean {
  return draft.reordered === true || Boolean(draft.note?.trim()) || draft.lifts.some(
    (l) => Boolean(l.added || l.note?.trim()) || l.rows.some((r) => Boolean(r.done || r.weight.trim() || r.reps.trim())),
  );
}
export function initialTraining(): Training {
  const unit = deviceDefaultUnit();
  return { v: 1, blankStartVersion: 1, planId: "full-body", day: 0, sessions: [], dismissed: [], resets: {}, plans: [],
    settings: { enabled: true, unit, increments: DEFAULT_INCREMENTS[unit], equipment,
      excludedExercises: [], restTimerSound: true } };
}
/* ── Stored-state recovery ───────────────────────────────────────────── */
/** A stored row keeps its entered values only when the fields the logger reads are sound. */
function sanitizeRow(value: unknown): Row | undefined {
  if (!value || typeof value !== "object") return undefined;
  const r = value as Row;
  if (typeof r.id !== "string" || typeof r.weight !== "string" || typeof r.reps !== "string" ||
      typeof r.rest !== "number" || !Number.isFinite(r.rest)) return undefined;
  const hint = r.hint;
  return { ...r,
    kind: SET_KINDS.includes(r.kind) ? r.kind : "working",
    done: typeof r.done === "string" ? r.done : undefined,
    pain: typeof r.pain === "boolean" ? r.pain : undefined,
    autoLogged: typeof r.autoLogged === "boolean" ? r.autoLogged : undefined,
    unit: r.unit === "kg" || r.unit === "lb" ? r.unit : undefined,
    hint: hint && typeof hint === "object" && typeof hint.weight === "string" && typeof hint.reps === "string" &&
      (hint.unit === "kg" || hint.unit === "lb") ? hint : undefined };
}

/** A stored lift survives when its exercise still resolves and its rows are usable. */
function sanitizeLift(value: unknown): Lift | undefined {
  if (!value || typeof value !== "object") return undefined;
  const l = value as Lift;
  const slot = l.slot;
  if (typeof l.id !== "string" || !slot || typeof slot !== "object" ||
      typeof slot.exerciseId !== "string" || !byId.has(slot.exerciseId) || !Array.isArray(l.rows)) return undefined;
  return { ...l, rows: l.rows.map(sanitizeRow).filter((r): r is Row => r !== undefined),
    note: typeof l.note === "string" ? l.note : undefined,
    added: typeof l.added === "boolean" ? l.added : undefined };
}

/** A stored rest timer survives only when it is well formed, tied to a kept row and not
 *  long past: the logger still honours a rest that ended inside its 1.5 s grace window
 *  ("rest is up"), while anything older is a stale leftover that would only ring late. */
function sanitizeTimer(value: unknown, lifts: readonly Lift[], now: number): Draft["timer"] {
  if (!value || typeof value !== "object") return undefined;
  const t = value as NonNullable<Draft["timer"]>;
  if (typeof t.id !== "string" || typeof t.endAt !== "number" || !Number.isFinite(t.endAt) ||
      typeof t.seconds !== "number" || !Number.isFinite(t.seconds) || t.seconds <= 0 ||
      t.endAt <= now - 1500) return undefined;
  return lifts.some(l => l.rows.some(r => r.id === t.id)) ? { id: t.id, endAt: t.endAt, seconds: t.seconds } : undefined;
}

/**
 * Validates a stored draft on its own, lift by lift and row by row, so one corrupt entry
 * cannot take the whole training log down with it: the provider writes whatever readTraining
 * returns straight back to storage. Returns undefined when the draft itself is unusable.
 * A draft whose every lift was corrupt carries no recoverable work, while a legitimately
 * blank draft (no lifts) survives.
 */
function sanitizeDraft(value: unknown, now: number): Draft | undefined {
  if (!value || typeof value !== "object") return undefined;
  const d = value as Draft;
  if (typeof d.id !== "string" || !d.id || (d.unit !== "kg" && d.unit !== "lb") ||
      typeof d.start !== "number" || !Number.isFinite(d.start) || !Array.isArray(d.lifts)) return undefined;
  const lifts = d.lifts.map(sanitizeLift).filter((l): l is Lift => l !== undefined);
  if (d.lifts.length > 0 && lifts.length === 0) return undefined;
  return { ...d,
    name: typeof d.name === "string" ? d.name : t("Workout"),
    lifts,
    timer: sanitizeTimer(d.timer, lifts, now),
    note: typeof d.note === "string" ? d.note : undefined,
    activeLiftId: typeof d.activeLiftId === "string" && lifts.some(l => l.id === d.activeLiftId) ? d.activeLiftId : undefined,
    programId: typeof d.programId === "string" ? d.programId : undefined,
    dayId: typeof d.dayId === "string" ? d.dayId : undefined,
    customPlanId: typeof d.customPlanId === "string" ? d.customPlanId : undefined,
    sourceSessionId: typeof d.sourceSessionId === "string" ? d.sourceSessionId : undefined,
    mergedSets: Array.isArray(d.mergedSets) ? d.mergedSets.filter((id): id is string => typeof id === "string") : undefined,
    watchActions: Array.isArray(d.watchActions) ? d.watchActions.filter((id): id is string => typeof id === "string") : undefined };
}

export function readTraining(): Training {
  let value: Partial<Training> | null = null;
  try {
    const raw = localStorage.getItem(COACH_STORAGE_KEY);
    if (raw) value = JSON.parse(raw) as Partial<Training>;
  } catch { /* Storage can be unavailable in private browsing. */ }
  // Register exactly the custom exercises storage holds. Registrations live in the
  // module-level byId map, so ids left over from an erased account or an unreadable
  // store are dropped here or they would keep resolving after a reload.
  const customExercises = syncCustomExercises(value?.customExercises);
  if (value && value.v === 1 && Array.isArray(value.sessions) && value.settings) {
    const base = initialTraining();
    // The draft is validated independently: one malformed lift must never reset the
    // sessions, settings and plans the provider is about to write back.
    let draft = sanitizeDraft(value.draft, Date.now());
    // Pre-156 builds prefilled "Full body A" on Start workout and persisted it immediately.
    // Drop untouched legacy drafts (and abandoned untouched drafts from earlier days) so
    // upgrading users start blank while preserving any workout with real logged progress.
    if (draft && !hasLoggedDraftWork(draft)) {
      const isLegacyPreBlank = value.blankStartVersion !== 1;
      const isStaleDay = localDateKey(new Date(draft.start)) !== todayKey();
      if (isLegacyPreBlank || isStaleDay) draft = undefined;
    }
    return { ...base, ...value, draft, blankStartVersion: 1,
      plans: Array.isArray(value.plans) ? value.plans : [], customExercises };
  }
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
  return { id: crypto.randomUUID(), unit, name: day?.name ?? t("Workout"), start: Date.now(),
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

/** Every pending working row in the order repeated heartRateTarget + logging
 * would take them: the active lift's pending rows first, then the remaining
 * lifts in order. An auto-logged set keeps the active lift, so only the done
 * flags advance. This is the target list the native detector arms with. */
export function heartRateTargets(d: Draft): { rowId: string; rest: number }[] {
  const pending = (r: Row) => r.kind === "working" && !r.done;
  const done = new Set<string>();
  const targets: { rowId: string; rest: number }[] = [];
  for (;;) {
    const lift = d.lifts.find(l => l.id === d.activeLiftId && l.rows.some(r => pending(r) && !done.has(r.id)))
      ?? d.lifts.find(l => l.rows.some(r => pending(r) && !done.has(r.id)));
    const row = lift?.rows.find(r => pending(r) && !done.has(r.id));
    if (!lift || !row) return targets;
    targets.push({ rowId: row.id, rest: row.rest });
    done.add(row.id);
  }
}

/** The next target for a lift, or null when last time's values are the better suggestion. */
export function liftTarget(data: Pick<Training, "sessions" | "settings" | "resets">, d: Draft, lift: Lift) {
  const exercise = byId.get(lift.slot.exerciseId);
  // "Copy and start" repeats one workout on purpose, so its values stay as they were.
  if (!exercise || d.sourceSessionId) return null;
  const by = jump(exercise, data.settings);
  const step = data.settings.unit === d.unit ? by : d.unit === "kg" ? by / 2 : by * 2;
  return nextTarget(lift.slot, data.sessions, step, d.unit, data.resets[exercise.id] ?? 0);
}
/** The grey values a row shows and ✓ accepts: last time's, nudged to the next target. */
export function rowHint(data: Pick<Training, "sessions" | "settings" | "resets">, d: Draft, lift: Lift, row: Row, target = liftTarget(data, d, lift)): Hint | undefined {
  let hint = row.hint;
  if (!hint) {
    const sets = lastSets(lift.slot.exerciseId, data.sessions, d.sourceSessionId);
    hint = sets ? hintFromSets(sets, Math.max(0, lift.rows.findIndex(r => r.id === row.id)), d.unit, row.kind) : undefined;
  }
  return row.kind === "working" ? nextHint(hint, target) : hint;
}
/** Pass `target` null to accept last time's values without the step up. */
export function withRowHint(data: Pick<Training, "sessions" | "settings" | "resets">, d: Draft, lift: Lift, row: Row, target?: ReturnType<typeof liftTarget>): Row {
  const hint = rowHint(data, d, lift, row, target);
  return hint ? { ...row, hint } : row;
}

export function completeSet(d: Draft, lift: Lift, row: Row, at: number, now = at): Draft {
  const started = startRest(row.id, row.rest, at);
  // A rest that already ended by `now` starts no timer.
  const rest = started && started.endAt > now ? started : undefined;
  const timer = rest ?? (d.timer?.id === row.id ? undefined : d.timer);
  const done = new Date(at).toISOString();
  return { ...d, timer, activeLiftId: row.autoLogged ? d.activeLiftId : lift.id,
    lifts: d.lifts.map(l => l.id === lift.id
      ? { ...l, rows: l.rows.map(r => r.id === row.id ? { ...row, done } : r) } : l) };
}

/** Recheck the exact target against the latest state, including batched bridge events.
 * The set and its rest are backdated to `at` (never before the draft start); the
 * running-rest guard compares the timer with `now`, the moment JS learned of the set. */
export function logDetectedSet(data: Training, draftId: string, rowId: string, at: number, now = at): Training {
  const d = data.draft;
  if (!data.settings.heartRate || !d || d.id !== draftId || (d.timer?.endAt ?? 0) > now) return data;
  const target = heartRateTarget(d);
  if (!target || target.row.id !== rowId) return data;
  const { lift, row } = target;
  // A pulse cannot tell us the weight or reps. Use entered values or last time's, never the next target:
  // nobody confirmed the extra weight or rep.
  const accepted = acceptHint(withRowHint(data, d, lift, row, null));
  return { ...data, draft: completeSet(d, lift, { ...accepted, autoLogged: true }, Math.max(at, d.start), now) };
}

/**
 * Applies the sets a native detector logged (oldest first) to their own rows.
 * Pure and idempotent: every id lands in draft.mergedSets when first seen —
 * applied or not — so a repeated read, a remount or an Undo never applies one
 * twice. `endedRest` drops the running timer only when it is the rest the new
 * effort ended. Each applied set replaces the rest, backdated to its own `at`;
 * one that already ended by `now` starts no timer. Returns the same object
 * when nothing changed.
 */
export function mergeDetectedSets(data: Training, sets: readonly DetectedSet[], endedRest: number, now: number): Training {
  const d = data.draft;
  if (!d) return data;
  let draft = d;
  let changed = false;
  const merged = new Set(draft.mergedSets ?? []);
  const added: string[] = [];
  for (const set of sets) {
    if (set.draftId !== draft.id || merged.has(set.id)) continue;
    merged.add(set.id);
    added.push(set.id);
    changed = true;
    const lift = draft.lifts.find(l => l.rows.some(r => r.id === set.rowId));
    const row = lift?.rows.find(r => r.id === set.rowId);
    // A row checked by hand or removed since: acknowledge the id, change nothing else.
    if (!lift || !row || row.done) continue;
    const accepted = acceptHint(withRowHint(data, draft, lift, row, null));
    const at = Math.max(set.at, draft.start);
    const started = startRest(row.id, row.rest, at);
    const timer = started && started.endAt > now ? started : undefined;
    draft = { ...draft, timer,
      lifts: draft.lifts.map(l => l.id === lift.id
        ? { ...l, rows: l.rows.map(r => r.id === row.id ? { ...accepted, autoLogged: true, done: new Date(at).toISOString() } : r) }
        : l) };
  }
  // Last, because the ended rest can be one that a set in this list started.
  if (endedRest > 0 && draft.timer?.endAt === endedRest) {
    draft = { ...draft, timer: undefined };
    changed = true;
  }
  if (!changed) return data;
  return { ...data, draft: { ...draft, mergedSets: [...(d.mergedSets ?? []), ...added] } };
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
    endedAt: now, updatedAt: now, editVersion: 1, deletedAt: null, deload: false, note: d.note?.trim() || undefined,
    exercises: d.lifts.map(l => ({ exerciseId: l.slot.exerciseId, slotId: l.slot.id, supersetId: l.slot.supersetId, note: l.note?.trim() || undefined,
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
export const isCustomExercise = (e: unknown): e is Exercise => {
  const x = e as Partial<Exercise> | null;
  return !!x && typeof x === "object" && typeof x.id === "string" && x.id.startsWith("custom-")
    && typeof x.name === "string" && x.name.trim().length > 0 && typeof x.pattern === "string"
    && Array.isArray(x.primary) && x.primary.every(m => typeof m === "string")
    && Array.isArray(x.secondary) && x.secondary.every(m => typeof m === "string")
    && Array.isArray(x.equipment) && x.equipment.length > 0 && x.equipment.every(q => typeof q === "string")
    && typeof x.loadKind === "string" && typeof x.difficulty === "string" && typeof x.compound === "boolean"
    && Array.isArray(x.cues) && x.cues.every(c => typeof c === "string")
    && (x.media === null || x.media === undefined || typeof x.media === "object");
};
/** Makes custom exercises resolvable everywhere `byId` is used. Catalog ids are never overwritten. */
export function registerCustomExercises(list: readonly unknown[] = []) {
  for (const e of list) if (isCustomExercise(e) && !exercises.some(c => c.id === e.id)) byId.set(e.id, e);
}
/**
 * Makes byId match the custom exercises storage actually holds: valid stored entries are
 * registered, and registrations left over from an earlier read (a previous account, an
 * erased or unreadable store) are removed so their ids stop resolving. Catalog ids are
 * never touched. Returns the valid stored entries for the Training record.
 */
function syncCustomExercises(list: unknown): Exercise[] {
  const valid = (Array.isArray(list) ? list : []).filter(isCustomExercise);
  const kept = new Set(valid.map(e => e.id));
  for (const id of [...byId.keys()]) {
    if (id.startsWith("custom-") && !kept.has(id) && !exercises.some(c => c.id === id)) byId.delete(id);
  }
  registerCustomExercises(valid);
  return valid;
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
 *  Sets left with no reps are dropped, then exercises left with no sets.
 *  Set ids in `preserveSetIds` survive even with 0 reps: a pre-existing set the
 *  person did not touch in the editor is never silently lost. */
export function replaceSession(sessions: readonly WorkoutSession[], edited: WorkoutSession,
  now = new Date().toISOString(), preserveSetIds?: ReadonlySet<string>): WorkoutSession[] {
  return sessions.map(s => s.id !== edited.id ? s : {
    ...edited, id: s.id, date: s.date, startedAt: s.startedAt, endedAt: s.endedAt, deletedAt: s.deletedAt,
    updatedAt: now, editVersion: (s.editVersion ?? 1) + 1,
    exercises: edited.exercises
      .map(x => ({ ...x, sets: x.sets.filter(set => set.reps > 0 || preserveSetIds?.has(set.id)) }))
      .filter(x => x.sets.length > 0)
  });
}
