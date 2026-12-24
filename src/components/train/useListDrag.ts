import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

/** Travel that makes a press a drag. */
const SLOP = 8;
/** Speed kept per millisecond after letting go, as iOS scrolling slows down. */
const DECAY = .998;

/**
 * Lets something floating over a list scroll it: a finger that starts on it and moves up or down
 * drags the list, with the same glide after letting go. Taps still reach the buttons inside.
 */
export function useListDrag(listOf: (el: HTMLElement) => HTMLElement | null | undefined) {
  const drag = useRef<{ id: number; y: number; top: number; last: number; time: number; speed: number; moving: boolean } | null>(null);
  const dragged = useRef(false);
  const frame = useRef(0);
  const settle = useRef(() => {});
  useEffect(() => () => settle.current(), []);

  const fling = (list: HTMLElement, speed: number) => {
    let v = speed, at = performance.now(), top = list.scrollTop;
    const stop = () => {
      cancelAnimationFrame(frame.current);
      list.removeEventListener("touchstart", stop);
      list.removeEventListener("wheel", stop);
    };
    const step = (now: number) => {
      const ms = Math.max(0, now - at);
      at = now;
      top += v * ms;
      v *= DECAY ** ms;
      list.scrollTop = top;
      // Slow, or at either end of the list.
      if (Math.abs(v) < .02 || Math.abs(list.scrollTop - top) > 2) stop();
      else frame.current = requestAnimationFrame(step);
    };
    settle.current = stop;
    list.addEventListener("touchstart", stop, { passive: true });
    list.addEventListener("wheel", stop, { passive: true });
    frame.current = requestAnimationFrame(step);
  };

  const end = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current, list = listOf(e.currentTarget);
    drag.current = null;
    if (!d?.moving || !list) return;
    // The click after a drag comes at once, if at all.
    window.setTimeout(() => { dragged.current = false; }, 0);
    if (e.type !== "pointercancel" && e.timeStamp - d.time < 90 && Math.abs(d.speed) > .1) fling(list, d.speed);
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      settle.current();
      dragged.current = false;
      const list = listOf(e.currentTarget);
      drag.current = list && e.isPrimary && e.pointerType !== "mouse"
        ? { id: e.pointerId, y: e.clientY, top: list.scrollTop, last: e.clientY, time: e.timeStamp, speed: 0, moving: false } : null;
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current, list = listOf(e.currentTarget);
      if (!d || !list || d.id !== e.pointerId) return;
      if (!d.moving) {
        if (Math.abs(e.clientY - d.y) < SLOP) return;
        d.moving = dragged.current = true;
        // Start from here, so the list doesn't jump by the slop.
        d.y = e.clientY;
        d.top = list.scrollTop;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* still tracks */ }
      }
      d.speed = (d.last - e.clientY) / Math.max(1, e.timeStamp - d.time);
      d.last = e.clientY;
      d.time = e.timeStamp;
      list.scrollTop = d.top + d.y - e.clientY;
    },
    onPointerUp: end,
    onPointerCancel: end,
    onClickCapture: (e: MouseEvent) => {
      if (!dragged.current) return;
      dragged.current = false;
      e.stopPropagation();
      e.preventDefault();
    },
  };
}
