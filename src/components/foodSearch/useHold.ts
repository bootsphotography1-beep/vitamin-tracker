import { useEffect, useMemo, useRef, type MouseEvent, type PointerEvent } from "react";

export const HOLD_MS = 420;
/** Further than this is a scroll, not a hold. */
const SLOP_PX = 10;

/** Press and hold a row (or right-click it, or the keyboard's menu key). Scrolling, lifting early and a second finger cancel. */
export function useHold(onHold: () => void) {
  const latest = useRef(onHold);
  latest.current = onHold;
  const timer = useRef(0);
  const from = useRef({ x: 0, y: 0 });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return useMemo(() => {
    const cancel = () => window.clearTimeout(timer.current);
    return {
      onPointerDown: (event: PointerEvent) => {
        cancel();
        if (event.button !== 0 || !event.isPrimary) return;
        from.current = { x: event.clientX, y: event.clientY };
        timer.current = window.setTimeout(() => latest.current(), HOLD_MS);
      },
      onPointerMove: (event: PointerEvent) => {
        if (Math.hypot(event.clientX - from.current.x, event.clientY - from.current.y) > SLOP_PX) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onContextMenu: (event: MouseEvent) => {
        event.preventDefault();
        cancel();
        latest.current();
      },
    };
  }, []);
}
