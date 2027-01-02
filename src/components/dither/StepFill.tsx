import { useRef } from "react";
import { lineHeightAt, type StockFillProps } from "../trends/StockLine";
import { arrived, isOn, stepTone } from "./bayer";
import { CELL, useCells, type Plan } from "./useCells";
import "./dither.css";

/** The fill under every line Mike draws, in five dithered steps: a canvas behind the line, never over it, its dot or any label. */
export function StepFill({ points, drawKey, fine }: StockFillProps & { /** Smaller cells, for a sparkline. */ fine?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // GAP is kept clear under the line, so its edge stays an edge.
  const cell = fine ? 1 : CELL, GAP = fine ? 2 : 3;
  const plan: Plan = (cols, rows) => {
    const first = points[0]!.x, last = points[points.length - 1]!.x, high = rows * cell;
    const top = Array.from({ length: cols }, (_, x) => {
      const at = (x + 0.5) / cols * 100;
      return at < first || at > last ? Infinity : lineHeightAt(points, at) / 100 * high;
    });
    return (x, y, eased) => {
      const below = (y + 0.5) * cell - top[x]! - GAP;
      return below >= 0 && isOn(stepTone(below / Math.max(1, high - top[x]! - GAP)) * arrived(x / cols, eased), x, y);
    };
  };
  // The line itself can change under one drawKey (a new weigh-in), so it is part of what a run is about.
  useCells(canvas, plan, { alpha: 0.6, runKey: `${drawKey}|${points.length}|${points.map((p) => p.y.toFixed(1)).join()}`, cell });
  return <span className="dth-fill" aria-hidden="true"><canvas ref={canvas}/></span>;
}
