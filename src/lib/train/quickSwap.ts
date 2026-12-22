import { quickSwapPreset, type QuickSwapSlot } from "./engines";
import type { Exercise } from "./types";
import { allExercises, byId, plans, type Draft, type Lift, type Training } from "./workout";

/** Where a lift's backup is saved: its place in the routine, or the exercise itself in a free workout. */
export function quickSwapSlotFor(data: Training, draft: Draft, lift: Lift): QuickSwapSlot {
  const planned = plannedExercise(data, draft, lift);
  const routineId = draft.customPlanId ?? (draft.dayId && draft.programId ? draft.programId : undefined);
  return routineId && planned
    ? { routineId, slotId: lift.slot.id, exerciseId: planned }
    : { routineId: "any", slotId: lift.slot.exerciseId, exerciseId: lift.slot.exerciseId };
}

function plannedExercise(data: Training, draft: Draft, lift: Lift): string | undefined {
  if (draft.customPlanId) return data.plans.find(p => p.id === draft.customPlanId)?.exercises.find(e => e.id === lift.slot.id)?.exerciseId;
  return plans.find(p => p.id === draft.programId)?.days.find(d => d.id === draft.dayId)?.slots.find(s => s.id === lift.slot.id)?.exerciseId;
}

/** The exercise one tap swaps to: the saved backup, or back to the planned lift once the backup is on. */
export function quickSwapTarget(data: Training, draft: Draft, lift: Lift): Exercise | undefined {
  const slot = quickSwapSlotFor(data, draft, lift);
  const saved = quickSwapPreset(data, slot);
  return saved && saved.id === lift.slot.exerciseId ? byId.get(slot.exerciseId) : saved;
}

/** The closest stand-ins: the same movement and muscles, on other equipment first. */
export function quickSwapIdeas(data: Training, draft: Draft, exerciseId: string, count = 3): Exercise[] {
  const source = byId.get(exerciseId);
  if (!source) return [];
  const taken = new Set([exerciseId, ...draft.lifts.map(l => l.slot.exerciseId), ...data.settings.excludedExercises]);
  const score = (e: Exercise) => (e.pattern === source.pattern ? 40 : 0) + (e.primary.some(m => source.primary.includes(m)) ? 30 : 0)
    + (e.equipment[0] !== source.equipment[0] ? 10 : 0);
  return allExercises(data).filter(e => !taken.has(e.id) && score(e) >= 40 && e.equipment.every(g => data.settings.equipment.includes(g)))
    .sort((a, b) => score(b) - score(a)).slice(0, count);
}

/** Puts `replacement` where the lift was. Finished sets stay on the card as their own lift. */
export function swapLift(draft: Draft, liftId: string | undefined, replacement: Lift): Draft {
  if (!liftId || !draft.lifts.some(l => l.id === liftId)) return { ...draft, lifts: [...draft.lifts, replacement] };
  return { ...draft, lifts: draft.lifts.flatMap(l => l.id === liftId
    ? [...(l.rows.some(r => r.done) ? [{ ...l, rows: l.rows.filter(r => r.done) }] : []), replacement] : [l]) };
}

/** Undo for `swapLift`: the lift comes back whole, unless the replacement was already used or removed. */
export function unswapLift(draft: Draft, original: Lift, replacementId: string): Draft {
  const at = draft.lifts.findIndex(l => l.id === replacementId);
  if (at < 0 || draft.lifts[at].rows.some(r => r.done || r.weight || r.reps)) return draft;
  return { ...draft, lifts: draft.lifts.flatMap(l => l.id === replacementId ? [original] : l.id === original.id ? [] : [l]) };
}

export type QuickSwapStyle = "row" | "pair" | "fold";
export const QUICK_SWAP_STYLE_KEY = "mike:quick-swap-style";
/** Three looks for Fin to compare. "row" ships; the others only show when this key is set by hand. */
export function quickSwapStyle(): QuickSwapStyle {
  try {
    const value = localStorage.getItem(QUICK_SWAP_STYLE_KEY);
    return value === "pair" || value === "fold" ? value : "row";
  } catch { return "row"; }
}
