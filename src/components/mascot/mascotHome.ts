import { useSyncExternalStore } from "react";

/**
 * Today's header slot (`[data-mascot-home]`). It sits inside the scroll content, so whatever is portalled into it
 * scrolls with the page. DiaryScreen registers the element; the buddy layer reads it. Nothing is measured per frame.
 */
let home: HTMLElement | null = null;
const listeners = new Set<() => void>();

export function setMascotHome(node: HTMLElement | null): void {
  if (home === node) return;
  home = node;
  listeners.forEach((l) => l());
}
export function useMascotHome(): HTMLElement | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => home, () => null);
}
