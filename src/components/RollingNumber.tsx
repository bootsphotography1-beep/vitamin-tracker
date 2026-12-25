import { useEffect, useState, type CSSProperties } from "react";
import { useReducedMotion } from "./motion/useReducedMotion";
import { useAlreadyShown } from "./motion/alreadyShown";
import { formatNumber } from "../i18n";

/** Bone Mono "Rolling price" odometer (the owner's Marked save from Noah's plan
 *  switch). Each digit is a column that translates vertically to its digit; the
 *  columns stagger 30 ms apart over --bm-dur-roll on --bm-ease-roll (see
 *  src/styles/bone-mono/today.css). Separators and signs sit still.
 *
 *  Accessibility: the visible columns are `aria-hidden` and contain no text
 *  nodes at all (their digits are CSS content), so `textContent` and the
 *  screen-reader text are exactly the final value, e.g. "1,240". Reduce Motion
 *  shows the final value immediately. */

/** False for the first painted frame (so a freshly mounted number or arc starts
 *  from zero and travels to its value), then true. Under Reduce Motion it is
 *  true from the first render: nothing animates. */
export function useSettled(): boolean {
  const reduced = useReducedMotion();
  const [settled, setSettled] = useState(useAlreadyShown());
  useEffect(() => {
    if (reduced || typeof requestAnimationFrame !== "function") {
      setSettled(true);
      return undefined;
    }
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setSettled(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [reduced]);
  return reduced || settled;
}

/** "1,240" for 1240. Whole numbers only, thousands separators. */
export function formatRolling(value: number): string {
  return formatNumber(Math.round(value));
}

export interface RollingNumberProps {
  /** A pre-formatted string ("1,240", "63", "—") or a number (rounded and grouped). */
  value: string | number | null | undefined;
  className?: string;
  "data-testid"?: string;
}

const isDigit = (ch: string) => ch >= "0" && ch <= "9";

export function RollingNumber({ value, className, "data-testid": testId }: RollingNumberProps) {
  const settled = useSettled();
  const text = value == null ? "—" : typeof value === "number" ? (Number.isFinite(value) ? formatRolling(value) : "—") : value;
  const chars = Array.from(text);
  const last = chars.length - 1;
  return (
    <span className={`bm-roll${className ? ` ${className}` : ""}`} data-testid={testId} data-settled={settled ? "true" : "false"}>
      <span className="ms-sr-only">{text}</span>
      <span className="bm-roll-cols" aria-hidden="true">
        {chars.map((ch, index) => {
          // Columns are keyed from the right so the ones digits keep their column
          // when the number gains or loses a leading digit.
          const fromRight = last - index;
          if (isDigit(ch)) {
            return (
              <span
                key={fromRight}
                className="bm-roll-col"
                data-digit={ch}
                style={{ "--bm-d": settled ? Number(ch) : 0, "--bm-n": fromRight } as CSSProperties}
              >
                <span className="bm-roll-strip" />
              </span>
            );
          }
          return <span key={fromRight} className="bm-roll-sep" data-ch={ch} />;
        })}
      </span>
    </span>
  );
}
