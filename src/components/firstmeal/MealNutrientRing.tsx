import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { haptic } from "../../lib/haptics";
import { familyColor, familyOfRingIndex } from "../../lib/nutrientFamilies";
import { cue } from "../../lib/sfx";
import { polar, RING_NUTRIENT_ORDER, RING_SIZE, segmentPath } from "../micronutrientRingGeometry";
import { useReducedMotion } from "../motion/useReducedMotion";
import { LIT_PERCENT } from "./mealCoverage";
import "../../styles/first-meal-ring.css";

const COUNT = RING_NUTRIENT_ORDER.length;
export const SEGMENT_STAGGER_MS = 60;
export const RING_START_MS = 260;

export interface MealNutrientRingProps {
  /** Percent of a day per ring nutrient (RING_NUTRIENT_ORDER); null = unknown. */
  percents: readonly (number | null)[];
  /** Rendered size in CSS px. */
  size: number;
  /** Draw the lit segments in one by one, with a haptic tick each. */
  animate?: boolean;
  /** Throw particles and end the sequence with the saved-meal cue. */
  celebrate?: boolean;
  /** Spoken summary, e.g. "Lit 9 of 28 nutrients". */
  label: string;
  children?: ReactNode;
  className?: string;
  testId?: string;
  shared?: boolean;
}

/**
 * Mike's ring, drawn for one meal: every one of the 28 vitamins and minerals
 * is a segment, and a segment lights when this meal alone brought at least a
 * tenth of the day. Smaller amounts show as a pale segment, so nothing the
 * meal carried is hidden. The same ring the Today screen scores the day
 * with, so the first meal reads as the first piece of that ring.
 */
export function MealNutrientRing({ percents, size, animate = true, celebrate = false, label, children, className, testId, shared }: MealNutrientRingProps) {
  const reduced = useReducedMotion();
  const moving = animate && !reduced;
  const litCount = percents.filter((percent) => percent != null && percent >= LIT_PERCENT).length;

  // One selection tick per segment as it lights, in step with the drawing.
  useEffect(() => {
    if (!moving) return;
    const timers = Array.from({ length: litCount }, (_, order) =>
      window.setTimeout(() => haptic("selection"), RING_START_MS + order * SEGMENT_STAGGER_MS),
    );
    if (celebrate) {
      const end = RING_START_MS + Math.max(0, litCount - 1) * SEGMENT_STAGGER_MS + 180;
      timers.push(window.setTimeout(() => cue("success"), end));
    }
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [moving, litCount, celebrate]);

  let order = 0;
  return (
    <div
      className={`fmr${className ? ` ${className}` : ""}`}
      data-testid={testId}
      data-onb-ring={shared || undefined}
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
            const angle = -90 + ((index + 0.5) * 360) / COUNT;
            return (
              <g
                key={index}
                style={{
                  "--fmr-delay": `${delay}ms`,
                  "--fmr-family": familyColor(familyOfRingIndex(index)),
                } as CSSProperties}
              >
                <path
                  className={lit ? "fmr-seg fmr-seg-lit" : "fmr-seg fmr-seg-trace"}
                  d={segmentPath(index, COUNT)}
                  pathLength={1}
                />
                {lit && moving && celebrate ? [-9, 8, 2].map((offset, particle) => {
                  const start = polar(angle + offset * 0.42);
                  const direction = ((angle + offset) * Math.PI) / 180;
                  const distance = 13 + particle * 5;
                  return (
                    <circle
                      key={offset}
                      className="fmr-particle"
                      cx={start.x}
                      cy={start.y}
                      r={particle === 1 ? 2.2 : 1.5}
                      style={{
                        "--fmr-dx": `${Math.cos(direction) * distance}px`,
                        "--fmr-dy": `${Math.sin(direction) * distance}px`,
                      } as CSSProperties}
                    />
                  );
                }) : null}
              </g>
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
