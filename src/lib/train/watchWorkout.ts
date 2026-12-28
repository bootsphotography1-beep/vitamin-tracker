/**
 * What Mike on Apple Watch shows, and what it can do to the running workout.
 *
 * The phone owns the workout. `watchState` is the whole picture the watch draws, with its copy already
 * translated. The watch answers with actions; `applyWatchActions` applies each one once, by id, however
 * often it arrives. Every applied id goes back in `applied`, and only then does the watch forget it.
 *
 * Swift counterpart: `native/ios/App/MikeWatch/WatchWorkout.swift`. `tests/fixtures/watch-state.json`
 * holds both sides to the same shape.
 */
import { msg, t } from "../../i18n";
import { adjustRest, REST_STEP } from "./rest";
import { restTone, type RestToneId } from "./restTones";
import { acceptHint } from "./suggestions";
import type { SetKind, WeightUnit } from "./types";
import { unitLabel } from "./units";
import { byId, canComplete, completeSet, jump, liftTarget, withRowHint, type Draft, type Lift, type Row, type Training } from "./workout";
import { exerciseLabel } from "./exerciseLabel";
import { restAlert } from "./workoutActivity";

export interface WatchSet {
  id: string;
  liftId: string;
  exercise: string;
  /** "Set 2 of 4", with the kind when it is not a normal set. */
  detail: string;
  /** Null when nobody has said yet. */
  weight: number | null;
  reps: number;
  /** Nothing is known about this set, so it follows the set logged before it. */
  carry: boolean;
  unit: WeightUnit;
  unitLabel: string;
  /** Bodyweight lifts have no weight; for some it is optional. */
  load: "none" | "added" | "required";
  /** One tap on + or −. The crown moves half as far. */
  step: number;
  maxWeight: number;
  /** Seconds. */
  rest: number;
}

export interface WatchState {
  v: 1;
  labels: Record<"idleTitle" | "idleBody" | "empty" | "log" | "weight" | "reps" | "rest" | "restUp" | "restBody" | "skip" | "less" | "more"
    | "lessLabel" | "moreLabel" | "next" | "last" | "done" | "doneBody" | "progress", string>;
  restStep: number;
  restSound: boolean;
  restTone: RestToneId;
  restVolume: number;
  workout: {
    id: string;
    name: string;
    done: number;
    total: number;
    /** Open sets in the order they come up. */
    sets: WatchSet[];
    /** Times in epoch milliseconds. */
    rest: { setId: string; endAt: number; seconds: number } | null;
  } | null;
  /** Watch actions this workout has already dealt with. */
  applied: string[];
}

export type WatchAction = { id: string; draftId: string; setId: string; at: number } & (
  | { kind: "complete"; weight: number | null; reps: number; unit: WeightUnit }
  | { kind: "adjustRest"; delta: number }
  | { kind: "skipRest" }
);

const kindLabels: Partial<Record<SetKind, string>> = {
  warmup: msg("Warmup"), drop: msg("Drop set"), failure: msg("Failure"), "myo-reps": msg("Myo-reps"), "rest-pause": msg("Rest-pause"),
};

/** The heaviest load `canComplete` accepts, in the set's own unit. */
function maxWeight(loadKind: string, unit: WeightUnit): number {
  const kg = loadKind.startsWith("dumbbell") ? 200 : loadKind === "machine-stack" ? 1000 : 600;
  return unit === "kg" ? kg : Math.floor(kg / 0.45359237);
}

function watchSet(data: Training, d: Draft, lift: Lift, row: Row, index: number, target: ReturnType<typeof liftTarget>): WatchSet | undefined {
  const exercise = byId.get(lift.slot.exerciseId);
  if (!exercise) return undefined;
  const own = acceptHint(withRowHint(data, d, lift, row, target));
  const carry = !own.weight && !own.reps;
  // Like the person would: nothing known about this set, so start from the one just done.
  const shown = carry ? lift.rows.slice(0, index).reverse().find(r => r.done && r.reps) ?? own : own;
  const unit = shown.unit ?? d.unit;
  const by = jump(exercise, data.settings);
  const set = t("Set {index} of {total}", { index: index + 1, total: lift.rows.length });
  const kind = kindLabels[row.kind];
  return {
    id: row.id, liftId: lift.id, exercise: exerciseLabel(exercise.id), detail: kind ? `${set} · ${t(kind)}` : set,
    weight: exercise.loadKind !== "bodyweight" && +shown.weight > 0 ? +shown.weight : null,
    reps: /^\d+$/.test(shown.reps) && +shown.reps > 0 ? +shown.reps : lift.slot.reps.min,
    carry, unit, unitLabel: unitLabel(unit),
    load: exercise.loadKind === "bodyweight" ? "none" : exercise.loadKind === "bodyweight-plus" ? "added" : "required",
    step: data.settings.unit === unit ? by : unit === "kg" ? by / 2 : by * 2,
    maxWeight: maxWeight(exercise.loadKind, unit),
    rest: row.rest,
  };
}

