import { useEffect, useSyncExternalStore } from "react";

/** Screens that bring their own bottom action bar (Export) hide the dock while they are open.
 *  A counter, so two screens that ask at once never show the dock early. */
let hiders = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function hideDock(): () => void {
  hiders += 1;
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    hiders = Math.max(0, hiders - 1);
    emit();
  };
}

export function isDockHidden(): boolean {
  return hiders > 0;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while any screen asks for the dock to be hidden. */
export function useDockHidden(): boolean {
  return useSyncExternalStore(subscribe, isDockHidden, isDockHidden);
}

/** Hides the dock while `active` is true and the calling screen is mounted. */
export function useHideDock(active = true): void {
  useEffect(() => (active ? hideDock() : undefined), [active]);
}

export function resetDockVisibilityForTests(): void {
  hiders = 0;
  emit();
}
