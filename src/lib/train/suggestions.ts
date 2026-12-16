import type { LoggedSet, SetKind, TypedLoad, WeightUnit, WorkoutSession } from "./types";
import { convert, roundHalf } from "./units";
import type { Draft, Hint, Lift, Row } from "./workout";
import type { PlanSet } from "./plans";

/**
 * Next-session suggestions (board 21, Fin's change 3).
 *
 * Each set row shows last session's weight and reps as grey placeholders. They
 * are hints only: a row counts once the person types values or taps ✓, which
 * accepts the placeholders as typed values. Converted hints (logged in the
 * other unit) round to the nearest 0.5 and are marked approx.
 */

/** The sets of the newest finished, not-deleted session that has this exercise. */
export function lastSets(exerciseId: string, sessions: readonly WorkoutSession[], sourceSessionId?: string): LoggedSet[] | null {
  const live = sessions.filter(s => !s.deletedAt && s.endedAt);
  const source = sourceSessionId ? live.find(s => s.id === sourceSessionId) : undefined;
  const fromSource = source?.exercises.find(e => e.exerciseId === exerciseId);
  if (fromSource?.sets.length) return fromSource.sets;
  const ordered = live.slice().sort((a, b) => (a.endedAt! < b.endedAt! ? 1 : a.endedAt! > b.endedAt! ? -1 : 0));
  for (const s of ordered) {
    const found = s.exercises.find(e => e.exerciseId === exerciseId);
    if (found?.sets.length) return found.sets;
  }
  return null;
}

function hintAmount(load: TypedLoad | null, unit: WeightUnit): { weight: string; approx: boolean } {
  if (!load || !(load.amount > 0)) return { weight: "", approx: false };
  if (load.unit === unit) return { weight: String(load.amount), approx: false };
  return { weight: String(roundHalf(convert(load.amount, load.unit, unit))), approx: true };
}

/** Hint for set `index` from a previous session's sets (the last set repeats when there were fewer). */
export function hintFromSets(sets: readonly LoggedSet[], index: number, unit: WeightUnit, kind: SetKind = "working"): Hint | undefined {
  // Match like with like: a working row takes last time's working sets (warm-ups
  // never set the placeholder), a warm-up row takes last time's warm-ups.
  const same = sets.filter(s => (kind === "warmup") === (s.kind === "warmup"));
  const pool = same.length ? same : kind === "warmup" ? [] : sets;
  if (!pool.length) return undefined;
  const set = pool[Math.min(index, pool.length - 1)];
  const { weight, approx } = hintAmount(set.load, unit);
  return { weight, reps: set.reps > 0 ? String(set.reps) : "", approx };
}

/** Hint from a custom plan's planned set, typed in the plan's unit. */
export function hintFromPlan(set: PlanSet | undefined, planUnit: WeightUnit, unit: WeightUnit): Hint | undefined {
  if (!set) return undefined;
  const amount = Number(set.weight.replace(",", "."));
  const reps = /^\d+$/.test(set.reps.trim()) ? set.reps.trim() : "";
  const { weight, approx } = hintAmount(amount > 0 ? { amount, unit: planUnit } : null, unit);
  if (!weight && !reps) return undefined;
  return { weight, reps, approx };
}

/** Attach hints to every row of a lift: last session first, then the plan's planned sets. */
export function withHints(
  lift: Lift, sessions: readonly WorkoutSession[], unit: WeightUnit,
  options: { sourceSessionId?: string; planned?: readonly PlanSet[]; planUnit?: WeightUnit } = {},
): Lift {
  const sets = lastSets(lift.slot.exerciseId, sessions, options.sourceSessionId);
  return {
    ...lift,
    rows: lift.rows.map((row, i) => {
      const index = lift.rows.slice(0, i).filter(r => (r.kind === "warmup") === (row.kind === "warmup")).length;
      const hint = (sets && hintFromSets(sets, index, unit, row.kind)) ||
        (options.planned && hintFromPlan(options.planned[Math.min(i, options.planned.length - 1)], options.planUnit ?? unit, unit));
      return hint ? { ...row, hint } : row;
    }),
  };
}

/** Hint for a set added mid-workout: the next set from last time, else the row above's values or hint. */
export function hintForNewRow(lift: Lift, sessions: readonly WorkoutSession[], unit: WeightUnit, sourceSessionId?: string): Hint | undefined {
  const sets = lastSets(lift.slot.exerciseId, sessions, sourceSessionId);
  const index = lift.rows.length;
  if (sets && index < sets.length) return hintFromSets(sets, index, unit);
  const above = lift.rows.at(-1);
  if (!above) return sets ? hintFromSets(sets, index, unit) : undefined;
  const weight = above.weight || above.hint?.weight || "";
  const reps = above.reps || above.hint?.reps || "";
  if (!weight && !reps) return undefined;
  return { weight, reps, approx: !above.weight && !!above.hint?.approx };
}

/** What ✓ commits: typed values win; empty fields take the hint. */
export function acceptHint(row: Row): Row {
  if (!row.hint) return row;
  return { ...row, weight: row.weight || row.hint.weight, reps: row.reps || row.hint.reps };
}

/** A row counts toward the workout only once it was typed or accepted, and ticked. */
export function rowCounts(row: Row): boolean {
  return !!row.done && /^\d+$/.test(row.reps) && +row.reps > 0;
}

/** Sets that count so far, for the header ("4 of 9 sets"). */
export function countedSets(draft: Draft): number {
  return draft.lifts.reduce((n, l) => n + l.rows.filter(rowCounts).length, 0);
}
