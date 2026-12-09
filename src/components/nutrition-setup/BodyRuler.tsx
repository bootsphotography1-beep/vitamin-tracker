import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { haptic } from "../../lib/haptics";
import "../../styles/targets-v3.css";

/** One tick, in px. Must match `--tv3-tick` in targets-v3.css. */
export const RULER_TICK_PX = 10;

export interface BodyRulerProps {
  /** The smallest and largest value on the ruler. */
  min: number;
  max: number;
  /** The distance between two ticks. */
  step: number;
  /** The current value, snapped to the nearest tick. */
  value: number;
  /** A taller tick (a foot, ten pounds). */
  isMajor: (value: number) => boolean;
  onChange: (value: number) => void;
  /** What the control is called, for assistive tech. */
  label: string;
  /** The value as words, e.g. "5 feet 6 inches". */
  valueText: string;
  testId?: string;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * A horizontal ruler that scrolls under a fixed needle. It uses the
 * browser's own momentum and snaps to one tick at a time (CSS scroll-snap),
 * ticking on every tick it passes and tapping a little harder on the major
 * ones. One focusable slider for assistive tech, with the arrow keys.
 */
export function BodyRuler({ min, max, step, value, isMajor, onChange, label, valueText, testId }: BodyRulerProps) {
  const count = Math.round((max - min) / step) + 1;
  const toIndex = useCallback(
    (v: number) => Math.max(0, Math.min(count - 1, Math.round((v - min) / step))),
    [count, min, step],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(() => toIndex(value));
  const indexRef = useRef(index);

  // Start on the value, and follow a value that changed elsewhere.
  useLayoutEffect(() => {
    const next = toIndex(value);
    indexRef.current = next;
    setIndex(next);
    const el = scroller.current;
    if (!el) return;
    const left = next * RULER_TICK_PX;
    if (Math.abs(el.scrollLeft - left) > RULER_TICK_PX / 2) {
      try {
        if (typeof el.scrollTo === "function") el.scrollTo({ left, behavior: "auto" });
        else el.scrollLeft = left;
      } catch {
        el.scrollLeft = left;
      }
    }
  }, [value, toIndex]);

  const ticks = useMemo(() => Array.from({ length: count }, (_, i) => round(min + i * step)), [count, min, step]);

  const commit = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(count - 1, next));
      if (clamped === indexRef.current) return;
      indexRef.current = clamped;
      setIndex(clamped);
      const v = round(min + clamped * step);
      haptic(isMajor(v) ? "light" : "selection");
      onChange(v);
    },
    [count, isMajor, min, onChange, step],
  );

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(count - 1, next));
    const el = scroller.current;
    if (el) {
      try {
        if (typeof el.scrollTo === "function") el.scrollTo({ left: clamped * RULER_TICK_PX, behavior: "smooth" });
        else el.scrollLeft = clamped * RULER_TICK_PX;
      } catch {
        el.scrollLeft = clamped * RULER_TICK_PX;
      }
    }
    commit(clamped);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") go(indexRef.current - 1);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") go(indexRef.current + 1);
    else if (event.key === "PageDown") go(indexRef.current - 10);
    else if (event.key === "PageUp") go(indexRef.current + 10);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(count - 1);
    else return;
    event.preventDefault();
  };

  const current = round(min + index * step);
  return (
    <div className="tv3-ruler" data-testid={testId}>
      <div className="tv3-ruler-needle" aria-hidden="true" />
      <div
        ref={scroller}
        className="tv3-ruler-scroller"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={current}
        aria-valuetext={valueText}
        data-value={current}
        onScroll={() => {
          const el = scroller.current;
          if (el) commit(Math.round(el.scrollLeft / RULER_TICK_PX));
        }}
        onKeyDown={onKeyDown}
      >
        {ticks.map((tick) => (
          <span key={tick} className="tv3-ruler-tick" data-major={isMajor(tick) ? "true" : undefined} aria-hidden="true" />
        ))}
      </div>
    </div>
  );
}
