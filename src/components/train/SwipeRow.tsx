import { useEffect, useRef, type PointerEvent, type ReactNode } from "react";
import { useT } from "../../i18n";
import { Icon } from "../ui/Icon";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";
import { deleteRevealProgress, deleteRevealStyle } from "../SwipeableFoodRow";

/** How far a set slides to show Delete. */
export const SET_REVEAL_PX = 84;
/** Past this share of the row's width, letting go deletes without a tap. */
export const SET_FULL_SWIPE = 0.55;
const LOCK_SLOP = 8;
/** A swipe is clearly sideways: a slanted thumb drag scrolls the list. */
const SWIPE_SLANT = 1.3;
/** A drag that starts on a protected control (the set's check) must travel
 *  this far sideways before it counts as a swipe, so a tap that rolls a
 *  little still completes the set instead of being swallowed. */
export const PROTECTED_SLOP = 26;
/** A flick only opens Delete once the row has really moved: a fast 10 px slip is not a swipe. */
export const FLICK_MIN_PX = 28;
/** Delete ignores taps this soon after it appears: a quick second tap meant for the check never deletes. */
export const DELETE_ARM_MS = 360;
const FLICK_PX_PER_MS = 0.45;

export type SwipeRelease = "close" | "open" | "delete";

/** Controls inside a set row that a swipe must never take over (the complete-set check). */
export const SWIPE_PROTECTED = "[data-swipe-protect]";

/** Whether a gesture that has moved (dx, dy) locks as a horizontal swipe yet:
 *  null = undecided, true = swipe, false = let the page scroll or the tap through. */
export function swipeLock(dx: number, dy: number, fromProtected: boolean): boolean | null {
  const dist = Math.hypot(dx, dy);
  if (dist < LOCK_SLOP) return null;
  if (Math.abs(dx) <= Math.abs(dy) * SWIPE_SLANT) return false;
  if (fromProtected && Math.abs(dx) < PROTECTED_SLOP) return null;
  return true;
}

/** Where a released swipe goes, from its offset (negative = left), the
 *  row's width and the release velocity (px/ms, negative = left). Distance or
 *  a flick both count, so a quick short flick is never ignored. */
export function swipeRelease(offset: number, width: number, velocity: number, wasOpen: boolean): SwipeRelease {
  if (width > 0 && -offset >= width * SET_FULL_SWIPE) return "delete";
  if (velocity <= -FLICK_PX_PER_MS && -offset >= FLICK_MIN_PX) return "open";
  if (velocity >= FLICK_PX_PER_MS) return "close";
  const threshold = wasOpen ? SET_REVEAL_PX * 0.65 : SET_REVEAL_PX * 0.45;
  return -offset >= threshold ? "open" : "close";
}

/**
 * A workout set that slides left to reveal Delete (Pass 1, item 6).
 *
 * Track phase: the row follows the finger 1:1 with direct transform writes,
 * no state per move. Release: Delete opens or closes on distance or flick
 * and settles on the 360 ms critically damped spring; a long swipe deletes
 * outright. Deleting never asks: the caller removes the set and shows Undo.
 *
 * The check stays in charge of its own spot: Delete is a separate pill
 * beside the slid row (never under the check), a drag that starts on the
 * check needs PROTECTED_SLOP of travel, and while Delete shows the check
 * still completes the set (and closes the row).
 */
