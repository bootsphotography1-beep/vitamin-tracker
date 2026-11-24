import { useRef, type TouchEvent } from "react";

type SwipeDirection = "previous" | "next";
type Start = { id: number; x: number; y: number };

// Only exclude inputs, dialogs, sliders, and explicitly nested horizontal
// carousels. List-row buttons (Nutrients rows, Settings rows, Eat better links)
// must still allow horizontal tab swipes; a real swipe never triggers a tap.
const nonSwipeable = "input, select, textarea, [contenteditable], [role='dialog'], [role='slider'], [data-page-swipe-ignore]";

export function usePageSwipe(enabled: boolean, onSwipe: (direction: SwipeDirection) => void) {
  const start = useRef<Start | null>(null);
  const suppressClickUntil = useRef(0);
  const clear = () => { start.current = null; };

  return {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      clear();
      if (!enabled || document.documentElement.hasAttribute("data-mike-voice-over")) return;
      if (event.touches.length !== 1 || (event.target as Element).closest(nonSwipeable)) return;
      const touch = event.touches[0];
      const edge = 24;
      if (touch.clientX < edge || touch.clientX > window.innerWidth - edge) return;
      if (touch.clientY > window.innerHeight - 88) return;
      start.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      const origin = start.current;
      if (!enabled || !origin || event.touches.length !== 1) return clear();
      const touch = event.touches[0];
      const x = Math.abs(touch.clientX - origin.x);
      const y = Math.abs(touch.clientY - origin.y);
      if (touch.identifier !== origin.id || (y > 14 && y > x)) clear();
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      const origin = start.current;
      clear();
      if (!enabled || !origin || event.touches.length > 0 || document.documentElement.hasAttribute("data-mike-voice-over")) return;
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === origin.id);
      if (!touch) return;
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        suppressClickUntil.current = Date.now() + 400;
        // Finger dragging left (dx < 0) advances to the next tab on the right;
        // finger dragging right (dx > 0) returns to the previous tab on the left.
        onSwipe(dx < 0 ? "next" : "previous");
      }
    },
    onClickCapture(event: React.MouseEvent<HTMLElement>) {
      if (suppressClickUntil.current > Date.now()) {
        suppressClickUntil.current = 0;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onTouchCancel: clear,
  };
}
