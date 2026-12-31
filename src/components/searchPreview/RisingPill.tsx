import { useLayoutEffect, useRef } from "react";
import { MOTION_S_CURVE } from "../motion/motionTokens";
import { useReducedMotion } from "../motion/useReducedMotion";
import { macroFigure } from "./amounts";
import type { SearchVariant } from "./slot";

/** How far and how long the pill rises. B is the quiet one. */
export const RISE: Record<SearchVariant, { px: number; ms: number }> = {
  a: { px: 72, ms: 800 },
  b: { px: 40, ms: 600 },
  c: { px: 64, ms: 800 },
};

export interface Burst {
  id: number;
  x: number;
  y: number;
  energy: number | null;
  protein: number | null;
  carbohydrates: number | null;
  totalFat: number | null;
}

/** "+256 cal +5.4P +56.3C +0.5F": one pill, straight up off the logged row, gone in under a second. Nothing else moves. */
export function RisingPill({ burst, variant, onDone }: { burst: Burst; variant: SearchVariant; onDone: (id: number) => void }) {
  const node = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const done = useRef(onDone);
  done.current = onDone;
  useLayoutEffect(() => {
    const el = node.current;
    const { px, ms } = RISE[variant];
    const finish = window.setTimeout(() => done.current(burst.id), ms);
    const moves = typeof el?.animate !== "function" ? [] : [
      el.animate([{ opacity: 0, easing: MOTION_S_CURVE }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.6, easing: MOTION_S_CURVE }, { opacity: 0 }], { duration: ms, fill: "both" }),
      ...(reduced ? [] : [el.animate(
        [{ transform: "translate3d(-50%, -50%, 0) scale(0.94)" }, { transform: `translate3d(-50%, calc(-50% - ${px}px), 0) scale(1)` }],
        { duration: ms, easing: MOTION_S_CURVE, fill: "both" },
      )]),
    ];
    return () => {
      window.clearTimeout(finish);
      moves.forEach((move) => move.cancel());
    };
  }, [burst.id, variant, reduced]);
  const macro = (id: string, letter: string, n: number | null) => (n == null ? null : <span data-macro={id}>+{macroFigure(n)}{letter}</span>);
  return (
    <div ref={node} className="fsv-pill" data-testid="search-rising-pill" aria-hidden="true" style={{ left: burst.x, top: burst.y }}>
      {burst.energy == null ? null : <b>+{Math.round(burst.energy)} cal</b>}
      {macro("protein", "P", burst.protein)}
      {macro("carbohydrates", "C", burst.carbohydrates)}
      {macro("totalFat", "F", burst.totalFat)}
    </div>
  );
}
