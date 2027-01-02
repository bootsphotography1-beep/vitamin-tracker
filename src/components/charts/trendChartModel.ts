/** Pure model for the shared TrendChart (web-version plan §8.2).
 *
 *  Everything here is plain data in, plain data out: no React, no DOM.
 *  Dates are local-day ISO keys (YYYY-MM-DD) as in src/lib/dates.ts; day
 *  arithmetic goes through UTC day numbers so DST never shifts a tick.
 *
 *  Honesty rules the model enforces:
 *  - A missing or non-finite value is `null`, never 0, and breaks the line.
 *  - The trend is computed on days with a value and leaves gaps on other days.
 *  - Ranges longer than the logged history are reported as unavailable. */

import { formatShort, isValidKey } from "../../lib/dates";
import { formatDate, formatNumber as formatLocaleNumber, intlLocale, isEnglish, msg, t } from "../../i18n";
import { fitCurves, fitPathData, type FitPoint } from "./fitCurve";

export interface TrendPoint {
  readonly date: string;
  readonly value: number | null;
}

export type TrendRangeId = "1W" | "1M" | "3M" | "6M" | "1Y" | "All";
/** "ema": a 7-day exponential moving average over faint raw values (kcal, weight).
 *  "none": the values themselves are the line (nutrients with no useful smoothing). */
export type TrendSmoothing = "ema" | "none";
export type TrendDirection = "up" | "down" | "steady";

export interface TrendRangeDef {
  readonly id: TrendRangeId;
  /** Days the range covers; null means everything logged. */
  readonly days: number | null;
  /** Spoken name for assistive tech. */
  readonly name: string;
}

export const TREND_RANGES: readonly TrendRangeDef[] = [
  { id: "1W", days: 7, name: msg("1 week") },
  { id: "1M", days: 30, name: msg("1 month") },
  { id: "3M", days: 90, name: msg("3 months") },
  { id: "6M", days: 180, name: msg("6 months") },
  { id: "1Y", days: 365, name: msg("1 year") },
  { id: "All", days: null, name: msg("All time") },
];

/** 7-day EMA: alpha = 2 / (N + 1). */
export const EMA_DAYS = 7;
export const EMA_ALPHA = 2 / (EMA_DAYS + 1);
/** Point markers appear only when the trend has this many points or fewer. */
export const MARKER_LIMIT = 45;
export const INSIGHT_PERIODS = [3, 7, 14, 30] as const;
/** The best-fit curve never bridges more than this many days without a value. */
export const FIT_MAX_GAP_DAYS = 7;
/** Fewer logged days than this in view gets an honest "early read" note. */
export const SHORT_HISTORY_DAYS = 7;
/** Hard cap on days kept, newest first, so a bad date can't build a huge array. */
const MAX_DAYS = 366 * 30;

// ---------- day arithmetic ----------

const DAY_MS = 86_400_000;

