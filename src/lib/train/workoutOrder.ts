import { move } from "./plans";
import type { Draft, Lift } from "./workout";

/** A superset occupies one position. Repeated exercises without a link remain independent. */
export function workoutGroups(lifts: readonly Lift[]): Lift[][] {
  const groups: Lift[][] = [];
  const supersets = new Map<string, Lift[]>();
  for (const lift of lifts) {
    const id = lift.slot.supersetId;
    const group = id && supersets.get(id);
    if (group) group.push(lift);
    else {
      const members = [lift];
      groups.push(members);
      if (id) supersets.set(id, members);
    }
  }
  return groups;
}

/** Resolve both ends against the latest draft, including any sets logged during a drag. */
export function reorderWorkout(draft: Draft, liftId: string, targetId: string): Draft {
  const groups = workoutGroups(draft.lifts);
  const index = (id: string) => groups.findIndex(group => group.some(lift => lift.id === id));
  const from = index(liftId), to = index(targetId);
  if (from < 0 || to < 0 || from === to) return draft;
  return { ...draft, reordered: true, lifts: move(groups, from, to).flat() };
}
