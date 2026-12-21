import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";
import { groupThousands } from "../../lib/format";
import { haptic } from "../../lib/haptics";
import { round } from "../../lib/nutrition";
import { cue } from "../../lib/sfx";
import { useReducedMotion } from "../motion/useReducedMotion";
import { kgToLb, lbToKg, type UnitSystem } from "./units";

/** How wide one step of the ruler is, in pixels. */
const TICK_PX = 16;

/** The ruler offers fifty steps in either system: 1–50 lb, or 0.5–25 kg. */
const STEP_COUNT = 50;

export interface WeightGoalWheelProps {
  /** Which way the goal moves the target. */
  goal: "cut" | "gain";
  /** The unit system the ruler is drawn in. */
  units: UnitSystem;
  /** The size of the change, in kilograms. Always a positive number. */
  magnitudeKg: number;
  /** The person's current weight, when it is known. */
  currentWeightKg?: number | null;
  /** Called with the new size of the change, in kilograms. */
  onChange: (magnitudeKg: number) => void;
  /** The live daily energy target, when the profile can produce one. */
  calories?: number | null;
  /** The label above the live energy target. */
  caloriesLabel?: string;
}

interface Ruler {
  /** The value of every step, in the display unit. */
  values: number[];
  /** The unit the ruler is drawn in. */
  unit: string;
  /** A tall tick. */
  major: (value: number) => boolean;
  /** A tall tick with a number on it. */
  labelled: (value: number) => boolean;
}

/** The ruler for one unit system: fifty steps, a tick on every one of them. */
function rulerFor(units: UnitSystem): Ruler {
  if (units === "imperial") {
    return {
      values: Array.from({ length: STEP_COUNT }, (_, index) => 1 + index),
      unit: "lb",
      major: (value) => value % 5 === 0,
      labelled: (value) => value % 5 === 0,
    };
  }
  return {
    values: Array.from({ length: STEP_COUNT }, (_, index) => round(0.5 + index * 0.5, 1)),
    unit: "kg",
    major: (value) => Number.isInteger(value),
    labelled: (value) => value % 5 === 0,
  };
}

/** The step a size of change sits on. */
function indexFor(ruler: Ruler, magnitudeKg: number, units: UnitSystem): number {
  const display = units === "imperial" ? kgToLb(magnitudeKg) : magnitudeKg;
  const step = ruler.values[1] - ruler.values[0];
  const index = Math.round((display - ruler.values[0]) / step);
  return Math.max(0, Math.min(ruler.values.length - 1, index));
}

/** "4.5 kg" reads better than "4.50 kg". */
function formatValue(value: number): string {
  return Number.isInteger(value) ? String(value) : String(round(value, 1));
}

/**
 * The weight-goal ruler.
 *
 * A cut or a gain is a SIZE, not a number typed into a box: the ruler scrolls
 * under a fixed needle, and the readout says how much the target moves.
 *
 * The control is honest about being a slider: it is one focusable element
 * with the slider role, it answers the arrow keys, the page keys and Home/End,
 * and it carries two buttons that move it one step at a time. Dragging, the
 * wheel and the keyboard all end in the same place, and the value the parent
 * holds is always the one on screen.
 *
 * The needle never moves: the ruler moves under it. That keeps the readout
 * still while the numbers change, and it makes the target easy to read at a
 * glance.
 */
