import type { CustomPlan, PlanExercise } from "../plans";
import type { LoggedSet, SetKind, WeightUnit, WorkoutSession } from "../types";
import { convert, roundHalf } from "../units";

/* Fallback for the routine diff engine. See ./index.ts. */

export type RoutineExerciseChangeKind = "swap" | "added" | "removed" | "set-count";
export interface RoutineSeedSet { weight: string; reps: string; kind: SetKind }
export interface RoutineExerciseChange {
  id: string; kind: RoutineExerciseChangeKind; planExerciseId?: string; sessionExerciseIndex?: number;
  plannedExerciseId?: string; actualExerciseId?: string; plannedSets?: number; actualSets?: number;
  seedSets?: RoutineSeedSet[]; note?: string;
}
export interface RoutineSetChange {
  id: string; planExerciseId: string; planSetId: string; setIndex: number; field: "reps" | "weight";
  planned: string; actual: string; loggedUnit?: WeightUnit;
}
export interface RoutineDiff {
  planId: string; sessionId: string; stale: boolean; staleReason?: "unlinked" | "plan-updated-after-session";
  exercises: RoutineExerciseChange[]; sets: RoutineSetChange[];
}

const same = (a: string, b: string) => a.trim() === b.trim() || (!!a.trim() && !!b.trim() && Number(a) === Number(b));
function seed(set: LoggedSet, unit: WeightUnit): RoutineSeedSet {
  const load = set.load && set.load.amount > 0 ? set.load : null;
  return { kind: set.kind, reps: set.reps > 0 ? String(set.reps) : "",
    weight: !load ? "" : String(load.unit === unit ? load.amount : roundHalf(convert(load.amount, load.unit, unit))) };
}

/** What a finished workout did differently from the plan it started from. Warm-ups never count. */
export function diffRoutineSession(plan: CustomPlan, session: WorkoutSession): RoutineDiff {
  const diff: RoutineDiff = { planId: plan.id, sessionId: session.id, stale: false, exercises: [], sets: [] };
  if (session.customPlanId !== plan.id) return { ...diff, stale: true, staleReason: "unlinked" };
  if (session.endedAt && plan.updatedAt > session.endedAt) { diff.stale = true; diff.staleReason = "plan-updated-after-session"; }
  const added: RoutineExerciseChange[] = [];
  const paired = new Map<string, { index: number; exerciseId: string; logged: LoggedSet[] }>();
  session.exercises.forEach((ex, index) => {
    const logged = ex.sets.filter(s => s.kind !== "warmup");
    if (!logged.length) return;
    if (ex.slotId && !paired.has(ex.slotId) && plan.exercises.some(e => e.id === ex.slotId)) {
      paired.set(ex.slotId, { index, exerciseId: ex.exerciseId, logged });
    } else added.push({ id: `added:${index}`, kind: "added", sessionExerciseIndex: index, actualExerciseId: ex.exerciseId,
      actualSets: logged.length, seedSets: logged.map(s => seed(s, plan.unit)), note: ex.note?.trim() || undefined });
  });
  for (const e of plan.exercises) {
    const pair = paired.get(e.id);
    if (!pair) {
      diff.exercises.push({ id: `removed:${e.id}`, kind: "removed", planExerciseId: e.id, plannedExerciseId: e.exerciseId, plannedSets: e.sets.length });
      continue;
    }
    const base = { planExerciseId: e.id, sessionExerciseIndex: pair.index };
    if (pair.exerciseId !== e.exerciseId) diff.exercises.push({ ...base, id: `swap:${e.id}`, kind: "swap", plannedExerciseId: e.exerciseId, actualExerciseId: pair.exerciseId });
    if (pair.logged.length !== e.sets.length) diff.exercises.push({ ...base, id: `sets:${e.id}`, kind: "set-count",
      plannedSets: e.sets.length, actualSets: pair.logged.length, seedSets: pair.logged.map(s => seed(s, plan.unit)) });
    e.sets.slice(0, pair.logged.length).forEach((planned, setIndex) => {
      const actual = seed(pair.logged[setIndex], plan.unit);
      for (const field of ["reps", "weight"] as const) if (!same(planned[field], actual[field])) {
        diff.sets.push({ id: `${field}:${e.id}:${planned.id}`, planExerciseId: e.id, planSetId: planned.id, setIndex, field,
          planned: planned[field], actual: actual[field], loggedUnit: field === "weight" ? pair.logged[setIndex].load?.unit : undefined });
      }
    });
  }
  diff.exercises.push(...added);
  return diff;
}

/** Applies only the ticked changes. Ids, notes, rest and order stay. Same object when nothing applied. */
export function applyRoutineDiff(plan: CustomPlan, diff: RoutineDiff, selected: ReadonlySet<string>,
  opts: { now?: Date; newId?: () => string } = {}): CustomPlan {
  if (diff.planId !== plan.id || diff.staleReason === "unlinked") return plan;
  const newId = opts.newId ?? (() => crypto.randomUUID());
  const on = diff.exercises.filter(c => selected.has(c.id));
  const sets = diff.sets.filter(c => selected.has(c.id));
  if (!on.length && !sets.length) return plan;
  const removed = new Set(on.filter(c => c.kind === "removed").map(c => c.planExerciseId));
  const exercises: PlanExercise[] = plan.exercises.filter(e => !removed.has(e.id)).map(e => {
    const swap = on.find(c => c.kind === "swap" && c.planExerciseId === e.id);
    const count = on.find(c => c.kind === "set-count" && c.planExerciseId === e.id);
    const next = { ...e, exerciseId: swap?.actualExerciseId ?? e.exerciseId, sets: e.sets.map(s => ({ ...s })) };
    if (count?.actualSets) {
      const rest = e.sets.at(-1)?.rest ?? 90;
      next.sets = Array.from({ length: count.actualSets }, (_, i) => next.sets[i]
        ?? { id: newId(), rest, kind: count.seedSets?.[i]?.kind, weight: count.seedSets?.[i]?.weight ?? "", reps: count.seedSets?.[i]?.reps ?? "" });
    }
    for (const c of sets) if (c.planExerciseId === e.id) next.sets = next.sets.map(s => s.id === c.planSetId ? { ...s, [c.field]: c.actual } : s);
    return next;
  });
  for (const c of on) if (c.kind === "added" && c.actualExerciseId) {
    exercises.push({ id: newId(), exerciseId: c.actualExerciseId, note: c.note, sets: (c.seedSets ?? []).map(s => ({ id: newId(), rest: 90, ...s })) });
  }
  return { ...plan, exercises, updatedAt: (opts.now ?? new Date()).toISOString() };
}
