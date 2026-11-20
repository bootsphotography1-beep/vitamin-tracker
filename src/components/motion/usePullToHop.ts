import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import {
  PULL_AXIS_SLOP_PX,
  REFRESH_SETTLE_MS,
  dampedPull,
  isEditableElement,
  isHopPull,
  pullAxis,
  type PullAxis,
  type PullPhase,
} from "./headerMascotModel";

/* The top-of-page pull (design: mascot-refresh.md §"Mobile pull").
 *
 *  The gesture is READ, never taken: the hook never stops the scroller and
 *  never blocks a scroll. A pull is only recognised when the main scroller
 *  is already at the top, the finger travels downwards, and the travel is
 *  more vertical than horizontal. Mid-page scrolling, a form being edited
 *  and a horizontal touch all keep their normal behaviour.
 *
 *  TOUCH is tracked with TOUCH events, not pointer events. A touch scroll
 *  makes the browser cancel the pointer stream (pointercancel) and then
 *  end the touch (touchend), so a pointer-tracked pull loses the gesture
 *  exactly when it matters. The touch stream survives, and every end and
 *  every cancel resets the pull, whatever happened in between.
 *
 *  A MOUSE is tracked with pointer events: a mouse never produces a
 *  pointercancel, so the desktop behaviour is unchanged.
 *
 *  The four phases are the stylesheet's: the surface carries
 *  `data-pull-phase` (rest · pulling · refreshing · settling) and the live
 *  distance in `--mike-pull-offset`. The hook owns the phases, the stylesheet
 *  owns the looks, and the page returns over 220 ms with an ease-out.
 *
 *  The refresh itself is the caller's: `onRefresh` may return a promise, and
 *  the page stays pulled until it settles. `onSettled` is the hop: it fires
 *  after the 220 ms settle, and only for a refresh that actually worked. */

export interface PullToHopOptions {
  /** The element that carries the gesture: the header and the page move
   *  together, so the pull may begin on either of them. */
  surface?: HTMLElement | null;
  /** The scroller that has to be at its top. */
  scroller: HTMLElement | null;
  /** The live pull distance, in px. */
  onPull?: (px: number) => void;
  /** The phase changed. */
  onPhase?: (phase: PullPhase) => void;
  /** The pull was released above the threshold. */
  onHop?: () => void;
  /** The refresh to run when the pull is released above the threshold. It
   *  may return a promise: the page stays pulled until it has settled. It
   *  may return false: the refresh did not work. */
  onRefresh?: () => void | boolean | Promise<void | boolean>;
  /** The page settled back after a refresh: `ok` says whether it worked. */
  onSettled?: (ok: boolean) => void;
  /** Reduce Motion: the page comes back at once, with no settle animation. */
  reducedMotion?: boolean;
}

export interface PullToHopHandlers {
  onPointerDown: (event: ReactPointerEvent) => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onPointerUp: (event: ReactPointerEvent) => void;
  onPointerCancel: (event: ReactPointerEvent) => void;
}

interface Gesture {
  mode: "mouse" | "touch";
  /** A pointer id, or a touch identifier. */
  id: number;
  startX: number;
  startY: number;
  /** Decided once, after a little travel, and kept for the whole gesture. */
  axis: PullAxis | null;
  /** The page was really pulled: a tap and a sideways move never are. */
  pulled: boolean;
}

type RefreshResult = void | boolean | Promise<void | boolean>;

function isPromise(value: unknown): value is Promise<void | boolean> {
  return typeof (value as Promise<void | boolean> | null)?.then === "function";
}

