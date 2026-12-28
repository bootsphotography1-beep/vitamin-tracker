import { t } from "../../i18n";
import type { ExerciseSlot, Program, SetKind, WeightUnit, WorkoutSession } from "./types";
import { convert, roundHalf } from "./units";
import { byId, type Draft, type Lift } from "./workout";
import { copySets, hintFromSet, newerWorkingSets, withHints } from "./suggestions";

/** Catalog and registered custom exercises (custom ones register when Train loads or one is added). */
const names = { get: (id: string) => byId.get(id)?.name, has: (id: string) => byId.has(id) };

/** One planned set. Amounts are typed strings in the plan's unit, never steppers. */
export interface PlanSet { id: string; kind?: SetKind; weight: string; reps: string; rest: number }
export interface PlanExercise { id: string; exerciseId: string; sets: PlanSet[]; note?: string }
/** A custom plan (frames 02–05). Stored with Train data; leaves the device only through workoutSync (opt-in). */
export interface CustomPlan {
  id: string;
  name: string;
  note?: string;
  /** The unit the planned weights were typed in. */
  unit: WeightUnit;
  exercises: PlanExercise[];
  createdAt: string;
  updatedAt: string;
}

const uid = () => crypto.randomUUID();

export function newPlan(unit: WeightUnit, now = new Date()): CustomPlan {
  const at = now.toISOString();
  return { id: uid(), name: "", unit, exercises: [], createdAt: at, updatedAt: at };
}

export function newPlanSet(rest = 90, weight = "", reps = ""): PlanSet {
  return { id: uid(), weight, reps, rest };
}

/** A planned exercise with three empty sets, or copies of the given sets. */
export function newPlanExercise(exerciseId: string, sets = 3, rest = 90): PlanExercise {
  return { id: uid(), exerciseId, sets: Array.from({ length: sets }, () => newPlanSet(rest)) };
}

/** Move an item from one index to another (drag reorder). */
export function move<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item);
  return next;
}

/** A plan can be saved once it has a name and at least one exercise with a set. */
export function canSavePlan(plan: CustomPlan): boolean {
  return plan.name.trim().length > 0 && plan.exercises.some(e => e.sets.length > 0);
}

/** Rough session length: about 40 s of work per set plus each set's rest. */
export function planMinutes(plan: CustomPlan): number {
  const seconds = plan.exercises.reduce((sum, e) => sum + e.sets.reduce((s, set) => s + 40 + set.rest, 0), 0);
  return Math.max(5, Math.round(seconds / 300) * 5);
}

/** "Incline dumbbell press, Machine chest press + 2 more · 45 min". */
export function planSummary(plan: CustomPlan): string {
  const list = plan.exercises.map(e => {
    const name = names.get(e.exerciseId);
    return name ? (e.exerciseId.startsWith("custom-") ? name : t(name)) : t("Exercise");
  });
  const head = list.slice(0, 2).join(", ");
  const summary = head || t("No exercises yet");
  const minutes = planMinutes(plan);
  if (list.length > 2) {
    return t("{summary} + {count} more · {minutes} min", { summary, count: list.length - 2, minutes });
  }
  return t("{summary} · {minutes} min", { summary, minutes });
}

/** Start a workout from a custom plan. Rows begin empty, with last time's values (or the plan's) as hints. */
export function draftFromPlan(plan: CustomPlan, unit: WeightUnit, sessions: readonly WorkoutSession[], now = Date.now()): Draft {
  return {
    id: uid(), name: plan.name || t("Workout"), start: now, unit, customPlanId: plan.id,
    lifts: plan.exercises.filter(e => e.sets.length && names.has(e.exerciseId)).map(e => {
      const id = uid();
      const slot: ExerciseSlot = {
        id: e.id, exerciseId: e.exerciseId, role: "secondary", sets: e.sets.length,
        reps: { min: 6, max: 12 }, targetRir: 2, restSeconds: e.sets[0]?.rest ?? 90, progression: "double",
      };
      const lift: Lift = { id, slot, note: e.note, rows: e.sets.map(s => ({ id: uid(), kind: s.kind ?? "working", weight: "", reps: "", rest: s.rest })) };
      return withHints(lift, sessions, unit, { planned: e.sets, planUnit: plan.unit });
    }),
  };
}

/** The history card and the draft use the same exercises, order and row counts. */
export function copyExercises(session: WorkoutSession) {
  return session.exercises.filter(e => names.has(e.exerciseId))
    .map(e => ({ ...e, sets: copySets(e.sets) }))
    .filter(e => e.sets.length);
}

/** Copy the selected structure. Newer working sets supply hints only. */
export function draftFromSession(session: WorkoutSession, name: string, unit: WeightUnit, sessions: readonly WorkoutSession[], now = Date.now()): Draft {
  return {
    id: uid(), name, start: now, unit, sourceSessionId: session.id,
    lifts: copyExercises(session).map(e => {
      const rest = 90;
      const slot: ExerciseSlot = {
        id: e.slotId ?? uid(), exerciseId: e.exerciseId, supersetId: e.supersetId, role: "secondary", sets: e.sets.length,
        reps: { min: 6, max: 12 }, targetRir: 2, restSeconds: rest, progression: "double",
      };
      const latest = newerWorkingSets(e.exerciseId, sessions, session);
      let workingIndex = 0;
      const rows = e.sets.map(set => {
        const values = latest && set.kind !== "warmup" ? latest[Math.min(workingIndex++, latest.length - 1)] : set;
        const hint = hintFromSet(values, unit);
        return { id: uid(), kind: set.kind, weight: "", reps: "", rest, hint };
      });
      return { id: uid(), slot, rows };
    }),
  };
}

/** "Save as custom plan" from a past session: its exercises, sets and typed values.
 *  Weights logged in the other unit are converted (convert + roundHalf) into the
 *  plan's unit instead of being blanked, so no set loses its load. */
export function planFromSession(session: WorkoutSession, name: string, fallbackUnit: WeightUnit, now = new Date()): CustomPlan {
  const first = session.exercises.flatMap(e => e.sets).find(s => s.load)?.load?.unit ?? fallbackUnit;
  const plan = newPlan(first, now);
  plan.name = name;
  plan.exercises = session.exercises.filter(e => e.sets.length).map(e => ({
    id: uid(), exerciseId: e.exerciseId,
    sets: e.sets.filter(s => s.kind !== "warmup").map(s => {
      const amount = !s.load || !(s.load.amount > 0) ? "" : s.load.unit === first
        ? s.load.amount
        : roundHalf(convert(s.load.amount, s.load.unit, first));
      return { ...newPlanSet(90, String(amount), s.reps > 0 ? String(s.reps) : ""), kind: s.kind };
    }),
  })).filter(e => e.sets.length);
  return plan;
}

/** "Edit a copy" of a library program day: a CustomPlan built from the shown
 *  day's slots, with empty weights, the slot's set count and its lowest rep target as
 *  typed reps. Pure; the caller saves it and opens the plan editor. */
export function programToCustomPlan(program: Program, dayIndex: number, unit: WeightUnit, now = new Date()): CustomPlan {
  const day = program.days[dayIndex] ?? program.days[0];
  const plan = newPlan(unit, now);
  plan.name = day ? `${t(program.name)} · ${t(day.name)}` : t(program.name);
  plan.exercises = (day?.slots ?? []).map(slot => ({
    id: uid(),
    exerciseId: slot.exerciseId,
    sets: Array.from({ length: slot.sets }, () => newPlanSet(slot.restSeconds, "",
      String(slot.reps.min))),
  }));
  return plan;
}
