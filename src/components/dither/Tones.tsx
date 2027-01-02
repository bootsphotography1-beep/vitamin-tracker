import { useId, type ReactNode } from "react";
import { STEP_COUNT, STEP_LIST, stepTile, TINT } from "./steps";

/** x, y, width and height of a drawing, as in its viewBox. */
type Box = readonly [number, number, number, number];
const useSvgId = () => `dth${useId().replace(/\W/g, "")}`;
// The chart's own CSS may paint every path in it, so the tile says its colour inline.
const Tile = ({ id, step, x, y, cell }: { id: string; step: number; x: number; y: number; cell: number }) =>
  <pattern id={id} width={4} height={4} patternUnits="userSpaceOnUse" patternTransform={`translate(${x} ${y}) scale(${cell})`}><path d={stepTile(step)} style={{ fill: "#fff", stroke: "none" }}/></pattern>;

/**
 * The five steps for shapes an SVG draws itself: ring arcs, ticks and wedges.
 *
 * `children(step)` is asked for the part of every shape that step covers, and each answer is cut out by that step's cells. The cells belong to
 * the drawing, not the shape, so a shape can glide to a new size under them without stretching one. Colour stays on the shapes.
 */
export function Tones({ box: [x, y, width, height], cell = 2, children }: {
  box: Box;
  /** Width of a cell in the drawing's own units; aim for 2 points on screen. */
  cell?: number;
  children: (step: number) => ReactNode;
}) {
  const id = useSvgId(), area = { x, y, width, height };
  return <g className="dth-tones" aria-hidden="true">
    <defs>{STEP_LIST.map((step) => <g key={step}>
      <Tile id={`${id}p${step}`} step={step} x={x} y={y} cell={cell}/>
      <mask id={`${id}m${step}`} maskUnits="userSpaceOnUse" {...area}><rect {...area} fill={`url(#${id}p${step})`}/></mask>
    </g>)}</defs>
    {STEP_LIST.map((step) => <g key={step} mask={`url(#${id}m${step})`}>{children(step)}</g>)}
  </g>;
}

/** The same shapes, whole, as the quiet wash under their cells. */
export const Wash = ({ children }: { children: ReactNode }) => <g opacity={TINT}>{children}</g>;

/** Bars that share rows, as on a night's sleep: each row falls through the five steps from its top, with the wash already in it. */
export function RowTones({ box: [x, y, width, height], rows, children }: { box: Box; rows: readonly { y: number; height: number }[]; children: ReactNode }) {
  const id = useSvgId(), area = { x, y, width, height };
  return <>
    <defs>
      {STEP_LIST.map((step) => <Tile key={step} id={`${id}p${step}`} step={step} x={x} y={y} cell={1}/>)}
      <mask id={id} maskUnits="userSpaceOnUse" {...area}>
        <rect {...area} fill="#fff" opacity={TINT}/>
        {rows.map((row) => STEP_LIST.map((step) => <rect key={`${row.y}-${step}`} x={x} width={width} y={row.y + row.height / STEP_COUNT * step} height={row.height / STEP_COUNT} fill={`url(#${id}p${step})`}/>))}
      </mask>
    </defs>
    <g mask={`url(#${id})`}>{children}</g>
  </>;
}
