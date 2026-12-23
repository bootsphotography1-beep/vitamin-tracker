import type { CustomPlan, PlanExercise, PlanSet } from "./plans";
import type { LoggedSet, SessionExercise, SetKind, WeightUnit, WorkoutSession } from "./types";
import type { Training } from "./workout";
import { convert, roundHalf } from "./units";

/**
 * Diff of a completed WorkoutSession against the CustomPlan it started from,
 * and selective application of the differences back into the plan.
 *
 * Matching uses the stable slot ids: a session started from a plan stamps each
 * exercise with the plan exercise's id as `slotId` (see draftFromPlan and
 * finishDraft), so exercises pair up by `slotId === PlanExercise.id` even when
 * the person swapped the exercise, added sets or reordered nothing at all.
 *
 * Every difference is a separately selectable change with a stable id, so the
 * UI can render one checkbox per change and apply only the checked ones.
 * Everything here is pure: no storage, no network, no catalog lookups.
 *
 * Rules, shared with planFromSession:
 * - Warm-up sets are not targets: they are ignored when counting and comparing
 *   sets, and a session exercise with only warm-ups counts as not performed.
 * - Weights logged in the other unit are converted into the plan's unit with
 *   convert + roundHalf, never blanked.
 * - A load that is missing or not positive reads as "" (no target).
 */

export type RoutineExerciseChangeKind = "swap" | "added" | "removed" | "set-count";

/** A logged working set expressed in the plan's unit, for seeding new plan sets. */
export interface RoutineSeedSet {
  weight: string;
  reps: string;
  kind: SetKind;
}

/** One exercise-level difference, individually checkable in the UI. */
export interface RoutineExerciseChange {
  /** Stable selection id, e.g. "swap:pe-1", "sets:pe-1", "removed:pe-1", "added:2". */
  id: string;
  kind: RoutineExerciseChangeKind;
  /** The plan exercise this change touches (swap, removed, set-count). */
  planExerciseId?: string;
  /** Index in the session's exercises (swap, added). */
  sessionExerciseIndex?: number;
  plannedExerciseId?: string;
  actualExerciseId?: string;
  plannedSets?: number;
  actualSets?: number;
  /** Logged working sets in the plan's unit; seeds growth (set-count) and additions (added). */
  seedSets?: RoutineSeedSet[];
  /** The session exercise's note, carried onto an added plan exercise. */
  note?: string;
}

/** One set-target difference (reps or weight), individually checkable in the UI. */
export interface RoutineSetChange {
  /** Stable selection id, e.g. "reps:pe-1:ps-1" or "weight:pe-1:ps-1". */
  id: string;
  planExerciseId: string;
  planSetId: string;
  setIndex: number;
  field: "reps" | "weight";
  /** The plan's typed target. */
  planned: string;
  /** The logged value; weights are converted into the plan's unit, "" when no load was logged. */
  actual: string;
  /** The unit the set was logged in (weight changes only), for "logged in lb" copy. */
  loggedUnit?: WeightUnit;
}

export type RoutineStaleReason = "inactive" | "unlinked" | "plan-updated-after-session";

export interface RoutineDiff {
  planId: string;
  planUpdatedAt: string;
  sessionId: string;
  /** True when the diff should not be trusted at face value (see staleReason). */
  stale: boolean;
  /**
   * "unlinked": the session names a different plan (or none), so slot matching is
   * meaningless and no changes are produced. "plan-updated-after-session": the plan
   * was edited after this session ended; changes are still computed but the UI
   * should warn before applying them.
   */
  staleReason?: RoutineStaleReason;
  /** Exercise-level changes in plan order, then additions in session order. */
  exercises: RoutineExerciseChange[];
  /** Set-target changes in plan order (reps before weight per set). */
  sets: RoutineSetChange[];
}

export interface ApplyRoutineOptions {
  /** Timestamp written to updatedAt when something changed. Defaults to now. */
  now?: Date;
  /** Id generator for newly created exercises and sets. Defaults to crypto.randomUUID. */
  newId?: () => string;
}

const isWorking = (s: LoggedSet) => s.kind !== "warmup";

/** Two typed amounts are the same when their trimmed strings match or their numbers do. */
function sameTyped(a: string, b: string): boolean {
  const x = a.trim();
  const y = b.trim();
  if (x === y) return true;
  if (x === "" || y === "") return false;
  const nx = Number(x);
  const ny = Number(y);
  return Number.isFinite(nx) && Number.isFinite(ny) && Math.abs(nx - ny) < 1e-9;
}

