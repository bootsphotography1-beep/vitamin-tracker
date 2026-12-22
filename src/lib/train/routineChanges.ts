import type { RoutineDiff, RoutineExerciseChange } from "./engines";
import type { CustomPlan } from "./plans";

/** One tick in "Update routine": every engine change it stands for moves together. */
export interface RoutineChange {
  ids: string[];
  kind: "swap" | "added" | "removed" | "sets" | "weight" | "reps";
  /** Ticked from the start: things the person did more of. Doing less stays off until they say so. */
  on: boolean;
  from?: string;
  to?: string;
  /** The sets that changed, counted from 1, when it was not all of them. */
  sets?: number[];
  /** The planned lift a swap replaced. */
  replaced?: string;
}
export interface RoutineChangeGroup { key: string; exerciseId: string; changes: RoutineChange[] }

/** "60" when every set agrees, "60, 60, 55" when they differ. */
const list = (values: string[]) => new Set(values).size === 1 ? values[0] : values.join(", ");
const total = (values: string[]) => values.reduce((n, v) => n + Number(v), 0);

/** The engine's set-by-set diff as a short checklist, grouped by exercise in the plan's order. */
export function routineChanges(plan: CustomPlan, diff: RoutineDiff): RoutineChangeGroup[] {
  if (diff.stale) return [];
  const of = (id: string, kind: RoutineExerciseChange["kind"]) => diff.exercises.find(c => c.planExerciseId === id && c.kind === kind);
  const groups: RoutineChangeGroup[] = plan.exercises.map(e => {
    const changes: RoutineChange[] = [];
    const swap = of(e.id, "swap"), removed = of(e.id, "removed"), count = of(e.id, "set-count");
    const sets = diff.sets.filter(c => c.planExerciseId === e.id);
    if (removed) changes.push({ ids: [removed.id], kind: "removed", on: false });
    // Another lift brings its own weights and reps, so they follow the swap.
    if (swap) changes.push({ ids: [swap.id, ...sets.map(c => c.id)], kind: "swap", on: true, replaced: swap.plannedExerciseId });
    if (count) changes.push({ ids: [count.id], kind: "sets", on: count.actualSets! > count.plannedSets!, from: String(count.plannedSets), to: String(count.actualSets) });
    if (!swap) for (const field of ["weight", "reps"] as const) {
      // A blank in the plan means "whatever last time was", not a number to correct.
      const changed = sets.filter(c => c.field === field && c.planned && c.actual);
      if (!changed.length) continue;
      const from = changed.map(c => c.planned), to = changed.map(c => c.actual);
      changes.push({ ids: changed.map(c => c.id), kind: field, on: total(to) >= total(from), from: list(from), to: list(to),
        sets: changed.length < Math.min(e.sets.length, count?.actualSets ?? e.sets.length) ? changed.map(c => c.setIndex + 1) : undefined });
    }
    return { key: e.id, exerciseId: swap?.actualExerciseId ?? e.exerciseId, changes };
  });
  for (const c of diff.exercises) if (c.kind === "added") {
    groups.push({ key: c.id, exerciseId: c.actualExerciseId!, changes: [{ ids: [c.id], kind: "added", on: true, to: String(c.actualSets) }] });
  }
  return groups.filter(g => g.changes.length);
}