export function dayNumber(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function keyFromDay(day: number): string {
  const d = new Date(day * DAY_MS);
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}-${m}-${dd}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parts(key: string): { y: number; m: number; d: number } {
  const [y, m, d] = key.split("-").map(Number);
  return { y, m: m - 1, d };
}

/** "Aug 15", or "Aug 2025" once the view spans more than ~200 days. */
export function formatTickDate(key: string, spanDays: number): string {
  const { y, m, d } = parts(key);
  const at = new Date(y, m, d);
  return spanDays > 200
    ? formatDate(at, { month: "short", year: "numeric" })
    : formatDate(at, { month: "short", day: "numeric" });
}

/** "Aug 11 – Sep 9, 2025", "Dec 28, 2025 – Jan 3, 2026", or "Sep 9, 2025". */
export function formatRangeCaption(startKey: string, endKey: string): string {
  const a = parts(startKey);
  const b = parts(endKey);
  if (!isEnglish()) {
    const format = new Intl.DateTimeFormat(intlLocale(), { year: "numeric", month: "short", day: "numeric" });
    const start = new Date(a.y, a.m, a.d);
    const end = new Date(b.y, b.m, b.d);
    return startKey === endKey || typeof format.formatRange !== "function" ? format.format(end) : format.formatRange(start, end);
  }
  if (startKey === endKey) return `${MONTHS[b.m]} ${b.d}, ${b.y}`;
  if (a.y === b.y) return `${MONTHS[a.m]} ${a.d} – ${MONTHS[b.m]} ${b.d}, ${b.y}`;
  return `${MONTHS[a.m]} ${a.d}, ${a.y} – ${MONTHS[b.m]} ${b.d}, ${b.y}`;
}

/** "Wed, Sep 9, 2025" for tooltips and the hidden table. */
export function formatFullDate(key: string): string {
  return `${formatShort(key)}, ${parts(key).y}`;
}

// ---------- number formatting ----------

/** Plain tabular-friendly number: thousands separators, fixed decimals, true minus. */
export function formatNumber(value: number, decimals: number): string {
  const rounded = Number(value.toFixed(decimals));
  const options = { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  const text = isEnglish() ? safe.toLocaleString("en-US", options) : formatLocaleNumber(safe, options);
  return text.replace("-", "−");
}

/** "+78", "−3.5", or "0" when the change rounds to nothing (never "−0"). */
export function formatSigned(value: number, decimals: number): string {
  const rounded = Number(value.toFixed(decimals));
  if (rounded === 0) return formatNumber(0, decimals);
  return `${rounded > 0 ? "+" : ""}${formatNumber(rounded, decimals)}`;
}

/** Decimals that suit the size of the data when the caller does not say. */
export function autoDecimals(span: number): number {
  if (!Number.isFinite(span) || span >= 20) return 0;
  if (span >= 0.2) return 1;
  return 2;
}

function stepDecimals(step: number): number {
  if (step >= 1) return 0;
  let d = 1;
  while (d < 6 && Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) > 1e-9) d += 1;
  return d;
}

// ---------- daily series ----------

export interface DailyPoint {
  readonly date: string;
  readonly day: number;
  /** The value the user logged for this day, or null when there is none. */
  readonly raw: number | null;
  /** Smoothed value; only ever set on days that have a raw value. */
  readonly trend: number | null;
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Normalises caller points into a dense, sorted daily series.
 *  Invalid dates are dropped; for duplicate dates a known value beats a null;
 *  days with no point at all are present with raw = null. */
export function buildDaily(points: readonly TrendPoint[], smoothing: TrendSmoothing = "ema"): DailyPoint[] {
  const byDay = new Map<number, number | null>();
  for (const p of points) {
    if (!p || typeof p.date !== "string" || !isValidKey(p.date)) continue;
    const day = dayNumber(p.date);
    const value = finiteOrNull(p.value);
    const prior = byDay.get(day);
    if (prior === undefined || value !== null || prior === null) byDay.set(day, value ?? prior ?? null);
  }
  if (byDay.size === 0) return [];
  let first = Infinity;
  let last = -Infinity;
  for (const day of byDay.keys()) {
    if (day < first) first = day;
    if (day > last) last = day;
  }
  if (last - first + 1 > MAX_DAYS) first = last - MAX_DAYS + 1;
  const out: DailyPoint[] = [];
  let ema: number | null = null;
  let lastKnownDay = 0;
  for (let day = first; day <= last; day += 1) {
    const raw = byDay.get(day) ?? null;
    let trend: number | null = null;
    if (raw !== null) {
      if (smoothing === "none") {
        trend = raw;
      } else {
        if (ema === null) {
          ema = raw;
        } else {
          // Time-aware EMA: a gap of g days weighs the new value like g daily steps.
          const alpha = 1 - (1 - EMA_ALPHA) ** (day - lastKnownDay);
          ema = ema + alpha * (raw - ema);
        }
        trend = ema;
      }
      lastKnownDay = day;
    }
    out.push({ date: keyFromDay(day), day, raw, trend });
  }
  return out;
}

export interface HistoryInfo {
  /** Days that actually have a value. */
  readonly loggedDays: number;
  /** Calendar days from the first value to the last point (the window's anchor). */
  readonly spanDays: number;
}

export function historyInfo(daily: readonly DailyPoint[]): HistoryInfo {
  const firstKnown = daily.findIndex((d) => d.raw !== null);
  if (firstKnown < 0) return { loggedDays: 0, spanDays: 0 };
  let loggedDays = 0;
  for (const d of daily) if (d.raw !== null) loggedDays += 1;
  return { loggedDays, spanDays: daily.length - firstKnown };
}

export interface RangeAvailability {
  readonly id: TrendRangeId;
  readonly name: string;
  readonly enabled: boolean;
  /** Why it is unavailable, in plain words ("Only 12 days logged"). */
  readonly reason: string | null;
}

export function logOnlyReason(loggedDays: number): string {
  return t("Only {count, plural, one {# day} other {# days}} logged", { count: loggedDays });
}

export function rangeAvailability(daily: readonly DailyPoint[]): RangeAvailability[] {
  const { loggedDays, spanDays } = historyInfo(daily);
  return TREND_RANGES.map((r) => {
    const enabled = loggedDays > 0 && (r.days === null || r.days <= spanDays);
    return { id: r.id, name: r.name, enabled, reason: enabled ? null : logOnlyReason(loggedDays) };
  });
}

/** The range actually shown: the requested one if the history allows it, else All. */
export function resolveRange(daily: readonly DailyPoint[], requested: TrendRangeId): TrendRangeId {
  const hit = rangeAvailability(daily).find((r) => r.id === requested);
  return hit?.enabled ? requested : "All";
}

/** Dense days inside the range, anchored on the newest point. "All" starts at
 *  the first logged value so empty lead-in days never stretch the axis. */
export function windowDaily(daily: readonly DailyPoint[], range: TrendRangeId): DailyPoint[] {
  const def = TREND_RANGES.find((r) => r.id === range);
  const firstKnown = daily.findIndex((d) => d.raw !== null);
  if (firstKnown < 0) return [];
  const known = daily.slice(firstKnown);
  if (!def || def.days === null || def.days >= known.length) return known;
  return known.slice(known.length - def.days);
}

// ---------- stats ----------

export interface TrendSummary {
  readonly average: number | null;
  readonly difference: number | null;
  readonly loggedDays: number;
  readonly startDate: string | null;
  readonly endDate: string | null;
}

export function summarize(window: readonly DailyPoint[]): TrendSummary {
  if (window.length === 0) return { average: null, difference: null, loggedDays: 0, startDate: null, endDate: null };
  let sum = 0;
  let count = 0;
  let firstTrend: number | null = null;
  let lastTrend: number | null = null;
  let trendCount = 0;
  for (const d of window) {
    if (d.raw !== null) {
      sum += d.raw;
      count += 1;
    }
    if (d.trend !== null) {
      if (firstTrend === null) firstTrend = d.trend;
      lastTrend = d.trend;
      trendCount += 1;
    }
  }
  return {
    average: count ? sum / count : null,
    difference: trendCount >= 2 && firstTrend !== null && lastTrend !== null ? lastTrend - firstTrend : null,
    loggedDays: count,
    startDate: window[0].date,
    endDate: window[window.length - 1].date,
  };
}

export type HistoryStatus = "empty" | "single" | "short" | "ok";

export function historyStatus(loggedDays: number): HistoryStatus {
  if (loggedDays === 0) return "empty";
  if (loggedDays === 1) return "single";
  if (loggedDays < SHORT_HISTORY_DAYS) return "short";
  return "ok";
}

// ---------- insights ----------

export interface InsightRow {
  readonly days: number;
  readonly change: number | null;
  readonly direction: TrendDirection | null;
  /** Series values across the period (null where unknown) for the sparkline. */
  readonly spark: readonly (number | null)[];
}

export interface InsightsModel {
  /** Newest day with a trend value; every row ends here. */
  readonly anchorDate: string | null;
  readonly rows: readonly InsightRow[];
}

export function directionOf(change: number, decimals: number, steadyBelow?: number): TrendDirection {
  const limit = steadyBelow ?? 0.5 * 10 ** -decimals;
  if (Math.abs(change) < limit) return "steady";
  return change > 0 ? "up" : "down";
}

export function buildInsights(
  daily: readonly DailyPoint[],
  decimals: number,
  steadyBelow?: number,
): InsightsModel {
  let anchor = -1;
  for (let i = daily.length - 1; i >= 0; i -= 1) {
    if (daily[i].trend !== null) {
      anchor = i;
      break;
    }
  }
  if (anchor < 0) {
    return { anchorDate: null, rows: INSIGHT_PERIODS.map((days) => ({ days, change: null, direction: null, spark: [] })) };
  }
  const end = daily[anchor].trend as number;
  const rows = INSIGHT_PERIODS.map((days): InsightRow => {
    const spark: (number | null)[] = [];
    for (let i = anchor - days; i <= anchor; i += 1) spark.push(daily[i]?.trend ?? null);
    const start = spark[0];
    if (start === null) return { days, change: null, direction: null, spark };
    const change = end - start;
    return { days, change, direction: directionOf(change, decimals, steadyBelow), spark };
  });
  return { anchorDate: daily[anchor].date, rows };
}

// ---------- curves ----------

export interface XY {
  readonly x: number;
  readonly y: number;
}

function num(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** Fritsch–Carlson monotone cubic through the points, as an SVG path. It never
 *  overshoots the data, so a smoothed line cannot dip below the lowest value. */
export function monotonePath(pts: readonly XY[]): string {
  const n = pts.length;
  if (n === 0) return "";
  if (n === 1) return `M${num(pts[0].x)} ${num(pts[0].y)}`;
  if (n === 2) return `M${num(pts[0].x)} ${num(pts[0].y)}L${num(pts[1].x)} ${num(pts[1].y)}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(pts[i + 1].x - pts[i].x);
    slope.push(dx[i] === 0 ? 0 : (pts[i + 1].y - pts[i].y) / dx[i]);
  }
  const tan: number[] = new Array(n).fill(0);
  tan[0] = slope[0];
  tan[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i += 1) {
    tan[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  }
  for (let i = 0; i < n - 1; i += 1) {
    if (slope[i] === 0) {
      tan[i] = 0;
      tan[i + 1] = 0;
      continue;
    }
    const a = tan[i] / slope[i];
    const b = tan[i + 1] / slope[i];
    const h = Math.hypot(a, b);
    if (h > 3) {
      const t = 3 / h;
      tan[i] = t * a * slope[i];
      tan[i + 1] = t * b * slope[i];
    }
  }
  let d = `M${num(pts[0].x)} ${num(pts[0].y)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3;
    d += `C${num(pts[i].x + h)} ${num(pts[i].y + tan[i] * h)} ${num(pts[i + 1].x - h)} ${num(pts[i + 1].y - tan[i + 1] * h)} ${num(pts[i + 1].x)} ${num(pts[i + 1].y)}`;
  }
  return d;
}

/** Index runs of consecutive known values. */
export function knownRuns(window: readonly DailyPoint[], key: "raw" | "trend"): number[][] {
  const runs: number[][] = [];
  let cur: number[] = [];
  let lastIdx = -1;
  for (let i = 0; i < window.length; i += 1) {
    if (window[i][key] === null) continue;
    if (cur.length && i - lastIdx > 1) {
      runs.push(cur);
      cur = [];
    }
    cur.push(i);
    lastIdx = i;
  }
  if (cur.length) runs.push(cur);
  return runs;
}

// ---------- scale ----------

export interface NiceScale {
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly ticks: readonly number[];
}

/** Round axis for [lo, hi] with 4–5 gridlines (3 when the data is nearly flat). */
export function niceScale(lo: number, hi: number): NiceScale {
  let min = lo;
  let max = hi;
  if (max - min < 1e-9) {
    const pad = Math.abs(min) * 0.05 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  let step = base * 10;
  for (const m of [1, 2, 2.5, 5, 10]) {
    const candidate = m * base;
    const count = Math.ceil(max / candidate - 1e-9) - Math.floor(min / candidate + 1e-9) + 1;
    if (count <= 5) {
      step = candidate;
      break;
    }
  }
  const first = Math.floor(min / step + 1e-9);
  const last = Math.ceil(max / step - 1e-9);
  const ticks: number[] = [];
  for (let k = first; k <= last; k += 1) ticks.push(Number((k * step).toFixed(8)));
  return { min: ticks[0], max: ticks[ticks.length - 1], step, ticks };
}

export function scaleDecimals(step: number): number {
  return stepDecimals(step);
}

// ---------- layout ----------

export interface TrendLayoutInput {
  readonly window: readonly DailyPoint[];
  readonly width: number;
  readonly height: number;
  readonly smoothing: TrendSmoothing;
  readonly target?: number;
  readonly band?: { readonly min: number; readonly max: number };
  readonly decimals?: number;
  /** Accepted for the existing call sites only. The date axis is built by
   *  `evenDateTicks` in TrendChart.tsx, so this field no longer changes the layout. */
  readonly maxXTicks?: number;
  /** Draw the best-fit (LOESS) curve through the logged values. Default true. */
  readonly fit?: boolean;
}

export interface TrendTickLabel {
  readonly value: number;
  readonly y: number;
  readonly label: string;
}

export interface TrendLayout {
  readonly width: number;
  readonly height: number;
  readonly plot: { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
  readonly decimals: number;
  readonly yTicks: readonly TrendTickLabel[];
  readonly rawPaths: readonly string[];
  /** Single logged days with an unlogged day on both sides (drawn as dots). */
  readonly rawDots: readonly XY[];
  readonly trendPaths: readonly string[];
  /** What the dithered fill stands on: the line, or the best-fit curve when days are too far apart for a line. */
  readonly fillRuns: readonly (readonly XY[])[];
  /** Best-fit curve through the logged values, one path per unbroken stretch. */
  readonly fitPaths: readonly string[];
  readonly markers: readonly (XY & { index: number })[];
  readonly showMarkers: boolean;
  readonly targetY: number | null;
  readonly bandRect: { readonly y: number; readonly height: number } | null;
  readonly xOf: (index: number) => number;
  readonly yOf: (value: number) => number;
  readonly indexAtX: (x: number) => number;
}

const TOP = 12;
const BOTTOM_AXIS = 28;
const X_INSET = 8;

export function layoutTrend(input: TrendLayoutInput): TrendLayout | null {
  const { window, width, height, smoothing } = input;
  const values: number[] = [];
  for (const d of window) {
    if (d.raw !== null) values.push(d.raw);
    if (d.trend !== null) values.push(d.trend);
  }
  if (input.target !== undefined && Number.isFinite(input.target)) values.push(input.target);
  if (input.band && Number.isFinite(input.band.min) && Number.isFinite(input.band.max)) values.push(input.band.min, input.band.max);
  if (window.length === 0 || values.length === 0) return null;

  const scale = niceScale(Math.min(...values), Math.max(...values));
  const decimals = Math.max(input.decimals ?? autoDecimals(scale.max - scale.min), scaleDecimals(scale.step));
  const labels = scale.ticks.map((t) => formatNumber(t, decimals));
  const longest = labels.reduce((m, l) => Math.max(m, l.length), 3);
  const gutter = Math.round(longest * 6.8 + 10);

  const plot = { left: 0, right: width - gutter, top: TOP, bottom: height - BOTTOM_AXIS };
  const n = window.length;
  const x0 = plot.left + X_INSET;
  const x1 = plot.right - X_INSET;
  const xOf = (i: number) => (n === 1 ? (x0 + x1) / 2 : x0 + (i / (n - 1)) * (x1 - x0));
  const yOf = (v: number) => {
    const t = (v - scale.min) / (scale.max - scale.min);
    return plot.bottom - t * (plot.bottom - plot.top);
  };
  const indexAtX = (x: number) => {
    if (n === 1) return 0;
    const i = Math.round(((x - x0) / (x1 - x0)) * (n - 1));
    return Math.max(0, Math.min(n - 1, i));
  };

  const yTicks = scale.ticks.map((value, k) => ({ value, y: yOf(value), label: labels[k] }));

  const trendRuns = knownRuns(window, "trend");
  const trendLines = trendRuns.filter((run) => run.length >= 2).map((run) => run.map((i) => ({ x: xOf(i), y: yOf(window[i].trend as number) })));
  const trendPaths = trendLines.map(monotonePath);
  const knownTrend = window.reduce((c, d) => c + (d.trend !== null ? 1 : 0), 0);
  const showMarkers = knownTrend <= MARKER_LIMIT;
  const markers = window.flatMap((d, i) => (d.trend !== null ? [{ index: i, x: xOf(i), y: yOf(d.trend) }] : []));

  const rawPaths: string[] = [];
  const rawDots: XY[] = [];
  if (smoothing === "ema") {
    for (const run of knownRuns(window, "raw")) {
      if (run.length >= 2) rawPaths.push(run.map((i, k) => `${k ? "L" : "M"}${num(xOf(i))} ${num(yOf(window[i].raw as number))}`).join(""));
      else rawDots.push({ x: xOf(run[0]), y: yOf(window[run[0]].raw as number) });
    }
  }

  const fitLines: XY[][] = [];
  if (input.fit ?? true) {
    const logged: FitPoint[] = [];
    window.forEach((d, i) => {
      if (d.raw !== null) logged.push({ x: i, y: d.raw });
    });
    for (const curve of fitCurves(logged, { maxGap: FIT_MAX_GAP_DAYS })) {
      fitLines.push(curve.map((p) => ({ x: xOf(p.x), y: yOf(p.y) })));
    }
  }
  const fitPaths = fitLines.map(fitPathData);
  const reach = (lines: readonly (readonly XY[])[]) => lines.reduce((sum, line) => sum + line[line.length - 1].x - line[0].x, 0);
  const fillRuns = reach(fitLines) > reach(trendLines) * 1.5 ? fitLines : trendLines;

  const hasTarget = input.target !== undefined && Number.isFinite(input.target);
  const hasBand = !!input.band && Number.isFinite(input.band.min) && Number.isFinite(input.band.max) && input.band.max >= input.band.min;
  const bandTop = hasBand ? yOf(input.band!.max) : 0;
  const bandBottom = hasBand ? yOf(input.band!.min) : 0;

  return {
    width,
    height,
    plot,
    decimals,
    yTicks,
    rawPaths,
    rawDots,
    trendPaths,
    fillRuns,
    fitPaths,
    markers,
    showMarkers,
    targetY: hasTarget ? yOf(input.target as number) : null,
    bandRect: hasBand ? { y: bandTop, height: Math.max(1, bandBottom - bandTop) } : null,
    xOf,
    yOf,
    indexAtX,
  };
}

/** Keyboard stepping: arrows ±1 day, Shift+arrows ±7, PageUp/PageDown ±30,
 *  Home / End jump to the ends. Returns the new index, or null when the key is
 *  not a chart key. */
export function stepIndex(current: number, count: number, key: string, shift: boolean): number | null {
  if (count <= 0) return null;
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  switch (key) {
    case "ArrowLeft":
      return clamp(current - (shift ? 7 : 1));
    case "ArrowRight":
      return clamp(current + (shift ? 7 : 1));
    case "PageUp":
      return clamp(current - 30);
    case "PageDown":
      return clamp(current + 30);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
