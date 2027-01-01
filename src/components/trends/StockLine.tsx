import { useId, type ComponentType, type PointerEvent } from "react";
import { haptic } from "../../lib/haptics";
import "./stockLine.css";
import { chartScrubProps } from "../motion/chartScrub";

/**
 * The one line every Trends card draws: a clean curve with a soft fill under it and a dot on the latest value,
 * like a stock chart. No grid, no goal line, no dashed trend.
 *
 * `points` are placed by their own x (0..1), so days with nothing recorded leave a gap in time, not a dip.
 */
export interface StockPoint { x: number; y: number }

/** What a chart's own fill is given: the drawn line in this file's 0..100 box, and the key that redraws it. */
export interface StockFillProps { points: readonly StockPoint[]; drawKey: string }

const W = 100, H = 100, TOP = 8, BOTTOM = 10;

/** The curve's slope at every point, chosen so it never overshoots one. */
function tangents(points: readonly StockPoint[]): number[] {
  const n = points.length;
  const slope = Array.from({ length: n - 1 }, (_, i) => (points[i + 1].y - points[i].y) / (points[i + 1].x - points[i].x || 1e-6));
  return points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    const a = slope[i - 1], b = slope[i];
    if (a * b <= 0) return 0;
    const h0 = points[i].x - points[i - 1].x, h1 = points[i + 1].x - points[i].x;
    const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
    return (w0 + w1) / (w0 / a + w1 / b);
  });
}

/** A smooth curve through every point that never overshoots one (monotone cubic). */
export function smoothPath(points: readonly StockPoint[]): string {
  const n = points.length;
  if (!n) return "";
  const f = (v: number) => v.toFixed(2);
  if (n === 1) return `M${f(points[0].x)} ${f(points[0].y)}`;
  const tangent = tangents(points);
  let d = `M${f(points[0].x)} ${f(points[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const a = points[i], b = points[i + 1], h = (b.x - a.x) / 3;
    d += `C${f(a.x + h)} ${f(a.y + tangent[i] * h)} ${f(b.x - h)} ${f(b.y - tangent[i + 1] * h)} ${f(b.x)} ${f(b.y)}`;
  }
  return d;
}

/** The height of that curve at one x, for a fill drawn in cells (dither/StepFill.tsx). */
export function lineHeightAt(points: readonly StockPoint[], x: number): number {
  const n = points.length;
  if (n < 2) return points[0]?.y ?? 0;
  let i = 0;
  while (i < n - 2 && x > points[i + 1].x) i++;
  const a = points[i], b = points[i + 1], h = b.x - a.x || 1e-6, t = Math.min(1, Math.max(0, (x - a.x) / h)), tangent = tangents(points);
  return (1 + 2 * t) * (1 - t) ** 2 * a.y + t * (1 - t) ** 2 * h * tangent[i] + t * t * (3 - 2 * t) * b.y + t * t * (t - 1) * h * tangent[i + 1];
}

/** Numbers in order, spread evenly; null leaves its slot empty. */
export function evenPoints(values: readonly (number | null)[]): StockPoint[] {
  const last = Math.max(1, values.length - 1);
  return values.flatMap((y, i) => y == null ? [] : [{ x: i / last, y }]);
}

export function StockLine({ points, color = "var(--mike-accent)", label, picked = null, onPick, drawKey = "", Fill }: {
  points: readonly StockPoint[];
  color?: string;
  /** Read aloud when the line stands on its own; leave out inside a square, whose button already says it. */
  label?: string;
  /** Index into `points` being read, and what to do when a finger moves along the line. */
  picked?: number | null;
  onPick?: (index: number) => void;
  /** Changing it draws the line again. */
  drawKey?: string;
  /** Drawn under the line in place of the soft gradient. */
  Fill?: ComponentType<StockFillProps>;
}) {
  const id = useId();
  if (points.length < 2) return <span className="sl" data-empty="true" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}/>;
  const ys = points.map(p => p.y), low = Math.min(...ys), high = Math.max(...ys);
  const at = (p: StockPoint): StockPoint => ({ x: p.x * W, y: high === low ? H / 2 : TOP + (1 - (p.y - low) / (high - low)) * (H - TOP - BOTTOM) });
  const drawn = points.map(at), line = smoothPath(drawn), first = drawn[0], last = drawn[drawn.length - 1];
  const shown = picked != null && drawn[picked] ? drawn[picked] : last;
  const pick = (e: PointerEvent<HTMLSpanElement>) => {
    if (!onPick || (e.type === "pointermove" && !e.buttons)) return;
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const x = (e.clientX - box.left) / box.width;
    let near = 0;
    points.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(points[near].x - x)) near = i; });
    if (near !== picked) { haptic("selection"); onPick(near); }
  };
  // Held, so a finger that leaves the line keeps reading it.
  const start = (e: PointerEvent<HTMLSpanElement>) => {
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* optional */ }
    pick(e);
  };
  return <span className="sl" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}
    data-live={onPick ? "true" : undefined} {...chartScrubProps(!!onPick, onPick ? { onPointerDown: start } : {})} onPointerMove={onPick ? pick : undefined} style={{ color }}>
    {Fill ? <Fill points={drawn} drawKey={drawKey}/> : null}
    <svg key={drawKey} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="currentColor" stopOpacity=".26"/><stop offset="1" stopColor="currentColor" stopOpacity="0"/></linearGradient></defs>
      {Fill ? null : <path className="sl-fill" fill={`url(#${id})`} d={`${line}L${last.x.toFixed(2)} ${H}L${first.x.toFixed(2)} ${H}Z`}/>}
      <path className="sl-line" d={line}/>
    </svg>
    <i className="sl-rule" data-on={picked != null || undefined} style={{ transform: `translateX(${shown.x}%)` }}/>
    <i className="sl-at" style={{ transform: `translate(${shown.x}%, ${shown.y}%)` }}><b/></i>
  </span>;
}
