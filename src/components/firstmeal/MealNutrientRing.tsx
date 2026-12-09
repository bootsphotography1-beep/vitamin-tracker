import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { haptic } from "../../lib/haptics";
import { RING_SIZE, segmentPath } from "../micronutrientRingGeometry";
import { useReducedMotion } from "../motion/useReducedMotion";
import { LIT_PERCENT } from "./mealCoverage";
import "../../styles/first-meal-ring.css";

const COUNT = 28;
/** Time between two segments lighting, and before the first one. */
export const SEGMENT_STAGGER_MS = 55;
export const RING_START_MS = 260;

export interface MealNutrientRingProps {
  /** Percent of a day per ring nutrient (RING_NUTRIENT_ORDER); null = unknown. */
  percents: readonly (number | null)[];
  /** Rendered size in CSS px. */
  size: number;
  /** Draw the lit segments in one by one, with a haptic tick each. */
  animate?: boolean;
  /** Spoken summary, e.g. "Lit 9 of 28 nutrients". */
  label: string;
  children?: ReactNode;
  className?: string;
  testId?: string;
}

/**
 * Mike's ring, drawn for one meal: every one of the 28 vitamins and minerals
 * is a segment, and a segment lights when this meal alone brought at least a
 * tenth of the day. Smaller amounts show as a pale segment, so nothing the
 * meal carried is hidden. The same ring the Today screen scores the day
 * with, so the first meal reads as the first piece of that ring.
 */
export function MealNutrientRing({ percents, size, animate = true, label, children, className, testId }: MealNutrientRingProps) {
  const reduced = useReducedMotion();
  const moving = animate && !reduced;
  const litIndexes = percents
    .map((percent, index) => (percent != null && percent >= LIT_PERCENT ? index : -1))
    .filter((index) => index >= 0);
  const litKey = litIndexes.join(",");

  // One selection tick per segment as it lights, in step with the drawing.
  const fired = useRef(false);
  useEffect(() => {
    if (!moving || fired.current || litIndexes.length === 0) return;
    fired.current = true;
    const timers = litIndexes.map((_, order) =>
      window.setTimeout(() => haptic("selection"), RING_START_MS + order * SEGMENT_STAGGER_MS),
    );
    return () => timers.forEach((id) => window.clearTimeout(id));
    // The ticks belong to the first drawing only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moving, litKey]);

  let order = 0;
  return (
    <div
      className={`fmr${className ? ` ${className}` : ""}`}
      data-testid={testId}
      data-motion={moving ? "animated" : "still"}
      style={{ "--fmr-size": `${size}px` } as CSSProperties}
    >
      <svg className="fmr-svg" viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} role="img" aria-label={label} focusable="false">
        <g className="fmr-track">
          {Array.from({ length: COUNT }, (_, index) => (
            <path key={index} d={segmentPath(index, COUNT)} />
          ))}
        </g>
        <g className="fmr-fill">
          {percents.map((percent, index) => {
            if (percent == null || percent <= 0) return null;
            const lit = percent >= LIT_PERCENT;
            const delay = lit ? RING_START_MS + order++ * SEGMENT_STAGGER_MS : RING_START_MS;
            return (
              <path
                key={index}
                className={lit ? "fmr-seg fmr-seg-lit" : "fmr-seg fmr-seg-trace"}
                d={segmentPath(index, COUNT)}
                pathLength={1}
                style={{ "--fmr-delay": `${delay}ms` } as CSSProperties}
              />
            );
          })}
        </g>
      </svg>
      {children ? <div className="fmr-center">{children}</div> : null}
    </div>
  );
}

/** A number that counts up from 0 to `target` once, easing out. Reduce Motion
 *  (and a target that is not a number) shows the final value straight away. */
export function useCountUp(target: number | null, durationMs = 900, delayMs = RING_START_MS): number | null {
  const reduced = useReducedMotion();
  const [value, setValue] = useState<number | null>(() => (reduced || target == null ? target : 0));
  useEffect(() => {
    if (target == null || reduced || typeof requestAnimationFrame !== "function") {
      setValue(target);
      return;
    }
    let frame = 0;
    let startedAt: number | null = null;
    const timer = window.setTimeout(() => {
      const tick = (now: number) => {
        if (startedAt == null) startedAt = now;
        const t = Math.min(1, (now - startedAt) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        setValue(target * eased);
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [target, reduced, durationMs, delayMs]);
  return value;
}