/** The lift being worked on first, then the others in order: the order `workoutActivity` names them in. */
function openSets(data: Training, d: Draft): WatchSet[] {
  const active = d.lifts.filter(l => l.id === d.activeLiftId);
  return [...active, ...d.lifts.filter(l => l.id !== d.activeLiftId)].flatMap(lift => {
    if (lift.rows.every(r => r.done)) return [];
    const target = liftTarget(data, d, lift);
    return lift.rows.flatMap((row, i) => row.done ? [] : watchSet(data, d, lift, row, i, target) ?? []);
  });
}

export function watchState(data: Training): WatchState {
  const { draft: d, settings } = data;
  const sets = d ? openSets(data, d) : [];
  const total = d ? d.lifts.reduce((sum, l) => sum + l.rows.length, 0) : 0;
  const seconds = REST_STEP;
  return {
    v: 1,
    labels: {
      idleTitle: t("No workout running"),
      idleBody: t("Start one in Mike on iPhone and it shows up here."),
      empty: t("Add an exercise on iPhone."),
      log: t("Log set"), weight: t("Weight"), reps: t("Reps"),
      rest: t.ctx("workout", "Rest"), restUp: t("Rest is up"), restBody: restAlert(undefined, false).template,
      skip: t("Skip"), less: t("−{seconds}s", { seconds }), more: t("+{seconds}s", { seconds }),
      lessLabel: t("Take off {seconds} seconds", { seconds }), moreLabel: t("Add {seconds} seconds", { seconds }),
      next: t("Next"), last: t("This is the last set."),
      done: t("All sets done"), doneBody: t("Finish the workout on iPhone."),
      // The watch counts on by itself, so it gets the words and fills in the numbers.
      progress: t("{done} of {total} sets", { done: "{done}", total: "{total}" }),
    },
    restStep: seconds,
    restSound: settings.restTimerSound, restTone: restTone(settings.restTimerTone).id, restVolume: settings.restTimerVolume ?? 1,
    workout: d ? {
      id: d.id, name: d.name, done: total - sets.length, total, sets,
      rest: d.timer ? { setId: d.timer.id, endAt: d.timer.endAt, seconds: d.timer.seconds } : null,
    } : null,
    applied: d?.watchActions ?? [],
  };
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Native hands over what the watch sent. Anything malformed is not an action. */
export function parseWatchAction(value: unknown): WatchAction | undefined {
  const a = value as Record<string, unknown> | null;
  if (!a || typeof a !== "object" || typeof a.id !== "string" || !a.id || typeof a.draftId !== "string"
    || typeof a.setId !== "string" || !finite(a.at)) return undefined;
  const base = { id: a.id, draftId: a.draftId, setId: a.setId, at: a.at };
  if (a.kind === "skipRest") return { ...base, kind: a.kind };
  if (a.kind === "adjustRest") return finite(a.delta) ? { ...base, kind: a.kind, delta: a.delta } : undefined;
  if (a.kind !== "complete" || !finite(a.reps) || (a.unit !== "kg" && a.unit !== "lb")) return undefined;
  return { ...base, kind: a.kind, reps: a.reps, unit: a.unit, weight: finite(a.weight) ? a.weight : null };
}

function applyOne(d: Draft, action: WatchAction, now: number): Draft {
  const at = Math.min(Math.max(action.at, d.start), now);
  if (action.kind !== "complete") {
    if (d.timer?.id !== action.setId) return d;
    const timer = action.kind === "adjustRest" ? adjustRest(d.timer, action.delta, at) : undefined;
    return { ...d, timer: timer && timer.endAt > now ? timer : undefined };
  }
  const lift = d.lifts.find(l => l.rows.some(r => r.id === action.setId));
  const row = lift?.rows.find(r => r.id === action.setId);
  const exercise = lift && byId.get(lift.slot.exerciseId);
  // Checked by hand or removed since. A set the heart rate logged still takes what the person entered.
  if (!lift || !row || !exercise || (row.done && !row.autoLogged)) return d;
  const next: Row = { ...row, reps: String(action.reps), ...(exercise.loadKind === "bodyweight" ? {} : {
    weight: action.weight && action.weight > 0 ? String(Math.round(action.weight * 100) / 100) : "",
    unit: action.unit === d.unit ? undefined : action.unit,
  }) };
  if (!canComplete(next, exercise, action.unit)) return d;
  if (row.done) return { ...d, lifts: d.lifts.map(l => l === lift ? { ...l, rows: l.rows.map(r => r === row ? next : r) } : l) };
  const done = completeSet(d, lift, next, at, now);
  // Delivered late: a rest that began after this set is the one still running.
  const later = d.timer && d.timer.id !== row.id && d.timer.endAt - d.timer.seconds * 1000 > at;
  return later ? { ...done, timer: d.timer, activeLiftId: d.activeLiftId } : done;
}

/** Applies what the watch did, oldest first. Returns the same object when there was nothing new. */
export function applyWatchActions(data: Training, actions: readonly WatchAction[], now: number): Training {
  let draft = data.draft;
  if (!draft) return data;
  const seen = new Set(draft.watchActions ?? []);
  const fresh = actions.filter(a => a.draftId === draft!.id && !seen.has(a.id) && seen.add(a.id));
  if (!fresh.length) return data;
  for (const action of [...fresh].sort((a, b) => a.at - b.at)) draft = applyOne(draft, action, now);
  return { ...data, draft: { ...draft, watchActions: [...seen] } };
}
