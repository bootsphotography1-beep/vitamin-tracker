/** TrendChart: the one hand-built SVG trend chart shared by web and phone
 *  (web-version plan §8.2). No chart library. All colour comes from the
 *  Stone & Tide tokens in src/styles/charts.css, so light/dark just work.
 *
 *  Contract:
 *    <TrendChart points={[{ date: "2026-11-02", value: 2310 }, …]}
 *                label="Energy" unit="kcal" target={2400} />
 *  `points` may be sparse and may hold `null` values; both are shown as gaps,
 *  never as zeros. Everything else is optional. */

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { lowerInSentence, msg, useT } from "../../i18n";
import { createHapticTicker } from "../../lib/haptics";
import { Icon } from "../ui/Icon";
import "../../styles/charts.css";
import {
  autoDecimals,
  buildDaily,
  buildInsights,
  formatFullDate,
  formatNumber,
  formatRangeCaption,
  formatSigned,
  formatTickDate,
  historyInfo,
  historyStatus,
  layoutTrend,
  monotonePath,
  rangeAvailability,
  resolveRange,
  stepIndex,
  summarize,
  windowDaily,
  type DailyPoint,
  type InsightRow,
  type TrendDirection,
  type TrendPoint,
  type TrendRangeId,
  type TrendSmoothing,
} from "./trendChartModel";
import { chartScrubProps } from "../motion/chartScrub";
import { StepUnder } from "../dither/StepUnder";

export type { TrendPoint, TrendRangeId, TrendSmoothing } from "./trendChartModel";

export interface TrendChartLabels {
  readonly average?: string;
  readonly difference?: string;
  /** The smoothed line (default "Trend"). */
  readonly trend?: string;
  /** The faint raw series (default "Daily"). */
  readonly daily?: string;
  readonly target?: string;
  readonly band?: string;
  /** The best-fit curve (default "Best fit"). */
  readonly fit?: string;
  readonly insights?: string;
}

export interface TrendChartProps {
  readonly points: readonly TrendPoint[];
  /** What is being charted, e.g. "Energy". Names the chart for assistive tech. */
  readonly label: string;
  /** Unit text shown after values, e.g. "kcal", "lbs". Unknown unit: pass "". */
  readonly unit: string;
  /** Dashed target line (nutrients). */
  readonly target?: number;
  /** Soft range band, only where a range is meaningful. */
  readonly band?: { readonly min: number; readonly max: number };
  /** Shorter plot, and no legend or Insights card unless asked for. For embedded cards. */
  readonly compact?: boolean;
  /** "ema" (default): 7-day EMA over faint raw values. "none": the values are the line. */
  readonly smoothing?: TrendSmoothing;
  /** Decimals for values; default is picked from the size of the data. */
  readonly decimals?: number;
  /** Controlled range. Omit for an uncontrolled control that starts on `defaultRange`. */
  readonly range?: TrendRangeId;
  readonly defaultRange?: TrendRangeId;
  readonly onRangeChange?: (range: TrendRangeId) => void;
  readonly showRange?: boolean;
  readonly showLegend?: boolean;
  readonly showInsights?: boolean;
  /** The best-fit (LOESS) curve through the logged values. Default true. */
  readonly showFit?: boolean;
  /** Changes smaller than this (in the data's unit) read as "Steady". */
  readonly steadyBelow?: number;
  readonly headingLevel?: 2 | 3 | 4;
  readonly labels?: TrendChartLabels;
  readonly className?: string;
  /** Mike's dither under the line and the sparklines. The phone's charts ask for it; the computer's do not. */
  readonly dither?: boolean;
}

const DEFAULT_LABELS = {
  average: msg("Average"),
  difference: msg("Difference"),
  trend: msg("Trend"),
  daily: msg("Daily"),
  target: msg("Target"),
  band: msg("Range"),
  fit: msg("Best fit"),
  insights: msg("Insights & data"),
} as const;

const PLOT_HEIGHT = 240;
const PLOT_HEIGHT_COMPACT = 150;
const FALLBACK_WIDTH = 640;

