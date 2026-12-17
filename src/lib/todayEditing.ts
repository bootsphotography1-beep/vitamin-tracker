/* Today edit-mode signal. The floating workout bar lives in the Train overlay
 * portal, outside Today's React tree, so it reads this tiny store to stand
 * down while Today is being edited and to come back when editing ends. */

import { useSyncExternalStore } from "react";

let editing = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function setTodayEditing(value: boolean): void {
  if (editing === value) return;
  editing = value;
  emit();
}

export function useTodayEditing(): boolean {
  return useSyncExternalStore(subscribeTodayEditing, isTodayEditing, () => false);
}

export function subscribeTodayEditing(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isTodayEditing(): boolean {
  return editing;
}

/** Tests: clear the module-level flag between cases. */
export function resetTodayEditingForTests(): void {
  setTodayEditing(false);
}
