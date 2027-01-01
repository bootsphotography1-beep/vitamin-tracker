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
 *  back to the opener on close; Escape closes; Tab and Shift+Tab cycle
 *  through the panel's focusable controls and wrap at the ends, so focus
 *  cannot leave the sheet (nested/portalled sheets keep their own keys).
 *  Portalled to <body> so app transforms (the shell scale behind sheets)
 *  never break position: fixed.
 */

import {
  useCallback,
  useEffect,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useSwipeDownClose } from "../trends/useSwipeDownClose";
import { useReducedMotion } from "./useReducedMotion";
import { usePresence, type Presence } from "./usePresence";
import { useDismissOverlays } from "../../lib/dismissOverlays";
import "../../styles/motion-tokens.css";
import "../../styles/motion-sheet.css";

export type SheetPresence = Presence<HTMLDivElement>;

/** Candidates for keyboard focus inside a sheet panel, in DOM order. */
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "[contenteditable]",
  "[tabindex]",
].join(",");

/**
 * The panel's focusable descendants, in DOM order. Skips disabled controls,
 * negative tabindex, and anything hidden — hidden attribute, aria-hidden,
 * inert, or display/visibility none — on the element or an ancestor.
 */
function sheetFocusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    if (el instanceof HTMLInputElement && el.type === "hidden") return false;
    const tabIndex = el.getAttribute("tabindex");
    if (tabIndex !== null && Number(tabIndex) < 0) return false;
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      if (node.hasAttribute("hidden") || node.hasAttribute("inert")) return false;
      if (node.getAttribute("aria-hidden") === "true") return false;
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
      if (node === panel) break;
    }
    return true;
  });
}

/** The sheet name for the shared presence hook (usePresence.ts). */
export function useSheetPresence(open: boolean, onExited?: () => void): SheetPresence {
  return usePresence<HTMLDivElement>(open, onExited);
}

export interface MotionSheetProps {
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
  size?: "auto" | "tall";
  stagger?: boolean;
  swipeDown?: boolean;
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
  swipeDown = false,
  onExited,
  className,
  dismissOnBackdrop = true,
  container,
  ...aria
}: MotionSheetProps) {
  const reduced = useReducedMotion();
  const { mounted, phase, panelRef } = useSheetPresence(open, onExited);
  useDismissOverlays(open, onClose);
  useSwipeDownClose(panelRef, swipeDown && phase === "open", onClose);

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

  // Escape closes; Tab and Shift+Tab cycle inside the panel so focus cannot
  // leave the aria-modal sheet. Events from a nested or portaled control
  // reach this handler through the React tree (portals bubble through
  // components, not the DOM), so only act when the event's DOM target is
  // inside this panel — a nested sheet handles its own keys.
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const panel = panelRef.current;
      if (!panel || !(event.target instanceof Node) || !panel.contains(event.target)) return;
      if (event.key === "Escape") {
        if (!open) return;
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !open || event.defaultPrevented) return;
      const focusables = sheetFocusables(panel);
      const active = document.activeElement;
      // The panel itself holds focus on open; it is not in the focusables list.
      const inside = active instanceof HTMLElement && active !== panel && panel.contains(active);
      if (focusables.length === 0) {
        // Nothing to tab to: keep focus on the panel itself.
        event.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const wrap = event.shiftKey ? !inside || active === first : !inside || active === last || active === panel;
      if (wrap) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus({ preventScroll: true });
      }
    },
    [open, onClose, panelRef],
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
