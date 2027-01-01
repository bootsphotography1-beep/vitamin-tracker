import { useMemo, useRef } from "react";
import { lineHeightAt } from "../trends/StockLine";
import { arrived, bayer, edgeTone, fadeTone, stepTone, type MatrixSize, type Tone } from "./bayer";
import type { DitherFillProps } from "./slot";
import { useCells, type Plan } from "./useCells";

/** Points kept clear under the line, so its edge stays an edge. */
const GAP = 3;

/** The dithered area under a StockLine: a canvas behind the line, never over it, its dot or any label. */
function Fill({ points, drawKey, cell, size, tone, alpha }: DitherFillProps & { cell: number; size: MatrixSize; tone: Tone; alpha: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const matrix = useMemo(() => bayer(size), [size]);
  const plan: Plan = (cols, rows) => {
    const first = points[0]!.x, last = points[points.length - 1]!.x, high = rows * cell;
    const top = Array.from({ length: cols }, (_, x) => {
      const at = (x + 0.5) / cols * 100;
      return at < first || at > last ? Infinity : lineHeightAt(points, at) / 100 * high;
    });
    return (x, y, eased) => {
      const below = (y + 0.5) * cell - top[x]! - GAP;
      if (!(below >= 0)) return 0;
      const room = Math.max(1, high - top[x]! - GAP);
      return tone(below / room, below) * arrived(x / cols, eased) > matrix[(y % size) * size + x % size]! ? 1 : 0;
    };
  };
  // The line itself can change under one drawKey (a new weigh-in), so it is part of what a run is about.
  useCells(canvas, plan, { cell, alpha, runKey: `${drawKey}|${points.length}|${points.map((p) => p.y.toFixed(1)).join()}` });
  return <span className="dth-fill" aria-hidden="true"><canvas ref={canvas}/></span>;
}

export const FillA = (props: DitherFillProps) => <Fill {...props} cell={1} size={8} tone={fadeTone} alpha={0.62}/>;
export const FillB = (props: DitherFillProps) => <Fill {...props} cell={2} size={4} tone={stepTone} alpha={0.6}/>;
export const FillC = (props: DitherFillProps) => <Fill {...props} cell={1} size={4} tone={edgeTone} alpha={0.75}/>;
