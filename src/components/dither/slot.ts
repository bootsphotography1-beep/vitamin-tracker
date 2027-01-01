import { useSyncExternalStore, type ComponentType } from "react";
import type { StockPoint } from "../trends/StockLine";

/* Where a dither direction plugs into the app (phone only). Nothing is registered in a release build: the directions are
 * imported by src/lib/ditherPreview.ts, which main.tsx loads only in development and in `vite build --mode dither-preview`.
 * With nothing registered, StockLine, the food search and the workout logger draw exactly what they ship. */

export type DitherVariant = "a" | "b" | "c";

export interface DitherFillProps {
  /** The drawn line in StockLine's own 0..100 box. */
  points: readonly StockPoint[];
  /** Changing it means the chart shows something else, so the fill arrives again. */
  drawKey: string;
}

export interface DitherPreview {
  id: DitherVariant;
  Fill: ComponentType<DitherFillProps>;
  /** Beside "Searching…" while a food search waits for the online databases. */
  Loader: ComponentType<object>;
  /** The blank workout: a still above plain text. */
  Empty: ComponentType<object>;
}

let current: DitherPreview | null = null;
const listeners = new Set<() => void>();

export function showDitherPreview(next: DitherPreview | null): void {
  current = next;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export function useDitherPreview(): DitherPreview | null {
  return useSyncExternalStore(subscribe, () => current);
}
