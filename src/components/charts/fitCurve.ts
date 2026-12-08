/** Best-fit curves for every chart that plots points (owner request 2026-12-08:
 *  "add curve lines that fit the graph of plotted points on every graph").
 *
 *  The fit is LOESS: at each place along the x axis a straight line is fitted
 *  by weighted least squares to the nearby points, with tricube weights, so
 *  close points count most and far points not at all. Stringing those local
 *  fits together gives a smooth curve that follows the shape of the data
 *  without passing through every point.
 *
 *  Honesty rules, the same as the rest of the chart code:
 *  - The curve never runs past the first or last point of its run (no
 *    extrapolation), and it never crosses a gap wider than `maxGap`.
 *  - A run needs at least `minPoints` points before it gets a curve; fewer
 *    points stay as points.
 *  - The curve is clamped to the run's own lowest and highest values, so it
 *    can never suggest a value the data did not reach.
 *
 *  Pure: numbers in, numbers out. No React, no DOM. */

export interface FitPoint {
  readonly x: number;
  readonly y: number;
}

export interface FitOptions {
  /** Share of the run's points each local fit uses (0–1]. Default: picked
   *  from the run's size (see `defaultSpan`). Ignored when `bandwidth` is set. */
  readonly span?: number;
  /** Fixed half-width of each local fit in x units (e.g. 60 minutes for
   *  glucose readings). Overrides `span`. */
  readonly bandwidth?: number;
  /** Runs split where two neighbouring points are further apart than this. */
  readonly maxGap?: number;
  /** Fewest points a run needs before it is fitted. Default 3. */
  readonly minPoints?: number;
  /** Evaluation points per run, spread evenly. Default 48. */
  readonly samples?: number;
}

const DEFAULT_MIN_POINTS = 3;
const DEFAULT_SAMPLES = 48;

/** Span used when the caller does not choose one: small runs use all their
 *  points (a gentle overall curve); longer runs look at about 8 neighbours or
 *  30 %, whichever is more, so the curve still follows real turns. */
export function defaultSpan(n: number): number {
  if (n <= 8) return 1;
  return Math.min(1, Math.max(0.3, 8 / n));
}

function tricube(u: number): number {
  if (u >= 1) return 0;
  const t = 1 - u * u * u;
  return t * t * t;
}

/** Local linear fit at x0 over the points with the given half-width. Returns
 *  null when no point carries weight there. */
function localLinear(points: readonly FitPoint[], x0: number, h: number): number | null {
  let sw = 0;
  let swx = 0;
  let swy = 0;
  let swxx = 0;
  let swxy = 0;
  for (const p of points) {
    const w = tricube(Math.abs(p.x - x0) / h);
    if (w <= 0) continue;
    const dx = p.x - x0;
    sw += w;
    swx += w * dx;
    swy += w * p.y;
    swxx += w * dx * dx;
    swxy += w * dx * p.y;
  }
  if (sw <= 0) return null;
  const denom = sw * swxx - swx * swx;
  // Centred on x0, the intercept is the fitted value. A degenerate spread
  // (all weight on one x) falls back to the weighted mean.
  if (Math.abs(denom) < 1e-12 * Math.max(1, sw * swxx)) return swy / sw;
  return (swxx * swy - swx * swxy) / denom;
}

/** Half-width that reaches the q-th nearest point to x0 (q from the span). */
function spanHalfWidth(points: readonly FitPoint[], x0: number, q: number): number {
  const d = points.map((p) => Math.abs(p.x - x0)).sort((a, b) => a - b);
  const reach = d[Math.min(d.length - 1, Math.max(0, q - 1))];
  // A little past the q-th point so it keeps a small weight; never zero.
  return reach > 0 ? reach * 1.0001 : 1;
}

/** Splits sorted points into runs at gaps wider than maxGap. */
export function splitRuns(points: readonly FitPoint[], maxGap = Infinity): FitPoint[][] {
  const sorted = points
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .slice()
    .sort((a, b) => a.x - b.x);
  const runs: FitPoint[][] = [];
  let cur: FitPoint[] = [];
  for (const p of sorted) {
    if (cur.length && p.x - cur[cur.length - 1].x > maxGap) {
      runs.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length) runs.push(cur);
  return runs;
}

/** The fitted curve of one run, sampled evenly from its first to last x.
 *  Empty when the run is too short or spans no distance. */
export function loessRun(run: readonly FitPoint[], options: FitOptions = {}): FitPoint[] {
  const minPoints = Math.max(2, options.minPoints ?? DEFAULT_MIN_POINTS);
  if (run.length < minPoints) return [];
  const lo = run[0].x;
  const hi = run[run.length - 1].x;
  if (!(hi > lo)) return [];
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const p of run) {
    if (p.y < yMin) yMin = p.y;
    if (p.y > yMax) yMax = p.y;
  }
  const samples = Math.max(2, Math.round(options.samples ?? DEFAULT_SAMPLES));
  const q = Math.max(minPoints, Math.ceil((options.span ?? defaultSpan(run.length)) * run.length));
  const out: FitPoint[] = [];
  for (let k = 0; k < samples; k += 1) {
    const x0 = lo + ((hi - lo) * k) / (samples - 1);
    const h = options.bandwidth !== undefined && options.bandwidth > 0 ? options.bandwidth : spanHalfWidth(run, x0, q);
    const y = localLinear(run, x0, h);
    if (y === null || !Number.isFinite(y)) {
      // Too far from any point under a fixed bandwidth: the curve breaks here.
      out.push({ x: x0, y: Number.NaN });
      continue;
    }
    out.push({ x: x0, y: Math.min(yMax, Math.max(yMin, y)) });
  }
  return out;
}

/** Best-fit curves for a set of points: one array of samples per unbroken
 *  stretch. Each stretch has at least two samples. */
export function fitCurves(points: readonly FitPoint[], options: FitOptions = {}): FitPoint[][] {
  const curves: FitPoint[][] = [];
  for (const run of splitRuns(points, options.maxGap)) {
    let cur: FitPoint[] = [];
    for (const p of loessRun(run, options)) {
      if (Number.isNaN(p.y)) {
        if (cur.length >= 2) curves.push(cur);
        cur = [];
      } else {
        cur.push(p);
      }
    }
    if (cur.length >= 2) curves.push(cur);
  }
  return curves;
}

function num(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** SVG path data for fitted samples already in screen space. The samples are
 *  dense, so straight joins read as one smooth curve. */
export function fitPathData(samples: readonly FitPoint[]): string {
  return samples.map((p, i) => `${i ? "L" : "M"}${num(p.x)} ${num(p.y)}`).join("");
}

/** Convenience for index-based series (one value per slot, null = no value):
 *  the fitted curves in data space, with x as the slot index. */
export function fitSeries(values: readonly (number | null)[], options: FitOptions = {}): FitPoint[][] {
  const points: FitPoint[] = [];
  values.forEach((v, i) => {
    if (v !== null && Number.isFinite(v)) points.push({ x: i, y: v });
  });
  return fitCurves(points, options);
}
