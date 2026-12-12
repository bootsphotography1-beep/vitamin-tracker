/* Sheet presence: when a sheet is in the DOM and which pose it holds.
 *
 *   unmounted ──open──▶ pre ──entered──▶ open ──close──▶ closing ──exited──▶ unmounted
 *                        │                 ▲                │
 *                        └──close──▶ unmounted   └──open────┘   (re-open mid-close)
 *
 * "pre" is the off-screen pose the sheet mounts in for one style flush, so
 * the change to "open" is a CSS transition. Every pose change is a
 * transition, never a keyframe animation, so a close that starts while the
 * sheet is still rising (or an open while it is still falling) turns around
 * from where the sheet is, with no jump.
 */

import { MOTION_MS } from "./motionTokens";

export type SheetPhase = "unmounted" | "pre" | "open" | "closing";
export type SheetEvent = "open" | "close" | "entered" | "exited";

export function nextSheetPhase(phase: SheetPhase, event: SheetEvent): SheetPhase {
  switch (event) {
    case "open":
      if (phase === "unmounted") return "pre";
      if (phase === "closing") return "open";
      return phase;
    case "close":
      // A sheet that never left its off-screen pose has nothing to animate.
      if (phase === "pre") return "unmounted";
      if (phase === "open") return "closing";
      return phase;
    case "entered":
      return phase === "pre" ? "open" : phase;
    case "exited":
      return phase === "closing" ? "unmounted" : phase;
  }
}

/** Upper bound for a close: after this the sheet unmounts even if no
 *  transitionend arrived (backgrounded WebView, display: none parent). */
export function sheetExitFallbackMs(reducedMotion: boolean): number {
  return (reducedMotion ? MOTION_MS.sheetFade : MOTION_MS.sheetClose) + 80;
}