export function usePullToHop(options: PullToHopOptions): PullToHopHandlers {
  const gesture = useRef<Gesture | null>(null);
  const phase = useRef<PullPhase>("rest");
  const settleTimer = useRef<number | null>(null);
  // The callbacks change every render; the handlers must not.
  const latest = useRef(options);
  latest.current = options;

  const setPhase = useCallback((next: PullPhase) => {
    if (phase.current === next) return;
    phase.current = next;
    latest.current.onPhase?.(next);
  }, []);

  const setPull = useCallback((px: number) => {
    latest.current.onPull?.(px);
  }, []);

  /** The pull has begun: the page is now under the finger. */
  const beginPull = useCallback(() => {
    if (phase.current === "rest") setPhase("pulling");
  }, [setPhase]);

  /** Is the main scroller still at its top? */
  const atTop = useCallback(() => {
    const scroller = latest.current.scroller;
    if (!scroller) return true;
    return scroller.scrollTop <= 0;
  }, []);

  /** The page comes back. `ok` is undefined when no refresh ran at all.
   *
   *  A settle that is already on its way is never cancelled by a stray
   *  cancel or a second finger: the completion it carries belongs to the
   *  refresh, and the refresh is the only thing that may end it. */
  const settle = useCallback((ok?: boolean) => {
    const opts = latest.current;
    if (ok === undefined && (settleTimer.current !== null || phase.current === "refreshing")) {
      return;
    }
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    // The offset returns to zero now; the stylesheet animates the surface
    // back over 220 ms, and Reduce Motion returns it at once.
    setPull(0);
    if (opts.reducedMotion) {
      setPhase("rest");
      if (ok !== undefined) opts.onSettled?.(ok);
      return;
    }
    setPhase("settling");
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null;
      setPhase("rest");
      if (ok !== undefined) latest.current.onSettled?.(ok);
    }, REFRESH_SETTLE_MS);
  }, [setPhase, setPull]);

  /** The finger let go. */
  const release = useCallback((armed: boolean) => {
    const opts = latest.current;
    if (!armed) {
      // A short or a canceled pull settles on release.
      settle();
      return;
    }
    opts.onHop?.();
    const refresh = opts.onRefresh;
    if (!refresh) {
      settle();
      return;
    }
    // The page stays pulled while the refresh runs.
    setPhase("refreshing");
    let result: RefreshResult;
    try {
      result = refresh();
    } catch {
      settle(false);
      return;
    }
    if (isPromise(result)) {
      result.then(
        (value) => settle(value === undefined ? true : value),
        () => settle(false),
      );
      return;
    }
    settle(result === undefined ? true : result);
  }, [setPhase, settle]);

  /* ---------- touch: the mobile pull ---------- */

  useEffect(() => {
    const element = options.surface ?? options.scroller;
    if (!element) return;

    const onTouchStart = (event: TouchEvent) => {
      // One finger only: a pinch is not a pull. A second finger that lands
      // on a pull cancels THAT pull, and nothing else: a refresh that is
      // already running keeps its own completion.
      if (event.touches.length !== 1) {
        if (gesture.current) {
          gesture.current = null;
          settle();
        }
        return;
      }
      // A pull never begins inside a field, and never while one has focus.
      if (isEditableElement(event.target as Element | null) || isEditableElement(document.activeElement)) {
        gesture.current = null;
        return;
      }
      // Only at the very top of the main scroller, and only at rest.
      if (!atTop() || phase.current !== "rest") {
        gesture.current = null;
        return;
      }
      const touch = event.touches[0];
      gesture.current = {
        mode: "touch",
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        axis: null,
        pulled: false,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const g = gesture.current;
      if (!g || g.mode !== "touch") return;
      const touch = Array.from(event.touches).find((t) => t.identifier === g.id);
      if (!touch) return;
      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;
      // The axis is decided once, after a little travel: a sideways gesture
      // (a chart, a carousel) is never taken over half way through.
      if (!g.axis) {
        if (Math.abs(dx) < PULL_AXIS_SLOP_PX && Math.abs(dy) < PULL_AXIS_SLOP_PX) return;
        g.axis = pullAxis(dx, dy);
      }
      if (g.axis === "horizontal") {
        // A horizontal touch belongs to the page, never to the pull.
        setPull(0);
        return;
      }
      if (!atTop() || isEditableElement(event.target as Element | null)) {
        // The page moved under the finger: the pull is over.
        setPull(0);
        return;
      }
      const pull = dampedPull(dy);
      if (pull > 0 && event.cancelable) event.preventDefault();
      if (pull > 0) {
        g.pulled = true;
        beginPull();
      }
      // An upward move is not a pull: the pull simply returns to zero.
      setPull(pull);
    };

    const onTouchEnd = (event: TouchEvent) => {
      const g = gesture.current;
      if (!g || g.mode !== "touch") return;
      gesture.current = null;
      // A tap, and a sideways move, are not a pull at all: nothing moves and
      // nothing is refreshed.
      if (!g.pulled) return;
      const touch = Array.from(event.changedTouches).find((t) => t.identifier === g.id);
      const dy = touch ? touch.clientY - g.startY : 0;
      // The gesture is validated once more at the end: the pull that is
      // released is the pull the cue is showing. A finger that came back up
      // below the threshold disarms the refresh.
      const armed = g.axis === "vertical" && atTop() && isHopPull(dampedPull(dy));
      release(armed);
    };

    const onTouchCancel = () => {
      const g = gesture.current;
      gesture.current = null;
      // Nothing was being pulled: the browser took a gesture over, and the
      // completion of a refresh that is running is none of its business.
      if (!g) return;
      // The pull is canceled: the page settles and nothing is refreshed.
      settle();
    };

    element.addEventListener("touchstart", onTouchStart, { passive: true });
    element.addEventListener("touchmove", onTouchMove, { passive: false });
    element.addEventListener("touchend", onTouchEnd, { passive: true });
    element.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      element.removeEventListener("touchstart", onTouchStart);
      element.removeEventListener("touchmove", onTouchMove);
      element.removeEventListener("touchend", onTouchEnd);
      element.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [atTop, beginPull, options.scroller, options.surface, release, setPull, settle]);

  useEffect(() => {
    return () => {
      if (settleTimer.current !== null) {
        window.clearTimeout(settleTimer.current);
        settleTimer.current = null;
      }
    };
  }, []);

  /* ---------- mouse: the desktop pull ---------- */

  const onPointerDown = useCallback((event: ReactPointerEvent) => {
    // A touch is tracked with touch events: its pointer stream is
    // cancelled by the browser as soon as the page scrolls, and its
    // pointerup arrives BEFORE its touchend. A pointer event must never
    // clear a touch gesture.
    if (event.pointerType === "touch") return;
    if (isEditableElement(event.target as Element | null)) return;
    if (isEditableElement(document.activeElement)) return;
    if (!atTop() || phase.current !== "rest") return;
    gesture.current = {
      mode: "mouse",
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      axis: null,
      pulled: false,
    };
  }, [atTop]);

  const onPointerMove = useCallback((event: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g || g.mode !== "mouse" || g.id !== event.pointerId) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (!g.axis) {
      if (Math.abs(dx) < PULL_AXIS_SLOP_PX && Math.abs(dy) < PULL_AXIS_SLOP_PX) return;
      g.axis = pullAxis(dx, dy);
    }
    if (g.axis === "horizontal") {
      setPull(0);
      return;
    }
    if (!atTop()) {
      setPull(0);
      return;
    }
    const pull = dampedPull(dy);
    if (pull > 0) {
      g.pulled = true;
      beginPull();
    }
    setPull(pull);
  }, [atTop, beginPull, setPull]);

  const finish = useCallback((event: ReactPointerEvent, ended: boolean) => {
    const g = gesture.current;
    // A pointer that is not this gesture's own pointer never touches the
    // gesture. A touch's pointerup arrives before its touchend, and it must
    // not clear the touch gesture that the touchend still needs.
    if (!g || g.mode !== "mouse" || g.id !== event.pointerId) return;
    gesture.current = null;
    // A click is not a pull: nothing moves and nothing is refreshed.
    if (!g.pulled) return;
    const dy = event.clientY - g.startY;
    // The pull that is released is the pull the cue is showing: a finger
    // that came back up below the threshold disarms the refresh.
    const armed = ended && g.axis === "vertical" && atTop() && isHopPull(dampedPull(dy));
    release(armed);
  }, [atTop, release]);

  const onPointerUp = useCallback(
    (event: ReactPointerEvent) => finish(event, true),
    [finish],
  );
  const onPointerCancel = useCallback(
    (event: ReactPointerEvent) => finish(event, false),
    [finish],
  );

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel };
}
