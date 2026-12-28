import type { LoggedSet, SetKind, TypedLoad, WeightUnit, WorkoutSession } from "./types";
import type { Draft, Hint, Lift, Row } from "./workout";
import type { PlanSet } from "./plans";
import { countedSets as completedWorkingSets } from "./stats";
import { roundWhole, volumeIn } from "./units";

/**
 * Next-session suggestions (board 21, Fin's change 3).
 *
 * Each set row shows last session's weight and reps as grey placeholders. They
 * are hints only: a row counts once the person types values or taps ✓, which
 * accepts the placeholders as typed values. A hint keeps the unit it was logged
 * in (board 21): 185 lbs last time shows as 185 lbs, and ✓ stores 185 lbs.
 */

/** History and Copy share this fallback for warm-up-only and legacy sessions. */
export function copySets(sets: readonly LoggedSet[]): LoggedSet[] {
  const counted = completedWorkingSets(sets);
  return counted.length ? counted : sets.filter(s => s.reps > 0 || s.load);
}

/** Only a strictly later workout can replace the selected workout's numbers. */
export function newerWorkingSets(exerciseId: string, sessions: readonly WorkoutSession[], source: WorkoutSession): LoggedSet[] | null {
  if (!source.endedAt) return null;
  let latest: WorkoutSession | undefined;
  let result: LoggedSet[] | null = null;
  for (const session of sessions) {
    if (session.deletedAt || !session.endedAt || session.id === source.id || session.endedAt <= source.endedAt) continue;
    if (latest && (session.endedAt < latest.endedAt! || (session.endedAt === latest.endedAt && session.id <= latest.id))) continue;
    const sets = session.exercises.flatMap(e => e.exerciseId === exerciseId ? completedWorkingSets(e.sets) : []);
    if (sets.length) {
      latest = session;
      result = sets;
    }
  }
  return result;
}

/** The sets of the newest finished, not-deleted session that has this exercise. */
export function lastSets(exerciseId: string, sessions: readonly WorkoutSession[], sourceSessionId?: string): LoggedSet[] | null {
  const live = sessions.filter(s => !s.deletedAt && s.endedAt);
  const source = sourceSessionId ? live.find(s => s.id === sourceSessionId) : undefined;
  const fromSource = source?.exercises.find(e => e.exerciseId === exerciseId);
  if (source && fromSource?.sets.length) {
    return newerWorkingSets(exerciseId, live, source) ?? copySets(fromSource.sets);
  }
  const ordered = live.slice().sort((a, b) => (a.endedAt! < b.endedAt! ? 1 : a.endedAt! > b.endedAt! ? -1 : 0));
  for (const s of ordered) {
    const found = s.exercises.find(e => e.exerciseId === exerciseId);
    if (found?.sets.length) return found.sets;
  }
  return null;
}

/** The hint's amount in the unit it was logged in, never converted. */
function hintAmount(load: TypedLoad | null, unit: WeightUnit): { weight: string; unit: WeightUnit } {
  if (!load || !(load.amount > 0)) return { weight: "", unit };
  return { weight: String(load.amount), unit: load.unit };
}

/** Hint for set `index` from a previous session's sets (the last set repeats when there were fewer). */
export function hintFromSets(sets: readonly LoggedSet[], index: number, unit: WeightUnit, kind: SetKind = "working"): Hint | undefined {
  // Match like with like: a working row takes last time's working sets (warm-ups
  // never set the placeholder), a warm-up row takes last time's warm-ups.
  const same = sets.filter(s => (kind === "warmup") === (s.kind === "warmup"));
  const pool = same.length ? same : kind === "warmup" ? [] : sets;
  if (!pool.length) return undefined;
  return hintFromSet(pool[Math.min(index, pool.length - 1)], unit);
}

export function hintFromSet(set: LoggedSet, unit: WeightUnit): Hint {
  const amount = hintAmount(set.load, unit);
  return { weight: amount.weight, reps: set.reps > 0 ? String(set.reps) : "", unit: amount.unit };
}

/** Hint from a custom plan's planned set, typed in the plan's unit. */
export function hintFromPlan(set: PlanSet | undefined, planUnit: WeightUnit, unit: WeightUnit): Hint | undefined {
  if (!set) return undefined;
  const amount = Number(set.weight.replace(",", "."));
  const reps = /^\d+$/.test(set.reps.trim()) ? set.reps.trim() : "";
  const { weight, unit: hintUnit } = hintAmount(amount > 0 ? { amount, unit: planUnit } : null, unit);
  if (!weight && !reps) return undefined;
  return { weight, reps, unit: hintUnit };
}

/** What this very set was last time, for the Previous column: null when last time had fewer sets, never a repeat or a plan's number. */
export function previousSet(sets: readonly LoggedSet[] | null | undefined, lift: Lift, row: Row): LoggedSet | null {
  if (!sets) return null;
  const warm = row.kind === "warmup";
  const index = lift.rows.filter(r => (r.kind === "warmup") === warm).findIndex(r => r.id === row.id);
  return sets.filter(s => (s.kind === "warmup") === warm)[index] ?? null;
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
  const from = above.weight ? above.unit : above.hint?.unit;
  return { weight, reps, unit: from ?? unit };
}

/** What ✓ commits: typed values win; empty fields take the hint. */
export function acceptHint(row: Row): Row {
  if (!row.hint) return row;
  if (row.weight || !row.hint.weight) return { ...row, reps: row.reps || row.hint.reps };
  return { ...row, weight: row.hint.weight, unit: row.hint.unit, reps: row.reps || row.hint.reps };
}

/** A detected set counts immediately, even while its details are incomplete. */
export function rowCounts(row: Row): boolean {
  return !!row.done && (row.autoLogged || (/^\d+$/.test(row.reps) && +row.reps > 0));
}

/** Sets that count so far, for the header ("4 of 9 sets"). */
export function countedSets(draft: Draft): number {
  return draft.lifts.reduce((n, l) => n + l.rows.filter(rowCounts).length, 0);
}

/** Weight lifted so far in the workout's unit. Warm-ups never count, as in the weekly stats. */
export function draftVolume(draft: Draft): number {
  return roundWhole(volumeIn(draft.lifts.flatMap(l => l.rows).filter(r => r.kind !== "warmup" && rowCounts(r) && +r.weight > 0)
    .map(r => ({ load: { amount: +r.weight, unit: r.unit ?? draft.unit }, reps: +r.reps })), draft.unit));
}
