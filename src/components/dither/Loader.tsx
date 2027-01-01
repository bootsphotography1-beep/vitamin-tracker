import { useRef } from "react";
import { arrived, bayer } from "./bayer";
import { useCells, type Plan } from "./useCells";

/* Three ways to wait for a food search. None of them loops: each arrives once and rests until the foods replace it. The
 * search does not say how far along it is, so none of them pretends to know. "Searching…" stays beside them in plain text. */

const FOUR = bayer(4), EIGHT = bayer(8);

/** A: a small sphere, lit from the top left like the stills. */
export function LoaderA() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const plan: Plan = (cols, rows, lightInk) => {
    const r = Math.min(cols, rows) / 2 - 1;
    return (x, y, eased) => {
      const dx = (x + 0.5 - cols / 2) / r, dy = (y + 0.5 - rows / 2) / r, out = Math.hypot(dx, dy);
      if (out > 1) return 0;
      if (out > 1 - 1.3 / r) return arrived((dx + 1) / 2, eased) > 0.5 ? 1 : 0;
      const up = Math.sqrt(1 - out * out), lit = Math.max(0, -0.45 * dx - 0.6 * dy + 0.66 * up) ** 1.4;
      // Light ink draws the light; dark ink draws the shade. The lit side is the same one in both.
      return (lightInk ? 0.06 + 0.9 * lit : 0.86 - 0.9 * lit) * arrived((dx + 1) / 2, eased) > EIGHT[(y % 8) * 8 + x % 8]! ? 1 : 0;
    };
  };
  useCells(canvas, plan, { cell: 1, runKey: "in" });
  return <span className="dth-sphere" aria-hidden="true"><canvas ref={canvas}/></span>;
}

/** One placeholder line. `tone` is read along it, 0 at the start and 1 at the end. */
function Line({ width, at, cell, tone, alpha }: { width: string; at: number; cell: number; tone: (along: number) => number; alpha: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Each row starts a little after the one above it, all inside the one arrival.
  const plan: Plan = (cols) => (x, y, eased) =>
    tone(x / cols) * arrived(x / cols * 0.6 + at * 0.1, eased) > FOUR[(y % 4) * 4 + x % 4]! ? 1 : 0;
  useCells(canvas, plan, { cell, alpha, runKey: "in" });
  return <span className="dth-line" style={{ width }}><canvas ref={canvas}/></span>;
}
/** The picture, the name and its amount, where a real result row has them, so nothing moves when the foods arrive. */
const ROWS = [["62%", "38%"], ["48%", "30%"], ["70%", "42%"], ["54%", "34%"]] as const;
function Rows(line: { cell: number; tone: (along: number) => number; alpha: number }) {
  return <span className="dth-rows" aria-hidden="true">{ROWS.map(([name, amount], at) =>
    <span key={name} className="dth-row"><span className="dth-tile"><Line width="100%" at={at} {...line}/></span>
      <span className="dth-words"><Line width={name} at={at} {...line}/><Line width={amount} at={at} {...line}/></span></span>)}</span>;
}
/** B: four flat levels along the line. */
export const LoaderB = () => <Rows cell={2} alpha={0.55} tone={(along) => (11 - Math.floor(along * 4) * 3) / 16}/>;
/** C: plain, and dithered only where the line ends. */
export const LoaderC = () => <Rows cell={1} alpha={0.22} tone={(along) => (along < 0.6 ? 1 : 1 - (along - 0.6) / 0.4)}/>;
