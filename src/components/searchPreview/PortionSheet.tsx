import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Food } from "../../data/foodTypes";
import type { MealId } from "../../lib/diaryMeals";
import type { DiaryEntry } from "../../lib/storage";
import { MotionSheet } from "../motion/MotionSheet";
import { MOTION_S_CURVE_RELEASE } from "../motion/motionTokens";
import { OrbitDetailInSheet } from "../orbit/OrbitDetail";
import { MacroLine, macroWords } from "./MacroLine";

/** The food detail in a sheet over the results. A shows all of it, B only what a log needs. */
export function PortionSheet({ food, open, meal, compact, onClose, onSave }: {
  food: Food | null;
  open: boolean;
  meal: MealId;
  compact: boolean;
  onClose: () => void;
  onSave: (food: Food, entry: DiaryEntry) => void;
}) {
  // State, not a ref: the sheet mounts its content a render after `open`.
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  usePullToClose(content, open, onClose);
  return (
    <MotionSheet open={open} onClose={onClose} className={`fsv-sheet${compact ? " is-compact" : ""}`} aria-label={food?.name ?? ""} data-testid="search-portion-sheet">
      <div ref={setContent}>
        {food ? (
          <OrbitDetailInSheet
            key={food.id}
            food={food}
            meal={meal}
            compact={compact}
            summary={compact ? (scaled) => <><MacroLine scaled={scaled} live className="fsv-sheet-macros" /><p className="sr-only">{macroWords(scaled)}</p></> : undefined}
            onClose={onClose}
            onSave={(entry) => onSave(food, entry)}
          />
        ) : null}
      </div>
    </MotionSheet>
  );
}

/** Pull the sheet down to close it: 1:1 under the finger, then on from where it was let go. Only from the top of its scroll. */
function usePullToClose(content: HTMLDivElement | null, open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const panel = open ? content?.closest<HTMLElement>(".mike-motion-sheet") : null;
    if (!panel) return undefined;
    const body = panel.querySelector<HTMLElement>(".mike-motion-sheet__body");
    let from: { x: number; y: number } | null = null;
    let active = false;
    let dy = 0;
    let velocity = 0;
    let last = { y: 0, at: 0 };
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      const target = event.target as Element | null;
      active = false;
      from = event.touches.length === 1 && touch && (body?.scrollTop ?? 0) <= 0 && !target?.closest("input") ? { x: touch.clientX, y: touch.clientY } : null;
      if (from) last = { y: from.y, at: event.timeStamp };
    };
    const move = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!from || !touch) return;
      const x = touch.clientX - from.x;
      const y = touch.clientY - from.y;
      if (!active) {
        if (y < -6 || Math.abs(x) > Math.max(6, Math.abs(y))) { from = null; return; }
        if (y < 8) return;
        active = true;
        panel.style.transition = "none";
      }
      event.preventDefault();
      velocity = (touch.clientY - last.y) / Math.max(1, event.timeStamp - last.at);
      last = { y: touch.clientY, at: event.timeStamp };
      dy = Math.max(0, y - 8);
      panel.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
    };
    const end = (event: TouchEvent) => {
      if (!active) return;
      active = false;
      from = null;
      const rested = event.timeStamp - last.at > 120;
      panel.style.setProperty("--mike-motion-ease-out", MOTION_S_CURVE_RELEASE);
      if (event.type === "touchend" && (dy > panel.offsetHeight * 0.3 || (!rested && velocity > 0.5 && dy > 32))) flushSync(() => close.current());
      // The sheet's own transition takes over from where the finger left it.
      panel.style.removeProperty("transition");
      panel.style.removeProperty("transform");
    };
    panel.addEventListener("touchstart", start, { passive: true });
    panel.addEventListener("touchmove", move, { passive: false });
    panel.addEventListener("touchend", end);
    panel.addEventListener("touchcancel", end);
    return () => {
      panel.removeEventListener("touchstart", start);
      panel.removeEventListener("touchmove", move);
      panel.removeEventListener("touchend", end);
      panel.removeEventListener("touchcancel", end);
    };
  }, [open, content]);
}