/** Day steps an x-axis may use, smallest first. One step serves the whole axis. */
const TICK_DAY_STEPS = [1, 2, 3, 4, 5, 6, 7, 10, 14, 15, 21, 28, 30, 45, 60, 90, 120, 182, 365, 730] as const;

export interface DateTick {
  /** Index into the days passed in. */
  readonly index: number;
  readonly label: string;
  readonly anchor: "start" | "middle" | "end";
}

/** Evenly spaced x-axis date labels: every tick is the same number of days after
 *  the one before it, so the axis never skips irregularly (Nov 29 → Dec 1).
 *  The grid counts back from the newest day, which always carries a label. The
 *  step is the smallest that keeps the labels at or under `maxTicks`.
 *  `days` must be one entry per calendar day, as windowDaily returns them. */
export function evenDateTicks(days: readonly { readonly date: string }[], maxTicks: number): DateTick[] {
  const n = days.length;
  if (n === 0) return [];
  const last = n - 1;
  if (last === 0 || maxTicks < 2) return [{ index: last, label: formatTickDate(days[last].date, n), anchor: "middle" }];
  const step = TICK_DAY_STEPS.find((s) => Math.floor(last / s) + 1 <= maxTicks) ?? Math.ceil(last / (maxTicks - 1));
  const indices: number[] = [];
  for (let i = last; i >= 0; i -= step) indices.unshift(i);
  return indices.map((index, k) => ({
    index,
    label: formatTickDate(days[index].date, n),
    anchor: k === 0 ? "start" : k === indices.length - 1 ? "end" : "middle",
  }));
}

type ActiveSource = "pointer" | "keyboard";
interface Active {
  readonly index: number;
  readonly source: ActiveSource;
}

