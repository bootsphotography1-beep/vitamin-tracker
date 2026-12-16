/* usePresence: keep an overlay mounted through its exit, for sheets and menus alike.
 *
 * Drives the sheetPresence.ts state machine (pre → open → closing → unmounted). Put `data-state={phase}` on the
 * animated element (and its scrim) and give it `ref={panelRef}`; the CSS owns the poses (motion-sheet.css for
 * sheets, popover.css `.mike-pop` / `.mike-pop-scrim` for menus). Every pose change is a transition, so reopening
 * mid-close (or closing mid-open) turns around from where the element is. Unmount waits for the panel's own
 * transitionend, with a fallback for a backgrounded WebView or Reduce Motion with no transition at all.
 */

import { useEffect, useLayoutEffect, useReducer, useRef, type RefObject } from "react";
import { useReducedMotion } from "./useReducedMotion";
import { nextSheetPhase, sheetExitFallbackMs, type SheetPhase } from "./sheetPresence";

export interface Presence<T extends HTMLElement = HTMLDivElement> {
  mounted: boolean;
  phase: SheetPhase;
  panelRef: RefObject<T>;
}

export function usePresence<T extends HTMLElement = HTMLDivElement>(open: boolean, onExited?: () => void): Presence<T> {
  const reduced = useReducedMotion();
  const [phase, dispatch] = useReducer(nextSheetPhase, open ? "pre" : "unmounted");
  const panelRef = useRef<T>(null);
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  // Follow `open` in the same commit (layout effect: before paint).
  useLayoutEffect(() => {
    dispatch(open ? "open" : "close");
  }, [open]);

  // pre → open: flush the starting pose, then take the resting pose before the first paint, so the browser runs
  // the transition between them.
  useLayoutEffect(() => {
    if (phase !== "pre") return;
    const el = panelRef.current;
    if (el) void el.getBoundingClientRect();
    dispatch("entered");
  }, [phase]);

  // closing → unmounted on the panel's own transitionend, with a fallback.
  useEffect(() => {
    if (phase !== "closing") return;
    const el = panelRef.current;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      dispatch("exited");
    };
    const onEnd = (event: TransitionEvent) => {
      if (event.target !== el) return;
      if (event.propertyName === "transform" || event.propertyName === "opacity") finish();
    };
    el?.addEventListener("transitionend", onEnd);
    const timer = window.setTimeout(finish, sheetExitFallbackMs(reduced));
    return () => {
      done = true;
      el?.removeEventListener("transitionend", onEnd);
      window.clearTimeout(timer);
    };
  }, [phase, reduced]);

  const prevPhase = useRef(phase);
  useEffect(() => {
    if (prevPhase.current === "closing" && phase === "unmounted") onExitedRef.current?.();
    prevPhase.current = phase;
  }, [phase]);

  return { mounted: phase !== "unmounted", phase, panelRef };
}