export function WeightGoalWheel({
  goal,
  units,
  magnitudeKg,
  currentWeightKg,
  onChange,
  calories,
  caloriesLabel,
}: WeightGoalWheelProps) {
  const t = useT();
  const reducedMotion = useReducedMotion();
  const ruler = useMemo(() => rulerFor(units), [units]);
  const [index, setIndex] = useState(() => indexFor(ruler, magnitudeKg, units));
  const [dragging, setDragging] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const indexRef = useRef(index);
  const draggingRef = useRef(false);
  const ignoreScrollUntilRef = useRef(0);
  const dragStart = useRef({ x: 0, scroll: 0 });

  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  const scrollToIndex = useCallback(
    (next: number, smooth: boolean) => {
      const track = trackRef.current;
      if (!track) return;
      const left = next * TICK_PX;
      if (smooth && !reducedMotion) {
        ignoreScrollUntilRef.current = Date.now() + 360;
      }
      try {
        if (typeof track.scrollTo === "function") {
          track.scrollTo({ left, behavior: smooth && !reducedMotion ? "smooth" : "auto" });
          return;
        }
      } catch {
        // Fall through to the plain assignment below.
      }
      track.scrollLeft = left;
    },
    [reducedMotion],
  );

  /** Move to a step: the ruler, the readout and the parent all follow. */
  const applyIndex = useCallback(
    (next: number, options?: { scroll?: boolean }) => {
      const clamped = Math.max(0, Math.min(ruler.values.length - 1, next));
      // Each step on the ruler ticks, with a selection haptic on the tick.
      if (clamped !== indexRef.current) {
        haptic("selection");
        cue("tick", { haptics: false });
      }
      indexRef.current = clamped;
      setIndex(clamped);
      const value = ruler.values[clamped];
      const kg = units === "imperial" ? lbToKg(String(value)) : value;
      onChange(round(kg ?? magnitudeKg, 2));
      if (options?.scroll !== false) scrollToIndex(clamped, true);
    },
    [magnitudeKg, onChange, ruler, scrollToIndex, units],
  );

  // Align the scroll track on initial mount and whenever the unit scale changes.
  useLayoutEffect(() => {
    scrollToIndex(indexRef.current, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units]);

  // A change that came from outside the ruler (a restored goal, a unit
  // switch) moves the needle to it.
  useEffect(() => {
    const next = indexFor(ruler, magnitudeKg, units);
    if (next !== indexRef.current) {
      indexRef.current = next;
      setIndex(next);
      scrollToIndex(next, false);
    }
  }, [magnitudeKg, ruler, scrollToIndex, units]);

  // The wheel over the ruler turns the target instead of the page. It is a
  // native listener on purpose: a React wheel handler cannot stop the page
  // from scrolling under it.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const onWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      event.preventDefault();
      ignoreScrollUntilRef.current = 0;
      track.scrollLeft += delta;
    };
    track.addEventListener("wheel", onWheel, { passive: false });
    return () => track.removeEventListener("wheel", onWheel);
  }, []);

  const onScroll = useCallback(() => {
    if (draggingRef.current || Date.now() < ignoreScrollUntilRef.current) return;
    const track = trackRef.current;
    if (!track) return;
    const next = Math.round(track.scrollLeft / TICK_PX);
    if (next !== indexRef.current) applyIndex(next, { scroll: false });
  }, [applyIndex]);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    ignoreScrollUntilRef.current = 0;
    // A touch scrolls the ruler natively; only a mouse is dragged by hand.
    if (event.pointerType !== "mouse") return;
    const track = trackRef.current;
    if (!track) return;
    draggingRef.current = true;
    setDragging(true);
    dragStart.current = { x: event.clientX, scroll: track.scrollLeft };
    try {
      track.setPointerCapture(event.pointerId);
    } catch {
      // A pointer capture is a nicety, not a requirement.
    }
  }, []);

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      const track = trackRef.current;
      if (!track) return;
      track.scrollLeft = dragStart.current.scroll - (event.clientX - dragStart.current.x);
      const next = Math.round(track.scrollLeft / TICK_PX);
      if (next !== indexRef.current) applyIndex(next, { scroll: false });
    },
    [applyIndex],
  );

  const endDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setDragging(false);
      const track = trackRef.current;
      try {
        track?.releasePointerCapture(event.pointerId);
      } catch {
        // Nothing to release.
      }
      const next = Math.round((track?.scrollLeft ?? 0) / TICK_PX);
      applyIndex(next);
    },
    [applyIndex],
  );

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 5 : 1;
      let next: number | null = null;
      if (event.key === "ArrowRight" || event.key === "ArrowUp") next = indexRef.current + step;
      else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = indexRef.current - step;
      else if (event.key === "PageUp") next = indexRef.current + 5;
      else if (event.key === "PageDown") next = indexRef.current - 5;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = ruler.values.length - 1;
      if (next == null) return;
      event.preventDefault();
      applyIndex(next);
    },
    [applyIndex, ruler],
  );

  const value = ruler.values[index];
  const sign = goal === "cut" ? "−" : "+";
  const readout = `${sign}${formatValue(value)} ${ruler.unit}`;

  const current = currentWeightKg != null
    ? units === "imperial" ? kgToLb(currentWeightKg) : round(currentWeightKg, 1)
    : null;
  const target = current != null
    ? goal === "cut" ? round(current - value, 1) : round(current + value, 1)
    : null;

  const label = goal === "cut" ? t("Target weight change") : t("Target weight gain");
  const decreaseLabel = goal === "cut" ? t("Decrease target weight change") : t("Decrease target weight gain");
  const increaseLabel = goal === "cut" ? t("Increase target weight change") : t("Increase target weight gain");

  return (
    <div className="ns-wheel" data-testid="ns-goal-wheel" data-goal={goal}>
      <p className="ns-wheel-readout" data-testid="ns-goal-wheel-readout" aria-live="polite">
        <span className="ns-wheel-value" key={readout}>{readout}</span>
      </p>

      {current != null && target != null ? (
        <p className="ns-wheel-from-to" data-testid="ns-goal-wheel-target">
          {formatValue(current)} {ruler.unit} → {formatValue(target)} {ruler.unit}
        </p>
      ) : null}

      <div className="ns-wheel-stage">
        <div
          ref={trackRef}
          className={`ns-wheel-track${dragging ? " is-dragging" : ""}`}
          data-testid="ns-goal-wheel-track"
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={ruler.values[0]}
          aria-valuemax={ruler.values[ruler.values.length - 1]}
          aria-valuenow={value}
          aria-valuetext={readout}
          onScroll={onScroll}
          onTouchStart={() => { ignoreScrollUntilRef.current = 0; }}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {ruler.values.map((tick, tickIndex) => (
            <span
              key={tickIndex}
              className={`ns-wheel-tick${ruler.major(tick) ? " is-major" : ""}${ruler.labelled(tick) ? " is-labelled" : ""}`}
              aria-hidden="true"
            >
              {ruler.labelled(tick) ? <span className="ns-wheel-label">{formatValue(tick)}</span> : null}
            </span>
          ))}
        </div>
        <div className="ns-wheel-needle" aria-hidden="true" />
      </div>

      <div className="ns-wheel-controls">
        <button
          type="button"
          className="ns-wheel-nudge"
          data-testid="ns-goal-wheel-down"
          aria-label={decreaseLabel}
          onClick={() => applyIndex(indexRef.current - 1)}
        >
          −
        </button>
        <button
          type="button"
          className="ns-wheel-nudge"
          data-testid="ns-goal-wheel-up"
          aria-label={increaseLabel}
          onClick={() => applyIndex(indexRef.current + 1)}
        >
          +
        </button>
      </div>

      <p className="ns-wheel-hint">
        {t("Drag the ruler, scroll it, or use the arrow keys.")}
      </p>

      {calories != null ? (
        <p className="ns-wheel-calories" data-testid="ns-goal-wheel-calories">
          {t("{label} {kcal} kcal per day", { label: caloriesLabel ?? t("Target"), kcal: groupThousands(calories) })}
        </p>
      ) : null}
    </div>
  );
}
