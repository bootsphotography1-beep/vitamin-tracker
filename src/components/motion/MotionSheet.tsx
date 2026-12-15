/* MotionSheet: the shared bottom sheet with v9.1 open/close motion.
 *
 * ── API ────────────────────────────────────────────────────────────────────
 *
 *   <MotionSheet
 *     open={open}
 *     onClose={() => setOpen(false)}  // backdrop tap and Escape call this
 *     aria-labelledby={titleId}        // or aria-label
 *     size="auto"                      // "auto": hugs its content (action/entry sheets)
 *                                      // "tall": full height minus a 12 pt top gap
 *     stagger                          // optional: first 6 children rise in 50 ms apart
 *     onExited={() => ...}             // optional: after the close animation, once unmounted
 *   >
 *     <h2 id={titleId}>Meal and time</h2>
 *     ...
 *   </MotionSheet>
 *
 *   `useSheetPresence(open)` is exported for sheets that keep their own markup:
 *   it returns { mounted, phase, panelRef } and drives the same state machine
 *   (sheetPresence.ts); put `data-state={phase}` on the panel and backdrop and
 *   reuse the classes in motion-sheet.css.
 *
 * ── Motion ─────────────────────────────────────────────────────────────────
 *  - Open: panel slides up from below the screen, 480 ms on
 *    cubic-bezier(0.22, 1, 0.36, 1); backdrop fades in over 320 ms.
 *  - Close: same curve, 320 ms down; backdrop fades out over 240 ms.
 *  - Interruptible: open/close are CSS transitions on data-state, so a
 *    re-open mid-close (or close mid-open) reverses from the current spot.
 *  - Reduced motion: fade only (200 ms), no travel.
 *  - iOS WebView: only transform and opacity animate (no height, no animated
 *    blur); the panel is its own compositing layer and is sized from the
 *    visual viewport (--vv-visible), so the keyboard never relayouts the slide.
 *
 * ── Accessibility ──────────────────────────────────────────────────────────
 *  role="dialog" aria-modal="true"; focus moves into the panel on open and
 *  back to the opener on close; Escape closes. Portalled to <body> so app
 *  transforms (the shell scale behind sheets) never break position: fixed.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "./useReducedMotion";
import { nextSheetPhase, sheetExitFallbackMs, type SheetPhase } from "./sheetPresence";
import "../../styles/motion-tokens.css";
import "../../styles/motion-sheet.css";

export interface SheetPresence {
  mounted: boolean;
  phase: SheetPhase;
  panelRef: RefObject<HTMLDivElement>;
}

export function useSheetPresence(open: boolean, onExited?: () => void): SheetPresence {
  const reduced = useReducedMotion();
  const [phase, dispatch] = useReducer(nextSheetPhase, open ? "pre" : "unmounted");
  const panelRef = useRef<HTMLDivElement>(null);
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  // Follow `open` in the same commit (layout effect: before paint).
  useLayoutEffect(() => {
    dispatch(open ? "open" : "close");
  }, [open]);

  // pre → open: flush the off-screen pose, then take the resting pose before
  // the first paint, so the browser runs the transition between them.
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

export interface MotionSheetProps {
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
  size?: "auto" | "tall";
  stagger?: boolean;
  onExited?: () => void;
  className?: string;
  /** Tap on the backdrop closes. Default true. */
  dismissOnBackdrop?: boolean;
  "aria-labelledby"?: string;
  "aria-label"?: string;
  "data-testid"?: string;
  container?: HTMLElement | null;
}

export function MotionSheet({
  open,
  onClose,
  children,
  size = "auto",
  stagger = false,
  onExited,
  className,
  dismissOnBackdrop = true,
  container,
  ...aria
}: MotionSheetProps) {
  const reduced = useReducedMotion();
  const { mounted, phase, panelRef } = useSheetPresence(open, onExited);

  // Remember the opener when the sheet opens; hand focus back when it closes.
  useEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : null;
    return () => {
      const now = document.activeElement;
      // On a touch screen, focusing a text field summons the keyboard, so a
      // closing sheet never hands focus back to one (the iOS keyboard would
      // flash up as the sheet leaves).
      const typing = opener?.matches("input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable]");
      const touch = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
      if (typing && touch) return;
      if (opener?.isConnected && (!now || now === document.body || panelRef.current?.contains(now))) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open, panelRef]);

  // Move focus into the panel once it is in the DOM (unless something inside already has it).
  useEffect(() => {
    if (!open || !mounted) return;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  }, [open, mounted, panelRef]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape" && open) {
        event.stopPropagation();
        onClose();
      }
    },
    [open, onClose],
  );

  if (!mounted) return null;

  const state = phase === "unmounted" ? "closing" : phase;
  const closing = state === "closing";
  const sheet = (
    <div
      className={`mike-motion-sheet-root${className ? ` ${className}` : ""}`}
      data-state={state}
      data-motion={reduced ? "reduced" : "full"}
      {...(closing ? { inert: "" } : {})}
    >
      <div
        className="mike-motion-sheet-backdrop"
        data-state={state}
        aria-hidden="true"
        data-testid="motion-sheet-backdrop"
        onClick={dismissOnBackdrop ? onClose : undefined}
      />
      <div
        ref={panelRef}
        className={`mike-motion-sheet mike-motion-sheet--${size}`}
        data-state={state}
        data-stagger={stagger ? "true" : undefined}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        data-testid={aria["data-testid"] ?? "motion-sheet"}
        aria-labelledby={aria["aria-labelledby"]}
        aria-label={aria["aria-label"]}
      >
        <div className="mike-motion-sheet__grabber" aria-hidden="true" />
        <div className="mike-motion-sheet__body">
          {children}
        </div>
      </div>
    </div>
  );
  const target = container ?? (typeof document !== "undefined" ? document.body : null);
  return target ? createPortal(sheet, target) : sheet;
}