/** One logged set as a plan-unit seed: converted weight, typed reps, kept kind. */
function seedSet(s: LoggedSet, planUnit: WeightUnit): RoutineSeedSet {
  const amount = !s.load || !(s.load.amount > 0)
    ? ""
    : String(s.load.unit === planUnit ? s.load.amount : roundHalf(convert(s.load.amount, s.load.unit, planUnit)));
  return { weight: amount, reps: s.reps > 0 ? String(s.reps) : "", kind: s.kind };
}

/**
 * Diffs a completed session against the plan it started from. Pure; the session
 * and the plan are never mutated. An unlinked session yields a stale diff with
 * no changes; a plan edited after the session yields a stale diff whose changes
 * are still computed for the UI to show under a warning.
 */
export function diffRoutineSession(plan: CustomPlan, session: WorkoutSession): RoutineDiff {
  const base = { planId: plan.id, planUpdatedAt: plan.updatedAt, sessionId: session.id };
  if (!session.endedAt || session.deletedAt) {
    return { ...base, stale: true, staleReason: "inactive", exercises: [], sets: [] };
  }
  if (session.customPlanId !== plan.id) {
    return { ...base, stale: true, staleReason: "unlinked", exercises: [], sets: [] };
  }
  const stale = Date.parse(plan.updatedAt) > Date.parse(session.endedAt);

  // Pair session exercises with plan exercises by stable slot id. Each plan
  // exercise pairs at most once; a repeated or unknown slot id is extra work.
  const pairs = new Map<string, { index: number; ex: SessionExercise; logged: LoggedSet[] }>();
  const added: RoutineExerciseChange[] = [];
  session.exercises.forEach((ex, index) => {
    const logged = ex.sets.filter(isWorking);
    // Warm-up-only (or empty) exercises count as not performed, like planFromSession.
    if (!logged.length) return;
    const planEx = ex.slotId
      ? plan.exercises.find(e => e.id === ex.slotId && !pairs.has(e.id))
      : undefined;
    if (!planEx) {
      added.push({
        id: `added:${index}`, kind: "added", sessionExerciseIndex: index,
        actualExerciseId: ex.exerciseId, actualSets: logged.length,
        seedSets: logged.map(s => seedSet(s, plan.unit)),
        note: ex.note?.trim() || undefined,
      });
      return;
    }
    pairs.set(planEx.id, { index, ex, logged });
  });

  const exercises: RoutineExerciseChange[] = [];
  const sets: RoutineSetChange[] = [];
  for (const planEx of plan.exercises) {
    const targets = planEx.sets.filter(s => s.kind !== "warmup");
    const pair = pairs.get(planEx.id);
    if (!pair) {
      exercises.push({
        id: `removed:${planEx.id}`, kind: "removed", planExerciseId: planEx.id,
        plannedExerciseId: planEx.exerciseId, plannedSets: targets.length,
      });
      continue;
    }
    const { index, ex, logged } = pair;
    if (planEx.exerciseId !== ex.exerciseId) {
      exercises.push({
        id: `swap:${planEx.id}`, kind: "swap", planExerciseId: planEx.id,
        sessionExerciseIndex: index,
        plannedExerciseId: planEx.exerciseId, actualExerciseId: ex.exerciseId,
      });
    }
    if (targets.length !== logged.length) {
      exercises.push({
        id: `sets:${planEx.id}`, kind: "set-count", planExerciseId: planEx.id,
        sessionExerciseIndex: index,
        plannedSets: targets.length, actualSets: logged.length,
        seedSets: logged.map(s => seedSet(s, plan.unit)),
      });
    }
    // Set targets pair by index over the shared prefix; the count change covers
    // any sets one side has that the other lacks.
    const shared = Math.min(targets.length, logged.length);
    for (let i = 0; i < shared; i++) {
      const planned = targets[i];
      const actual = seedSet(logged[i], plan.unit);
      if (!sameTyped(planned.reps, actual.reps)) {
        sets.push({
          id: `reps:${planEx.id}:${planned.id}`, planExerciseId: planEx.id,
          planSetId: planned.id, setIndex: i, field: "reps",
          planned: planned.reps, actual: actual.reps,
        });
      }
      if (!sameTyped(planned.weight, actual.weight)) {
        sets.push({
          id: `weight:${planEx.id}:${planned.id}`, planExerciseId: planEx.id,
          planSetId: planned.id, setIndex: i, field: "weight",
          planned: planned.weight, actual: actual.weight,
          loggedUnit: logged[i].load?.unit,
        });
      }
    }
  }

  return {
    ...base,
    stale,
    staleReason: stale ? "plan-updated-after-session" : undefined,
    exercises: [...exercises, ...added],
    sets,
  };
}