export function SwipeRow({ open, onOpenChange, onDelete, label, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => void;
  label: string;
  children: ReactNode;
}) {
  const t = useT();
  const reduce = useReducedMotion();
  const front = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; base: number; locked: boolean | null; last: number; t: number; v: number; armed: boolean; guard: boolean } | null>(null);
  const openedAt = useRef(0);
  const suppressClick = useRef(false);

  const paint = (offset: number, animate: boolean) => {
    const el = front.current;
    if (!el) return;
    el.style.transition = animate && !reduce
      ? "transform var(--mike-spring-360-ms, 360ms) var(--mike-spring-360, cubic-bezier(.22,1,.36,1))"
      : "none";
    el.style.transform = offset ? `translate3d(${offset}px,0,0)` : "";
    const look = deleteRevealStyle(deleteRevealProgress(offset, SET_REVEAL_PX));
    const b = button.current;
    if (b) {
      b.style.transition = animate && !reduce
        ? "opacity 360ms var(--mike-spring-360, ease-out), scale 360ms var(--mike-spring-360, ease-out)"
        : "none";
      b.style.opacity = String(look.opacity);
      b.style.scale = String(look.scale);
    }
    const width = el.offsetWidth || 1;
    tray.current?.toggleAttribute("data-full", -offset >= width * SET_FULL_SWIPE);
    // The red tray exists only while the row is moved, so its edge never shows round the corners at rest.
    if (offset) tray.current?.setAttribute("data-shown", "");
    else if (animate && !reduce) window.setTimeout(() => { if (!el.style.transform) tray.current?.removeAttribute("data-shown"); }, 380);
    else tray.current?.removeAttribute("data-shown");
  };

  // The open state is the resting place; a gesture paints over it.
  useEffect(() => {
    if (open) openedAt.current = performance.now();
    if (!drag.current) paint(open ? -SET_REVEAL_PX : 0, true);
  }, [open, reduce]); // eslint-disable-line react-hooks/exhaustive-deps

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const guard = !!(e.target as Element | null)?.closest?.(SWIPE_PROTECTED);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, base: open ? -SET_REVEAL_PX : 0, locked: null, last: e.clientX, t: e.timeStamp, v: 0, armed: false, guard };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (d.locked === null) {
      const lock = swipeLock(dx, dy, d.guard);
      if (lock === null) return;
      d.locked = lock;
      if (!d.locked) { drag.current = null; return; }
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* still tracks */ }
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
    const dt = Math.max(1, e.timeStamp - d.t);
    d.v = (e.clientX - d.last) / dt;
    d.last = e.clientX; d.t = e.timeStamp;
    let offset = d.base + dx;
    // Rubber band: a right drag past closed barely moves.
    if (offset > 0) offset = offset * 0.2;
    paint(offset, false);
    const width = front.current?.offsetWidth ?? 0;
    const full = width > 0 && -offset >= width * SET_FULL_SWIPE;
    if (full !== d.armed) { d.armed = full; haptic("selection"); }
  };
  const up = (e: PointerEvent<HTMLDivElement>, cancelled = false) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId || !d.locked) return;
    suppressClick.current = true;
    window.setTimeout(() => { suppressClick.current = false; }, 0);
    const offset = Math.min(0, d.base + (e.clientX - d.x));
    const width = front.current?.offsetWidth ?? 0;
    const where = cancelled ? (open ? "open" : "close") : swipeRelease(offset, width, d.v, open);
    if (where === "delete") {
      // Slide the rest of the way off, then the list closes the gap.
      const el = front.current;
      if (el && !reduce) {
        el.style.transition = "transform 200ms cubic-bezier(.22,1,.36,1)";
        el.style.transform = `translate3d(${-width}px,0,0)`;
      }
      onDelete();
      return;
    }
    if ((where === "open") !== open) { haptic("light"); onOpenChange(where === "open"); }
    else paint(open ? -SET_REVEAL_PX : 0, true);
  };

  return (
    <div className="tr-swipe" data-open={open || undefined}>
      <div ref={tray} className="tr-swipe-tray">
        <button ref={button} type="button" className="tr-swipe-delete" tabIndex={open ? 0 : -1} aria-hidden={!open}
          aria-label={label} onClick={() => {
            // Only a Delete that has settled in place counts: a quick second tap meant for the check is ignored.
            if (performance.now() - openedAt.current < DELETE_ARM_MS) return;
            onDelete();
          }}>
          <Icon name="trash" size={20}/>{t("Delete")}
        </button>
      </div>
      <div ref={front} className="tr-swipe-front"
        onPointerDown={down} onPointerMove={move} onPointerUp={e => up(e)} onPointerCancel={e => up(e, true)}
        onClickCapture={e => {
          // A swipe's trailing click, or a tap on an open row, only closes it.
          if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); return; }
          if (open) {
            // The check always works: it completes the set and the row slides home. Anything else only closes.
            if ((e.target as Element | null)?.closest?.(SWIPE_PROTECTED)) { onOpenChange(false); return; }
            e.stopPropagation(); e.preventDefault(); haptic("light"); onOpenChange(false);
          }
        }}>
        {children}
      </div>
    </div>
  );
}
