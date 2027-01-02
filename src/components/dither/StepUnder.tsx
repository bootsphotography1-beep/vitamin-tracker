import type { StockPoint } from "../trends/StockLine";
import { StepFill } from "./StepFill";

/**
 * StepFill for charts drawn in pixels with axes of their own. It goes before the chart's SVG, so the grid, the labels and the line stay on top.
 * `runs` are the unbroken stretches of the line; each falls to `bottom`. A gap in the data stays a gap in the fill.
 */
export function StepUnder({ runs, bottom, drawKey = "", color, fine }: {
  runs: readonly (readonly StockPoint[])[];
  bottom: number;
  /** Changing it draws the fill again. */
  drawKey?: string;
  color: string;
  /** Smaller cells, for a chart a line of text high. */
  fine?: boolean;
}) {
  return <span className="dth-under" aria-hidden="true" style={{ color }}>{runs.map((run) => {
    if (run.length < 2) return null;
    const left = run[0]!.x, width = run[run.length - 1]!.x - left, top = Math.min(...run.map((p) => p.y)), height = bottom - top;
    if (!(width > 0) || !(height > 0)) return null;
    return <span key={left} style={{ left, top, width, height }}>
      <StepFill points={run.map((p) => ({ x: (p.x - left) / width * 100, y: (p.y - top) / height * 100 }))} drawKey={drawKey} fine={fine}/></span>;
  })}</span>;
}
