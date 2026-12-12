import { useSyncExternalStore } from "react";
import type { DayInputs } from "./evaluateCompletion";

/**
 * Today publishes the inputs the reward gates read, computed from the SAME score the ring shows
 * (spec 9.1: no second computation). The buddy layer subscribes; nothing here is persisted or sent anywhere.
 */
let current: DayInputs | null = null;
const listeners = new Set<() => void>();

export function publishMascotDay(next: DayInputs | null): void {
  current = next;
  listeners.forEach((l) => l());
}
export function getMascotDay(): DayInputs | null { return current; }
export function useMascotDay(): DayInputs | null {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, getMascotDay, () => null);
}
