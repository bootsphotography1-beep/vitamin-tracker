import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { cue } from "../../lib/sfx";
import { haptic } from "../../lib/haptics";
import { familyColor, familyOfRingIndex } from "../../lib/nutrientFamilies";
import { RING_SIZE, segmentPath } from "../micronutrientRingGeometry";
import { useReducedMotion } from "../motion/useReducedMotion";
import { Icon } from "../ui/Icon";
import "../../styles/targets-v3.css";

const SEGMENTS = 28;
/** The ring fills clockwise in about 2.4 s. */
export const BUILD_MS = 2400;
/** A beat on the finished ring before the reveal. */
const HOLD_MS = 420;
/** Reduced motion shows the finished state, then moves on after this. */
export const BUILD_REDUCED_MS = 600;
/** The segment ticks never come closer than this. */
const TICK_THROTTLE_MS = 40;

export interface BuildingYourDayProps {
  /** "snack", "lunch": the meal the third row names. */
  meal: string;
  /** The ring closed: show the reveal. */
  onDone: () => void;
}

/** Three rows tick in order as the ring passes a third, two thirds, and the end. */
const ROW_AT = [1 / 3, 2 / 3, 1] as const;

/**
 * "Building your day": a 28-segment ring fills clockwise, each segment in its
 * nutrient family's colour, with a serif percent in the middle and a checklist
 * that ticks in order. A soft tick per segment, a success as it closes, and it
 * hands over by itself. With Reduce Motion it is shown finished and moves on
 * after 600 ms.
 */
export function BuildingYourDay({ meal, onDone }: BuildingYourDayProps) {
  const t = useT();
  const reduced = useReducedMotion();
  const [progress, setProgress] = useState(reduced ? 1 : 0);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (reduced || typeof requestAnimationFrame !== "function") {
      setProgress(1);
      cue("success");
      const timer = window.setTimeout(() => done.current(), BUILD_REDUCED_MS);
      return () => window.clearTimeout(timer);
    }
    let frame = 0;
    let startedAt: number | null = null;
    let lastLit = 0;
    let lastTickAt = -Infinity;
    let closed = false;
    let timer = 0;
    const tick = (now: number) => {
      if (startedAt == null) startedAt = now;
      const elapsed = Math.min(1, (now - startedAt) / BUILD_MS);
      // Gently eased at both ends, so the ring starts and lands softly.
      const eased = elapsed < 0.5 ? 2 * elapsed * elapsed : 1 - Math.pow(-2 * elapsed + 2, 2) / 2;
      setProgress(eased);
      const lit = Math.floor(eased * SEGMENTS + 1e-6);
      if (lit > lastLit) {
        lastLit = lit;
        if (now - lastTickAt >= TICK_THROTTLE_MS) {
          lastTickAt = now;
          haptic("selection");
        }
      }
      if (elapsed < 1) {
        frame = requestAnimationFrame(tick);
      } else if (!closed) {
        closed = true;
        cue("success");
        timer = window.setTimeout(() => done.current(), HOLD_MS);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [reduced]);

  const percent = Math.round(progress * 100);
  const lit = Math.floor(progress * SEGMENTS + 1e-6);
  const rows = [t("Vitamin and mineral targets"), t("Calories and macros"), t("Your {meal}", { meal })];

  return (
    <div className="fm-inner tv3-build" data-testid="fm-targets-building" data-percent={percent}>
      <div
        className="tv3-build-ring"
        data-onb-ring
        role="progressbar"
        aria-label={t("Building your day")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <svg viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} className="tv3-build-svg" aria-hidden="true" focusable="false">
          <g className="tv3-build-track">
            {Array.from({ length: SEGMENTS }, (_, i) => (
              <path key={i} d={segmentPath(i, SEGMENTS)} />
            ))}
          </g>
          <g>
            {Array.from({ length: SEGMENTS }, (_, i) => (
              <path
                key={i}
                d={segmentPath(i, SEGMENTS)}
                className="tv3-build-seg"
                data-on={i < lit ? "true" : undefined}
                style={{ stroke: familyColor(familyOfRingIndex(i)) }}
              />
            ))}
          </g>
        </svg>
        <p className="tv3-build-percent" aria-hidden="true">
          <span className="tv3-build-num">
            {percent}
            <small>%</small>
          </span>
        </p>
      </div>

      <h1 className="tv3-build-title" tabIndex={-1}>
        {t("Building your day")}
      </h1>

      <ul className="tv3-build-list" data-testid="fm-targets-checklist">
        {rows.map((label, i) => {
          const ticked = progress >= ROW_AT[i] - 1e-6;
          return (
            <li key={label} className="tv3-build-row" data-ticked={ticked ? "true" : undefined}>
              <span className="tv3-build-tick" aria-hidden="true">
                {ticked ? <Icon name="check" size={16} /> : null}
              </span>
              <span>{label}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
