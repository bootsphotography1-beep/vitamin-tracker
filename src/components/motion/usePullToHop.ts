import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import {
  dampedPull,
  isEditableElement,
  isHopPull,
  isVerticalPull,
} from "./headerMascotModel";

/* The top-of-page pull (design: Header walk and pull-to-refresh hop).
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
 *  exactly when it matters. The touch stream survives, and a pull released
 *  above the threshold earns one hop; a smaller pull settles back onto the
 *  baseline. Every end and every cancel resets the pull, whatever happened
 *  in between.
 *
 *  A MOUSE is tracked with pointer events: a mouse never produces a
 *  pointercancel, so the desktop behaviour is unchanged. */

export interface PullToHopOptions {
  /** The scroller that has to be at its top. */
  scroller: HTMLElement | null;
  /** The live pull distance, in px. */
  onPull: (px: number) => void;
  /** The pull was released above the threshold: hop once. */
  onHop: () => void;
}

export interface PullToHopHandlers {
  onPointerDown: (event: ReactPointerEvent) => void;
  onPointerMove: (event: ReactPointerEvent) => void;
  onPointerUp: (event: ReactPointerEvent) => void;
  onPointerCancel: (event: ReactPointerEvent) => void;
}

interface MouseGesture {
  mode: "mouse";
  pointerId: number;
  startX: number;
  startY: number;
}

interface TouchGesture {
  mode: "touch";
  id: number;
  startX: number;
  startY: number;
}

type Gesture = MouseGesture | TouchGesture;

export function usePullToHop(options: PullToHopOptions): PullToHopHandlers {
  const gesture = useRef<Gesture | null>(null);
  // The callbacks change every render; the handlers must not.
  const latest = useRef(options);
  latest.current = options;

  /* ---------- touch: the mobile pull ---------- */

  useEffect(() => {
    const scroller = options.scroller;
    if (!scroller) return;

    const onTouchStart = (event: TouchEvent) => {
      const opts = latest.current;
      // One finger only: a pinch is not a pull.
      if (event.touches.length !== 1) {
        gesture.current = null;
        opts.onPull(0);
        return;
      }
      const touch = event.touches[0];
      if (isEditableElement(event.target as Element | null) || isEditableElement(document.activeElement)) {
        gesture.current = null;
        return;
      }
      if (scroller.scrollTop > 0) {
        gesture.current = null;
        return;
      }
      gesture.current = {
        mode: "touch",
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const opts = latest.current;
      const g = gesture.current;
      if (!g || g.mode !== "touch") return;
      const touch = Array.from(event.touches).find((t) => t.identifier === g.id);
      if (!touch) return;
      const dx = touch.clientX - g.startX;
      const dy = touch.clientY - g.startY;
      if (!isVerticalPull(dx, dy)) {
        // A horizontal touch is not a pull.
        opts.onPull(0);
        return;
      }
      if (scroller.scrollTop > 0 || isEditableElement(event.target as Element | null)) {
        opts.onPull(0);
        return;
      }
      // Only a real pull is taken over; everything else keeps scrolling.
      if (event.cancelable) event.preventDefault();
      opts.onPull(dampedPull(dy));
    };

    const onTouchEnd = (event: TouchEvent) => {
      const opts = latest.current;
      const g = gesture.current;
      if (!g || g.mode !== "touch") return;
      const touch = Array.from(event.changedTouches).find((t) => t.identifier === g.id);
      gesture.current = null;
      const dx = touch ? touch.clientX - g.startX : 0;
      const dy = touch ? touch.clientY - g.startY : 0;
      // The gesture is validated once more at the end: it must still be a
      // downward pull, and the scroller must still be at its top.
      const vertical = isVerticalPull(dx, dy);
      const atTop = scroller.scrollTop <= 0;
      const pull = vertical ? dampedPull(dy) : 0;
      if (vertical && atTop && isHopPull(pull)) opts.onHop();
      // The pull always resets, whatever the gesture ended as.
      opts.onPull(0);
    };

    const onTouchCancel = () => {
      gesture.current = null;
      latest.current.onPull(0);
    };

    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    scroller.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [options.scroller]);

  /* ---------- mouse: the desktop pull ---------- */

  const onPointerDown = useCallback((event: ReactPointerEvent) => {
    const opts = latest.current;
    // A touch is tracked with touch events: its pointer stream is
    // cancelled by the browser as soon as the page scrolls, and its
    // pointerup arrives BEFORE its touchend. A pointer event must never
    // clear a touch gesture.
    if (event.pointerType === "touch") return;
    if (isEditableElement(event.target as Element | null)) return;
    if (isEditableElement(document.activeElement)) return;
    const scroller = opts.scroller;
    if (!scroller) return;
    // Only at the very top of the main scroller.
    if (scroller.scrollTop > 0) return;
    gesture.current = {
      mode: "mouse",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  }, []);

  const onPointerMove = useCallback((event: ReactPointerEvent) => {
    const opts = latest.current;
    const g = gesture.current;
    if (!g || g.mode !== "mouse" || g.pointerId !== event.pointerId) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (!isVerticalPull(dx, dy)) {
      // A horizontal touch is not a pull.
      opts.onPull(0);
      return;
    }
    const scroller = opts.scroller;
    if (!scroller || scroller.scrollTop > 0) {
      opts.onPull(0);
      return;
    }
    opts.onPull(dampedPull(dy));
  }, []);

  const finish = useCallback((event: ReactPointerEvent, hop: boolean) => {
    const opts = latest.current;
    const g = gesture.current;
    // A pointer that is not this gesture's own pointer never touches the
    // gesture. A touch's pointerup arrives before its touchend, and it must
    // not clear the touch gesture that the touchend still needs.
    if (!g || g.mode !== "mouse" || g.pointerId !== event.pointerId) return;
    gesture.current = null;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (hop && isVerticalPull(dx, dy) && isHopPull(dampedPull(dy))) opts.onHop();
    // The pull always resets, whatever the gesture ended as.
    opts.onPull(0);
  }, []);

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
