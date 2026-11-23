import { useRef, type TouchEvent } from "react";

type SwipeDirection = "previous" | "next";
type Start = { id: number; x: number; y: number };

const interactive = "button, a, input, select, textarea, label, summary, [contenteditable], [role='button'], [role='dialog'], [data-page-swipe-ignore]";

export function usePageSwipe(enabled: boolean, onSwipe: (direction: SwipeDirection) => void) {
  const start = useRef<Start | null>(null);
  const clear = () => { start.current = null; };

  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      clear();
      if (!enabled || document.documentElement.hasAttribute("data-mike-voice-over")) return;
      if (event.touches.length !== 1 || (event.target as Element).closest(interactive)) return;
      const touch = event.touches[0];
      const edge = 24;
      if (touch.clientX < edge || touch.clientX > window.innerWidth - edge) return;
      start.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      const origin = start.current;
      if (!enabled || !origin || event.touches.length !== 1) return clear();
      const touch = event.touches[0];
      const x = Math.abs(touch.clientX - origin.x);
      const y = Math.abs(touch.clientY - origin.y);
      if (touch.identifier !== origin.id || (y > 12 && y > x)) clear();
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      const origin = start.current;
      clear();
      if (!enabled || !origin || event.touches.length > 0 || document.documentElement.hasAttribute("data-mike-voice-over")) return;
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === origin.id);
      if (!touch) return;
      const x = touch.clientX - origin.x;
      const y = touch.clientY - origin.y;
      if (Math.abs(x) >= 60 && Math.abs(x) > Math.abs(y) * 1.6) onSwipe(x < 0 ? "next" : "previous");
    },
    onTouchCancel: clear,
  };
}