export function TrendChart(props: TrendChartProps) {
  const t = useT();
  const { points, label, unit, target, band, compact = false, smoothing = "ema", showFit = true, dither = false } = props;
  const chartLabel = t(label);
  const labels = { ...DEFAULT_LABELS, ...props.labels };
  const uid = useId();
  const rootRef = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [rangeState, setRangeState] = useState<TrendRangeId>(props.defaultRange ?? "1M");
  const [active, setActive] = useState<Active | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pointerType = useRef<string>("mouse");
  /** The scrub's haptic: one rate-limited tick per point crossed, reset when
   *  the scrub ends so the next gesture's first point always ticks. */
  const scrub = useRef<{ ticker: ReturnType<typeof createHapticTicker>; index: number | null }>({
    ticker: createHapticTicker(),
    index: null,
  });
  const scrubTo = (index: number, source: Active["source"]) => {
    setActive({ index, source });
    const s = scrub.current;
    if (s.index !== index) {
      s.index = index;
      s.ticker.tick();
    }
  };
  const endScrub = () => {
    scrub.current.index = null;
    scrub.current.ticker.reset();
  };

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const daily = useMemo(() => buildDaily(points, smoothing), [points, smoothing]);
  const availability = useMemo(() => rangeAvailability(daily), [daily, t]);
  const range = resolveRange(daily, props.range ?? rangeState);
  const win = useMemo(() => windowDaily(daily, range), [daily, range]);
  const summary = useMemo(() => summarize(win), [win]);
  const history = useMemo(() => historyInfo(daily), [daily]);
  const status = historyStatus(history.loggedDays);
  const height = compact ? PLOT_HEIGHT_COMPACT : PLOT_HEIGHT;

  const layout = useMemo(
    () =>
      layoutTrend({
        window: win,
        width,
        height,
        smoothing,
        target,
        band,
        decimals: props.decimals,
        maxXTicks: compact ? 4 : undefined,
        fit: showFit,
      }),
    [win, width, height, smoothing, target, band, props.decimals, compact, showFit],
  );
  const decimals = layout?.decimals ?? props.decimals ?? autoDecimals(0);
  // Same budget layoutTrend uses for its own labels: 6 wide, 5 narrow, 4 compact, and never more than fit.
  const dateTicks = useMemo(() => {
    if (!layout) return [];
    const fits = Math.max(3, Math.floor((layout.plot.right - layout.plot.left) / 62));
    const wanted = compact ? 4 : layout.width >= 520 ? 6 : 5;
    return evenDateTicks(win, Math.min(wanted, fits));
  }, [layout, win, compact, t]);

  // A new range or new data means any inspected day may no longer exist.
  useEffect(() => setActive(null), [win]);

  const chooseRange = (next: TrendRangeId) => {
    setNotice(null);
    if (props.range === undefined) setRangeState(next);
    props.onRangeChange?.(next);
  };

  const lastLoggedIndex = useMemo(() => {
    for (let i = win.length - 1; i >= 0; i -= 1) if (win[i].trend !== null) return i;
    return Math.max(0, win.length - 1);
  }, [win]);

  const activeIndex = active && active.index < win.length ? active.index : null;
  const activeDay: DailyPoint | null = activeIndex !== null ? win[activeIndex] : null;

  const fmt = (v: number | null) => (v === null ? null : `${formatNumber(v, decimals)}${unit ? ` ${unit}` : ""}`);
  const readout = (d: DailyPoint) => {
    const rows: { name: string; text: string }[] = [];
    if (smoothing === "ema") {
      rows.push({ name: t(labels.daily), text: fmt(d.raw) ?? t("Not logged") });
      rows.push({ name: t(labels.trend), text: fmt(d.trend) ?? "—" });
    } else {
      rows.push({ name: t(labels.daily), text: fmt(d.raw) ?? t("Not logged") });
    }
    return rows;
  };

  // ---- pointer / touch / keyboard ----
  const indexFromPointer = (e: ReactPointerEvent<HTMLDivElement>): number => {
    if (!layout) return 0;
    const rect = e.currentTarget.getBoundingClientRect();
    const scale = rect.width > 0 ? layout.width / rect.width : 1;
    return layout.indexAtX((e.clientX - rect.left) * scale);
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointerType.current = e.pointerType || "mouse";
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture is a nicety; hover and drag still work without it */
    }
    // A new scrub: the first point it lands on always ticks.
    endScrub();
    scrubTo(indexFromPointer(e), "pointer");
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointerType.current = e.pointerType || "mouse";
    const pressing = e.pointerType !== "mouse" || e.buttons > 0;
    if (e.pointerType !== "mouse" && !pressing) return;
    scrubTo(indexFromPointer(e), "pointer");
  };
  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    // A finger lifting ends the scrub; a mouse keeps the crosshair until it leaves.
    if (e.pointerType !== "mouse") {
      setActive((a) => (a?.source === "pointer" ? null : a));
      endScrub();
    }
  };
  const onPointerLeave = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") {
      setActive((a) => (a?.source === "pointer" ? null : a));
      endScrub();
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      if (active) {
        setActive(null);
        endScrub();
        e.stopPropagation();
      }
      return;
    }
    const base = activeIndex ?? lastLoggedIndex;
    const next = stepIndex(base, win.length, e.key, e.shiftKey);
    if (next === null) return;
    e.preventDefault();
    scrubTo(next, "keyboard");
  };
  const onFocus = () => setActive((a) => a ?? { index: lastLoggedIndex, source: "keyboard" });
  const onBlur = () => {
    setActive(null);
    endScrub();
  };

  const average = summary.average;
  const difference = summary.difference;
  const showRange = (props.showRange ?? true) && status !== "empty";
  const showLegend = (props.showLegend ?? !compact) && status !== "empty";
  const showInsights = props.showInsights ?? !compact;
  const caption = summary.startDate && summary.endDate ? formatRangeCaption(summary.startDate, summary.endDate) : "";
  const hintId = `${uid}-hint`;
  const liveText =
    active?.source === "keyboard" && activeDay ? `${formatFullDate(activeDay.date)}. ${readout(activeDay).map((r) => t("{name} {text}", { name: r.name, text: r.text })).join(". ")}` : "";

  return (
    <section ref={rootRef} className={`mike-trend${compact ? " mike-trend--compact" : ""}${props.className ? ` ${props.className}` : ""}`} aria-label={t("{label} trend", { label: chartLabel })}>
      <div className="mike-trend__stats">
        <dl className="mike-trend__stat">
          <dt className="mike-trend__stat-label">{t(labels.average)}</dt>
          <dd className="mike-trend__stat-value">
            <StatValue text={average === null ? null : formatNumber(average, decimals)} unit={unit} />
          </dd>
          {caption ? <dd className="mike-trend__caption">{caption}</dd> : null}
        </dl>
        <dl className="mike-trend__stat mike-trend__stat--end">
          <dt className="mike-trend__stat-label">{t(labels.difference)}</dt>
          <dd className="mike-trend__stat-value">
            <StatValue text={difference === null ? null : formatSigned(difference, decimals)} unit={unit} />
          </dd>
        </dl>
      </div>

      {status === "empty" || !layout ? (
        <p className="mike-trend__note mike-trend__note--empty">{t("No entries yet. Log a few days and your {label} trend will show up here.", { label: lowerInSentence(chartLabel) })}</p>
      ) : (
        <>
          <div
            className="mike-trend__plot"
            style={{ height: layout.height }}
            role="group"
            tabIndex={0}
            aria-label={t("{label} chart", { label: chartLabel })}
            aria-roledescription={t("interactive chart")}
            aria-describedby={hintId}
            {...chartScrubProps(true, { onPointerDown })}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onPointerLeave={onPointerLeave}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onBlur={onBlur}
          >
            {dither ? <StepUnder runs={layout.fillRuns} bottom={layout.plot.bottom} drawKey={range} color="var(--mike-accent)" /> : null}
            <svg className="mike-trend__svg" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true" focusable="false">
              {layout.bandRect ? <rect className="mike-trend__band" x={layout.plot.left} width={layout.plot.right - layout.plot.left} y={layout.bandRect.y} height={layout.bandRect.height} /> : null}
              {layout.yTicks.map((tick) => (
                <g key={tick.value}>
                  <line className="mike-trend__grid" x1={layout.plot.left} x2={layout.plot.right} y1={tick.y} y2={tick.y} />
                  <text className="mike-trend__axis" x={layout.width - 2} y={tick.y} dy="0.32em" textAnchor="end">
                    {tick.label}
                  </text>
                </g>
              ))}
              {layout.targetY !== null ? (
                <line className="mike-trend__target" x1={layout.plot.left} x2={layout.plot.right} y1={layout.targetY} y2={layout.targetY} />
              ) : null}
              {dateTicks.map((tick) => (
                <g key={tick.index}>
                  <line className="mike-trend__tick" x1={layout.xOf(tick.index)} x2={layout.xOf(tick.index)} y1={layout.plot.bottom} y2={layout.plot.bottom + 4} />
                  <text className="mike-trend__axis" x={layout.xOf(tick.index)} y={layout.plot.bottom + 19} textAnchor={tick.anchor}>
                    {tick.label}
                  </text>
                </g>
              ))}
              {layout.rawPaths.map((d, i) => (
                <path key={`raw-${range}-${i}`} className="mike-trend__raw" d={d} />
              ))}
              {layout.rawDots.map((p, i) => (
                <circle key={`dot-${i}`} className="mike-trend__raw-dot" cx={p.x} cy={p.y} r={2} />
              ))}
              {layout.fitPaths.map((d, i) => (
                <path key={`fit-${range}-${i}`} className="mike-trend__fit" data-testid="trend-fit" d={d} />
              ))}
              {layout.trendPaths.map((d, i) => (
                <path key={`trend-${range}-${i}`} className="mike-trend__line" d={d} pathLength={1} />
              ))}
              {layout.showMarkers
                ? layout.markers.map((m) => <circle key={`${range}-${m.index}`} className="mike-trend__marker" cx={m.x} cy={m.y} r={2.5} />)
                : null}
              {layout.targetY !== null ? (
                <text className="mike-trend__target-label" x={layout.plot.right - 6} y={layout.targetY < layout.plot.top + 16 ? layout.targetY + 16 : layout.targetY - 6} textAnchor="end">
                  {t(labels.target)}
                </text>
              ) : null}
              {activeDay && activeIndex !== null ? (
                <g className="mike-trend__cross">
                  <line className="mike-trend__cross-line" x1={layout.xOf(activeIndex)} x2={layout.xOf(activeIndex)} y1={layout.plot.top} y2={layout.plot.bottom} />
                  {smoothing === "ema" && activeDay.raw !== null ? <circle className="mike-trend__cross-raw" cx={layout.xOf(activeIndex)} cy={layout.yOf(activeDay.raw)} r={3.5} /> : null}
                  {activeDay.trend !== null ? <circle className="mike-trend__cross-dot" cx={layout.xOf(activeIndex)} cy={layout.yOf(activeDay.trend)} r={4.5} /> : null}
                </g>
              ) : null}
            </svg>
            {activeDay && activeIndex !== null ? (
              <div
                className={`mike-trend__tip${layout.xOf(activeIndex) > layout.width * 0.55 ? " mike-trend__tip--left" : ""}`}
                style={{ left: layout.xOf(activeIndex) }}
                aria-hidden="true"
              >
                <div className="mike-trend__tip-date">{formatFullDate(activeDay.date)}</div>
                {readout(activeDay).map((r) => (
                  <div key={r.name} className="mike-trend__tip-row">
                    <span>{r.name}</span>
                    <span className="mike-trend__tip-val">{r.text}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <p id={hintId} className="mike-trend__sr">
            {t("Use the left and right arrow keys to step through days, Shift with the arrows to jump a week, Home and End for the first and last day.")}
          </p>
          <div className="mike-trend__sr" role="status" aria-live="polite" aria-atomic="true">
            {liveText}
          </div>
        </>
      )}

      {status === "single" ? <p className="mike-trend__note">{t("One day logged so far. A trend needs a few more days.")}</p> : null}
      {status === "short" ? (
        <p className="mike-trend__note">{t("Early read: only {count} days logged, so the line can still move a lot.", { count: history.loggedDays })}</p>
      ) : null}

      {showRange ? (
        <div className="mike-trend__range" role="group" aria-label={t("{label} chart range", { label: chartLabel })}>
          {availability.map((r) => (
            <button
              key={r.id}
              type="button"
              className="mike-trend__range-btn"
              aria-pressed={r.id === range}
              aria-disabled={r.enabled ? undefined : true}
              aria-describedby={r.enabled ? undefined : `${uid}-why-${r.id}`}
              title={r.enabled ? t(r.name) : undefined}
              data-tip={r.reason ?? undefined}
              onClick={() => {
                if (r.enabled) chooseRange(r.id);
                else setNotice(r.reason);
              }}
            >
              {r.id === "All" ? t("All") : r.id}
              {r.enabled ? null : (
                <span id={`${uid}-why-${r.id}`} className="mike-trend__sr">
                  {t("{name} unavailable. {reason}", { name: t(r.name), reason: r.reason })}
                </span>
              )}
            </button>
          ))}
        </div>
      ) : null}

      {notice ? (
        <p className="mike-trend__note" role="status">
          {notice}
        </p>
      ) : null}

      {showLegend ? (
        <ul className="mike-trend__legend" aria-label={t("Chart key")}>
          <li className="mike-trend__legend-item">
            <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true" focusable="false">
              <path className="mike-trend__line mike-trend__line--sample" d="M1 5H23" />
              <circle className="mike-trend__marker mike-trend__marker--sample" cx="12" cy="5" r="2.5" />
            </svg>
            {smoothing === "ema" ? t(labels.trend) : t(labels.daily)}
          </li>
          {smoothing === "ema" ? (
            <li className="mike-trend__legend-item">
              <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true" focusable="false">
                <path className="mike-trend__raw mike-trend__raw--sample" d="M1 5H23" />
              </svg>
              {t(labels.daily)}
            </li>
          ) : null}
          {layout && layout.fitPaths.length > 0 ? (
            <li className="mike-trend__legend-item">
              <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true" focusable="false">
                <path className="mike-trend__fit mike-trend__fit--sample" d="M1 5H23" />
              </svg>
              {t(labels.fit)}
            </li>
          ) : null}
          {layout?.targetY != null ? (
            <li className="mike-trend__legend-item">
              <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true" focusable="false">
                <path className="mike-trend__target" d="M1 5H23" />
              </svg>
              {t(labels.target)}
            </li>
          ) : null}
          {layout?.bandRect ? (
            <li className="mike-trend__legend-item">
              <svg width="24" height="10" viewBox="0 0 24 10" aria-hidden="true" focusable="false">
                <rect className="mike-trend__band mike-trend__band--sample" x="1" y="1" width="22" height="8" rx="2" />
              </svg>
              {t(labels.band)}
            </li>
          ) : null}
        </ul>
      ) : null}

      {showInsights && status !== "empty" ? (
        <TrendInsights
          points={points}
          label={label}
          unit={unit}
          smoothing={smoothing}
          decimals={props.decimals !== undefined ? props.decimals : decimals}
          steadyBelow={props.steadyBelow}
          headingLevel={props.headingLevel}
          heading={labels.insights}
          dither={dither}
        />
      ) : null}

      {status !== "empty" ? (
        <table className="mike-trend__sr">
          <caption>{t("{label}, {caption}", { label: chartLabel, caption })}</caption>
          <thead>
            <tr>
              <th scope="col">{t("Date")}</th>
              <th scope="col">{t(labels.daily)}</th>
              {smoothing === "ema" ? <th scope="col">{t(labels.trend)}</th> : null}
            </tr>
          </thead>
          <tbody>
            {win.map((d) => (
              <tr key={d.date}>
                <th scope="row">{formatFullDate(d.date)}</th>
                <td>{fmt(d.raw) ?? t("Not logged")}</td>
                {smoothing === "ema" ? <td>{fmt(d.trend) ?? t("Not available")}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function StatValue({ text, unit }: { readonly text: string | null; readonly unit: string }) {
  const t = useT();
  if (text === null) {
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="mike-trend__sr">{t("Not enough data")}</span>
      </>
    );
  }
  return (
    <>
      {text}
      {unit ? <span className="mike-trend__unit"> {unit}</span> : null}
    </>
  );
}

// ---------- Insights & data ----------

export interface TrendInsightsProps {
  readonly points: readonly TrendPoint[];
  readonly label: string;
  readonly unit: string;
  readonly smoothing?: TrendSmoothing;
  readonly decimals?: number;
  readonly steadyBelow?: number;
  readonly headingLevel?: 2 | 3 | 4;
  readonly heading?: string;
  readonly className?: string;
  readonly dither?: boolean;
}

const DIRECTION: Record<TrendDirection, { icon: "trendUp" | "trendDown" | "steady"; word: string }> = {
  up: { icon: "trendUp", word: msg("Up") },
  down: { icon: "trendDown", word: msg("Down") },
  steady: { icon: "steady", word: msg("Steady") },
};

/** The "Insights & data" card: change over 3, 7, 14 and 30 days, each with a
 *  small sparkline, a signed change and a direction word. Neutral ink only:
 *  up is not good and down is not bad. Every row ends on the newest day that
 *  has a trend value, so a missed day today does not blank the card. */
export function TrendInsights(props: TrendInsightsProps) {
  const t = useT();
  const { points, label, unit, smoothing = "ema" } = props;
  const daily = useMemo(() => buildDaily(points, smoothing), [points, smoothing]);
  const decimals = useMemo(() => {
    if (props.decimals !== undefined) return props.decimals;
    const vals = daily.flatMap((d) => (d.trend === null ? [] : [d.trend]));
    return autoDecimals(vals.length ? Math.max(...vals) - Math.min(...vals) : 0);
  }, [daily, props.decimals]);
  const model = useMemo(() => buildInsights(daily, decimals, props.steadyBelow), [daily, decimals, props.steadyBelow]);
  const Heading = `h${props.headingLevel ?? 3}` as "h2" | "h3" | "h4";
  const through = model.anchorDate ? formatRangeCaption(model.anchorDate, model.anchorDate) : null;
  const heading = props.heading ?? DEFAULT_LABELS.insights;

  return (
    <div className={`mike-trend-insights${props.className ? ` ${props.className}` : ""}`}>
      <Heading className="mike-trend-insights__title">{t(heading)}</Heading>
      <div className="mike-trend-insights__card">
        <div className="mike-trend-insights__head">
          <span className="mike-trend-insights__subtitle">{t("{label} changes", { label: t(label) })}</span>
          {through ? <span className="mike-trend-insights__through">{t("Through {date}", { date: through })}</span> : null}
        </div>
        <ul className="mike-trend-insights__rows">
          {model.rows.map((row) => (
            <InsightLine key={row.days} row={row} unit={unit} decimals={decimals} dither={props.dither} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function InsightLine({ row, unit, decimals, dither }: { readonly row: InsightRow; readonly unit: string; readonly decimals: number; readonly dither?: boolean }) {
  const t = useT();
  const dir = row.direction ? DIRECTION[row.direction] : null;
  return (
    <li className="mike-trend-insights__row">
      <span className="mike-trend-insights__period">{t("{count}-day", { count: row.days })}</span>
      <Sparkline values={row.change === null ? [] : row.spark} dither={dither} />
      <span className="mike-trend-insights__change">
        {row.change === null ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="mike-trend__sr">{t("No change available")}</span>
          </>
        ) : (
          <>
            {formatSigned(row.change, decimals)}
            {unit ? <span className="mike-trend__unit"> {unit}</span> : null}
          </>
        )}
      </span>
      <span className="mike-trend-insights__dir">
        {dir ? (
          <>
            <span className="mike-trend-insights__glyph" aria-hidden="true">
              <Icon name={dir.icon} size={16} />
            </span>
            {t(dir.word)}
          </>
        ) : (
          t("Not enough data")
        )}
      </span>
    </li>
  );
}

const SPARK_W = 64;
const SPARK_H = 16;

/** 64×16 line of the period's trend values. Unknown values break the line. */
function Sparkline({ values, dither }: { readonly values: readonly (number | null)[]; readonly dither?: boolean }) {
  const known = values.filter((v): v is number => v !== null);
  if (known.length === 0) return <svg className="mike-trend-spark" width={SPARK_W} height={SPARK_H} viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} aria-hidden="true" focusable="false" />;
  const lo = Math.min(...known);
  const hi = Math.max(...known);
  const pad = 2.5;
  const x = (i: number) => pad + (values.length === 1 ? (SPARK_W - 2 * pad) / 2 : (i / (values.length - 1)) * (SPARK_W - 2 * pad));
  const y = (v: number) => (hi - lo < 1e-9 ? SPARK_H / 2 : SPARK_H - pad - ((v - lo) / (hi - lo)) * (SPARK_H - 2 * pad));
  const runs: { x: number; y: number }[][] = [];
  let cur: { x: number; y: number }[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (cur.length) runs.push(cur);
      cur = [];
    } else {
      cur.push({ x: x(i), y: y(v) });
    }
  });
  if (cur.length) runs.push(cur);
  const lines = (
    <svg className="mike-trend-spark" width={SPARK_W} height={SPARK_H} viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} aria-hidden="true" focusable="false">
      {runs.map((run, i) =>
        run.length >= 2 ? (
          <path key={i} className="mike-trend-spark__line" d={monotonePath(run)} />
        ) : (
          <circle key={i} className="mike-trend-spark__dot" cx={run[0].x} cy={run[0].y} r={1.75} />
        ),
      )}
    </svg>
  );
  return dither ? <span className="dth-box"><StepUnder fine runs={runs} bottom={SPARK_H} color="var(--mike-ink-2)" />{lines}</span> : lines;
}
