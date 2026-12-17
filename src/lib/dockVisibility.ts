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
  swappers = 0;
  swapListeners.forEach((listener) => listener());
}

/* Today's edit mode swaps the dock for its own floating Add widget / Done bar.
 * Unlike hideDock (Export, an instant step aside), the dock slides down and
 * fades while the edit bar rises in its place (today-widgets.css). */
let swappers = 0;
const swapListeners = new Set<() => void>();

export function swapDock(): () => void {
  swappers += 1;
  swapListeners.forEach((listener) => listener());
  let released = false;
  return () => {
    if (released) return;
    released = true;
    swappers = Math.max(0, swappers - 1);
    swapListeners.forEach((listener) => listener());
  };
}

export function isDockSwapped(): boolean {
  return swappers > 0;
}

function subscribeSwap(listener: () => void): () => void {
  swapListeners.add(listener);
  return () => swapListeners.delete(listener);
}

/** True while Today's edit bar stands in for the dock. */
export function useDockSwapped(): boolean {
  return useSyncExternalStore(subscribeSwap, isDockSwapped, isDockSwapped);
}

/** Swaps the dock out while `active` is true and the calling screen is mounted. */
export function useSwapDock(active: boolean): void {
  useEffect(() => (active ? swapDock() : undefined), [active]);
}