/** Grow or shrink an exercise's sets to `count`, keeping existing set ids and rest. */
function resizeSets(exercise: PlanExercise, count: number, seed: readonly RoutineSeedSet[], newId: () => string): PlanExercise {
  const working = exercise.sets.filter(s => s.kind !== "warmup").length;
  if (count === working) return exercise;
  if (count < working) {
    let kept = 0;
    return { ...exercise, sets: exercise.sets.filter(s => s.kind === "warmup" || ++kept <= count) };
  }
  const rest = exercise.sets[exercise.sets.length - 1]?.rest ?? 90;
  const grown: PlanSet[] = exercise.sets.slice();
  for (let i = working; i < count; i++) {
    const s = seed[i];
    grown.push({
      id: newId(),
      kind: s?.kind ?? "working",
      weight: s?.weight ?? "",
      reps: s?.reps ?? "",
      rest,
    });
  }
  return { ...exercise, sets: grown };
}

/**
 * Applies only the selected changes to the plan. Existing exercise and set ids,
 * notes, rest, kind, the plan's name/unit/createdAt and the exercise order are
 * preserved; additions append in session order with fresh ids, and grown sets
 * inherit the last set's rest. Returns the same plan object when nothing
 * selected applies (or the diff names another plan), so callers can skip writes.
 */
export function applyRoutineDiff(
  plan: CustomPlan,
  diff: RoutineDiff,
  selected: ReadonlySet<string>,
  opts: ApplyRoutineOptions = {},
): CustomPlan {
  if (diff.planId !== plan.id || diff.planUpdatedAt !== plan.updatedAt ||
      diff.staleReason === "inactive" || diff.staleReason === "unlinked") return plan;
  const newId = opts.newId ?? (() => crypto.randomUUID());
  let changed = false;
  let exercises = plan.exercises;

  const updateExercise = (id: string, fn: (e: PlanExercise) => PlanExercise) => {
    exercises = exercises.map(e => {
      if (e.id !== id) return e;
      const next = fn(e);
      if (next !== e) changed = true;
      return next;
    });
  };

  for (const c of diff.exercises) {
    if (!selected.has(c.id) || !c.planExerciseId) continue;
    if (c.kind === "removed") {
      const before = exercises.length;
      exercises = exercises.filter(e => e.id !== c.planExerciseId);
      if (exercises.length !== before) changed = true;
    } else if (c.kind === "swap" && c.actualExerciseId) {
      const actual = c.actualExerciseId;
      updateExercise(c.planExerciseId, e => e.exerciseId === actual ? e : { ...e, exerciseId: actual });
    } else if (c.kind === "set-count" && c.actualSets !== undefined) {
      const count = c.actualSets;
      if (count === 0) {
        // No working sets logged: applying empties the exercise, so drop it.
        const before = exercises.length;
        exercises = exercises.filter(e => e.id !== c.planExerciseId);
        if (exercises.length !== before) changed = true;
      } else {
        const seed = c.seedSets ?? [];
        updateExercise(c.planExerciseId, e => resizeSets(e, count, seed, newId));
      }
    }
  }

  for (const c of diff.sets) {
    if (!selected.has(c.id)) continue;
    updateExercise(c.planExerciseId, e => {
      const i = e.sets.findIndex(s => s.id === c.planSetId);
      if (i === -1) return e;
      const set = e.sets[i];
      const next = c.field === "reps"
        ? (set.reps === c.actual ? set : { ...set, reps: c.actual })
        : (set.weight === c.actual ? set : { ...set, weight: c.actual });
      if (next === set) return e;
      const sets = e.sets.slice();
      sets[i] = next;
      return { ...e, sets };
    });
  }

  for (const c of diff.exercises) {
    if (c.kind !== "added" || !selected.has(c.id) || !c.actualExerciseId) continue;
    const exercise: PlanExercise = {
      id: newId(),
      exerciseId: c.actualExerciseId,
      note: c.note,
      sets: (c.seedSets ?? []).map(s => ({ id: newId(), kind: s.kind, weight: s.weight, reps: s.reps, rest: 90 })),
    };
    exercises = [...exercises, exercise];
    changed = true;
  }

  if (!changed) return plan;
  return { ...plan, exercises, updatedAt: (opts.now ?? new Date()).toISOString() };
}

/**
 * Replaces the diff's plan inside Training.plans, in place: same array position,
 * same length, no duplicates, every other plan untouched. Pure; returns the same
 * Training object when the plan is absent or nothing selected applies.
 */
export function applyRoutineDiffToTraining(
  training: Training,
  diff: RoutineDiff,
  selected: ReadonlySet<string>,
  opts: ApplyRoutineOptions = {},
): Training {
  const index = training.plans.findIndex(p => p.id === diff.planId);
  if (index === -1) return training;
  const current = training.plans[index];
  const next = applyRoutineDiff(current, diff, selected, opts);
  if (next === current) return training;
  const plans = training.plans.slice();
  plans[index] = next;
  return { ...training, plans };
}
