import { useRef } from "react";
import { arrived, isOn } from "./bayer";
import { useCells, type Plan } from "./useCells";
import "./dither.css";

/** One placeholder line, in four flat levels from its start to its end. */
function Line({ width, at }: { width: string; at: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Each row starts a little after the one above it, all inside the one arrival.
  const plan: Plan = (cols) => (x, y, eased) =>
    isOn((11 - Math.floor(x / cols * 4) * 3) / 16 * arrived(x / cols * 0.6 + at * 0.1, eased), x, y);
  useCells(canvas, plan, { alpha: 0.55, runKey: "in" });
  return <span className="dth-line" style={{ width }}><canvas ref={canvas}/></span>;
}

/** The name and its amount, where a real result row has them, so nothing moves when the foods arrive. */
const ROWS = [["62%", "38%"], ["48%", "30%"], ["70%", "42%"], ["54%", "34%"]] as const;

/** The phone's food search while it waits for the online databases. It arrives once and rests until the foods replace it:
 *  the search does not say how far along it is, so this does not pretend to know. "Searching…" stays beside it as text. */
export function StepRows() {
  return <span className="dth-rows" aria-hidden="true">{ROWS.map(([name, amount], at) =>
    <span key={name} className="dth-row"><span className="dth-tile"><Line width="100%" at={at}/></span>
      <span className="dth-words"><Line width={name} at={at}/><Line width={amount} at={at}/></span></span>)}</span>;
}
