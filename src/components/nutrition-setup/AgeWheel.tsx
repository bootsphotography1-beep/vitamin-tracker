import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { useReducedMotion } from "../motion/useReducedMotion";
import "../../styles/targets-v3.css";

/** One row of the wheel, in px. Must match `--tv3-row` in targets-v3.css. */
export const WHEEL_ROW_PX = 44;
const VISIBLE_ROWS = 5;

export interface AgeWheelProps {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

function scrollTo(el: HTMLElement, top: number, smooth: boolean): void {
  try {
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
      return;
    }
  } catch {
    // Fall through to the plain assignment.
  }
  el.scrollTop = top;
}

/**
 * A vertical wheel of whole years: the centre row is bold, the rows beside
 * it fade. It scrolls with the browser's own momentum and snaps one row at a
 * time (CSS scroll-snap); every row that passes the centre ticks. For
 * assistive tech it is one spinbutton that answers the arrow keys.
 */
export function AgeWheel({ value, min, max, onChange }: AgeWheelProps) {
  const t = useT();
  const reduced = useReducedMotion();
  const count = max - min + 1;
  const clampIndex = useCallback((index: number) => Math.max(0, Math.min(count - 1, index)), [count]);
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(() => clampIndex(Math.round(value) - min));
  const indexRef = useRef(index);

  // The wheel starts on the value, and follows a value that changed elsewhere.
  // A scroll the person is making already sits within half a row of the value
  // it reports, so it is never pulled out from under their finger.
  useLayoutEffect(() => {
    const next = clampIndex(Math.round(value) - min);
    indexRef.current = next;
    setIndex(next);
    const el = scroller.current;
    if (el && Math.abs(el.scrollTop - next * WHEEL_ROW_PX) > WHEEL_ROW_PX / 2) scrollTo(el, next * WHEEL_ROW_PX, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, min]);

  const commit = useCallback(
    (next: number) => {
      const clamped = clampIndex(next);
      if (clamped === indexRef.current) return;
      indexRef.current = clamped;
      setIndex(clamped);
      haptic("selection");
      onChange(min + clamped);
    },
    [clampIndex, min, onChange],
  );

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    commit(Math.round(el.scrollTop / WHEEL_ROW_PX));
  };

  const go = (next: number) => {
    const clamped = clampIndex(next);
    if (scroller.current) scrollTo(scroller.current, clamped * WHEEL_ROW_PX, !reduced);
    commit(clamped);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") go(indexRef.current - 1);
    else if (event.key === "ArrowDown" || event.key === "ArrowRight") go(indexRef.current + 1);
    else if (event.key === "PageUp") go(indexRef.current - 5);
    else if (event.key === "PageDown") go(indexRef.current + 5);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(count - 1);
    else return;
    event.preventDefault();
  };

  const current = min + index;
  return (
    <div className="tv3-wheel" style={{ height: WHEEL_ROW_PX * VISIBLE_ROWS }} data-testid="ns-age-wheel-frame">
      <div className="tv3-wheel-band" aria-hidden="true">
        <span className="tv3-wheel-unit">{t("years")}</span>
      </div>
      <div
        ref={scroller}
        className="tv3-wheel-scroller"
        role="spinbutton"
        tabIndex={0}
        aria-label={t("Age")}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={current}
        aria-valuetext={t("{count} years", { count: current })}
        data-testid="ns-age-wheel"
        data-value={current}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      >
        {Array.from({ length: count }, (_, i) => {
          const distance = Math.min(2, Math.abs(i - index));
          return (
            <div
              key={i}
              className="tv3-wheel-row"
              data-distance={distance}
              aria-hidden="true"
              onClick={() => go(i)}
            >
              {min + i}
            </div>
          );
        })}
      </div>
    </div>
  );
}
