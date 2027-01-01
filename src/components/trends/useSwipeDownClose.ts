import { useEffect, useRef, type RefObject } from "react";

/** Travel before the finger's direction is decided, and how far or how fast a pull must be to close. */
const SLOP = 8, FAR = 90, FAST = 0.5;

/**
 * Pull an open Trends card down to close it. Only a downward drag that starts with everything under the finger
 * scrolled to the top counts; a sideways one (a chart being read, chartScrub.ts) or a scroll is left alone.
 * The card follows the finger by transform. Let go early and its own transition takes it back; far or fast
 * enough and `close` runs with the card still where it is, so the close starts from there.
 */
export function useSwipeDownClose(card: RefObject<HTMLElement>, live: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    const el = card.current;
    if (!el || !live) return;
    let from: { x: number; y: number; at: number } | null = null, pulling = false, pulled = 0, base = "";
    const scrolled = (node: Element | null) => {
      for (; node && node !== el; node = node.parentElement) if (node.scrollTop > 0) return true;
      return false;
    };
    const rest = () => { el.style.removeProperty("transform"); el.style.removeProperty("transition"); };
    const start = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch || scrolled(e.target as Element)) { from = null; return; }
      from = { x: touch.clientX, y: touch.clientY, at: e.timeStamp };
      pulling = false;
    };
    const move = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!from || !touch) return;
      const dx = touch.clientX - from.x, dy = touch.clientY - from.y;
      if (!pulling) {
        const down = dy > 0 && dy > Math.abs(dx) * 1.2;
        // Held from the first move, or iOS starts a rubber-band scroll that cannot be taken back.
        if (down && e.cancelable) e.preventDefault();
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
        if (!down) { from = null; return; }
        pulling = true;
        base = getComputedStyle(el).getPropertyValue("--tt-y").trim() || "0px";
      }
      if (e.cancelable) e.preventDefault();
      pulled = Math.max(0, dy - SLOP);
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      el.style.transition = "none";
      el.style.transform = `translate3d(0, calc(${base} + ${pulled}px), 0)`;
    };
    const end = (e: TouchEvent) => {
      if (!from || !pulling) { from = null; return; }
      const speed = pulled / Math.max(1, e.timeStamp - from.at);
      from = null;
      pulling = false;
      if (e.type === "touchend" && (pulled > FAR || (pulled > SLOP * 3 && speed > FAST))) latest.current();
      else rest();
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      if (pulling || pulled) rest();
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, [card, live]);
}
