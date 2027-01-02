import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { t, useT } from "../i18n";
import {
  ensureGlucoseAccess,
  readAppleHealthGlucoseDaily,
  readAppleHealthGlucoseReadings,
  type AppleHealthGlucoseDay,
  type AppleHealthGlucoseSample,
  type AppleHealthGlucoseStatus,
} from "../lib/appleHealth";
import {
  GLUCOSE_RANGE_MG_DL,
  GLUCOSE_UNIT_EVENT,
  dailyAveragePoints,
  dayBounds,
  formatAgo,
  formatGlucose,
  formatGlucoseChange,
  formatRange,
  glucoseDecimals,
  loadGlucoseUnit,
  mealGlucose,
  mealMarkers,
  saveGlucoseUnit,
  summarizeGlucose,
  toUnit,
  type GlucoseUnit,
} from "../lib/glucose";
import { addDays, formatShort, relativeLabel, todayKey } from "../lib/dates";
import { scaleFood } from "../lib/nutrition";
import { subscribeRegion } from "../lib/region";
import { isDefaultMealId, mealIconSpec, mealName, type DefaultMealId, type MealId } from "../lib/diaryMeals";
import { useDiaryMeals } from "../state/useDiaryMeals";
import type { DiaryEntry } from "../lib/storage";
import type { Food } from "../data/foodTypes";
import { fitCurves, fitPathData } from "./charts/fitCurve";
import { niceScale } from "./charts/trendChartModel";
import { TrendChart } from "./charts/TrendChart";
import { ConnectHealthAction } from "./ChartsBodyCards";
import { StockLine, evenPoints } from "./trends/StockLine";
import { StepFill } from "./dither/StepFill";
import { StepUnder } from "./dither/StepUnder";
import { TrendTile, TrendTileLink } from "./trends/TrendTile";
import { ChartsDetailShell } from "./ChartsDetailPages";
import { Icon } from "./ui/Icon";
import "../styles/glucose.css";
import { chartScrubProps } from "./motion/chartScrub";

/** Glucose from Apple Health: the Trends square, its pushed page, the day chart
 *  and the optional Today card.
 *
 *  Rules (research + owner decisions, 2026-12-08; vault
 *  projects/native-apps/vitamin-tracker/sessions/2026-12-08-glucose-*.md):
 *  - Retrospective, never "live": every view says when the newest reading
 *    was taken. No big current number, no alerts, no high/low warnings.
 *  - Readings are dots; the dashed curve is a best fit, and it never crosses
 *    a gap in the readings.
 *  - Nothing is cached or sent anywhere, analytics and the AI coach included. */

type FoodResolver = (id: string) => Food | undefined;

const DAY_MS = 86_400_000;
const OVERVIEW_DAYS = 14;
const DAILY_DAYS = 90;
/** Best-fit curve for a day of readings: each local fit looks 45 min either
 *  way, and the curve breaks where readings stop for more than 75 min. */
const FIT_BANDWIDTH_MS = 45 * 60_000;
const FIT_MAX_GAP_MS = 75 * 60_000;
const MEAL_INITIAL: Record<DefaultMealId, string> = { breakfast: "B", lunch: "L", dinner: "D", snacks: "S" };

// ---------- unit preference ----------

export function useGlucoseUnit(): [GlucoseUnit, (unit: GlucoseUnit) => void] {
  const [unit, setUnit] = useState<GlucoseUnit>(() => loadGlucoseUnit());
  useEffect(() => {
    const onChange = () => setUnit(loadGlucoseUnit());
    window.addEventListener(GLUCOSE_UNIT_EVENT, onChange);
    // Without a saved unit the default follows Settings › Region.
    const offRegion = subscribeRegion(onChange);
    return () => {
      window.removeEventListener(GLUCOSE_UNIT_EVENT, onChange);
      offRegion();
    };
  }, []);
  return [unit, (next) => {
    saveGlucoseUnit(next);
    setUnit(next);
  }];
}

// ---------- data ----------

export type GlucoseLoadStatus = "disconnected" | "loading" | AppleHealthGlucoseStatus;

export interface GlucoseOverview {
  readonly status: GlucoseLoadStatus;
  /** The last 14 days of readings, oldest first. */
  readonly readings: readonly AppleHealthGlucoseSample[];
  /** Daily summaries for the last 90 days. */
  readonly daily: readonly AppleHealthGlucoseDay[];
}

const DISCONNECTED: GlucoseOverview = { status: "disconnected", readings: [], daily: [] };

/** Reads the last 14 days of readings and 90 days of daily averages when the
 *  screen opens (and again when the connection changes). Nothing is kept
 *  after the screen closes. */
export function useGlucoseOverview(connected: boolean): GlucoseOverview {
  const [overview, setOverview] = useState<GlucoseOverview>(connected ? { status: "loading", readings: [], daily: [] } : DISCONNECTED);
  useEffect(() => {
    if (!connected) {
      setOverview(DISCONNECTED);
      return undefined;
    }
    let active = true;
    setOverview({ status: "loading", readings: [], daily: [] });
    const now = Date.now();
    ensureGlucoseAccess()
      .then(() => Promise.all([readAppleHealthGlucoseReadings(now - OVERVIEW_DAYS * DAY_MS, now), readAppleHealthGlucoseDaily(DAILY_DAYS)]))
      .then(([readings, daily]) => {
        if (!active) return;
        const status: AppleHealthGlucoseStatus = readings.status === "ok" || daily.status === "ok"
          ? "ok"
          : readings.status === "denied" || daily.status === "denied"
            ? "denied"
            : readings.status === "unavailable" && daily.status === "unavailable"
              ? "unavailable"
              : "empty";
        setOverview({ status, readings: readings.samples, daily: daily.days });
      })
      .catch(() => {
        if (active) setOverview({ status: "unavailable", readings: [], daily: [] });
      });
    return () => {
      active = false;
    };
  }, [connected]);
  return overview;
}

/** One day's readings, read when `dateKey` changes. */
export function useGlucoseDay(connected: boolean, dateKey: string): { status: GlucoseLoadStatus; samples: readonly AppleHealthGlucoseSample[] } {
  const [state, setState] = useState<{ status: GlucoseLoadStatus; samples: readonly AppleHealthGlucoseSample[] }>({
    status: connected ? "loading" : "disconnected",
    samples: [],
  });
  useEffect(() => {
    if (!connected) {
      setState({ status: "disconnected", samples: [] });
      return undefined;
    }
    let active = true;
    setState({ status: "loading", samples: [] });
    const { startMs, endMs } = dayBounds(dateKey);
    ensureGlucoseAccess()
      .then(() => readAppleHealthGlucoseReadings(startMs, Math.min(endMs, Date.now() + 60_000)))
      .then((result) => {
        if (active) setState({ status: result.status, samples: result.samples });
      })
      .catch(() => {
        if (active) setState({ status: "unavailable", samples: [] });
      });
    return () => {
      active = false;
    };
  }, [connected, dateKey]);
  return state;
}

function timeLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function hourLabel(ms: number): string {
  const h = new Date(ms).getHours();
  if (h === 0) return "12a";
  if (h === 12) return "12p";
  return h < 12 ? `${h}a` : `${h - 12}p`;
}

/** "Newest reading 2:40 pm, 3 h ago · Dexcom G7 via Apple Health". */
export function freshnessText(samples: readonly AppleHealthGlucoseSample[], nowMs = Date.now()): string | null {
  const last = samples[samples.length - 1];
  if (!last) return null;
  const sameDay = new Date(last.tMs).toDateString() === new Date(nowMs).toDateString();
  const when = sameDay ? timeLabel(last.tMs) : t("{date}, {time}", { date: new Date(last.tMs).toLocaleDateString(undefined, { month: "short", day: "numeric" }), time: timeLabel(last.tMs) });
  const source = last.source ? t("{source} via Apple Health", { source: last.source }) : "Apple Health";
  return t("Newest reading {when}, {ago} · {source}", { when, ago: formatAgo(last.tMs, nowMs), source });
}

function statusLine(status: GlucoseLoadStatus): string {
  switch (status) {
    case "disconnected":
      return t("Connect Apple Health to see glucose");
    case "loading":
      return t("Reading Apple Health…");
    case "unavailable":
      return t("Glucose from Apple Health shows in the iPhone app");
    case "denied":
      return t("Mike can't read glucose. Allow it in the Health app");
    default:
      return t("No glucose readings in Apple Health yet");
  }
}

// ---------- day chart ----------

function useWidth<T extends HTMLElement>(fallback: number): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

export interface GlucoseDayChartProps {
  readonly samples: readonly AppleHealthGlucoseSample[];
  readonly dateKey: string;
  readonly unit: GlucoseUnit;
  readonly markers?: readonly { meal: MealId; timeMs: number }[];
  readonly compact?: boolean;
}

/** One local day, midnight to midnight: the readings as dots, the 70–180
 *  reference band, a dashed best-fit curve, and a pin for each logged meal.
 *  Drag or hover to read the nearest reading. */
export function GlucoseDayChart({ samples, dateKey, unit, markers = [], compact = false }: GlucoseDayChartProps) {
  const t = useT();
  const { config: mealConfig } = useDiaryMeals();
  // A default meal keeps its letter; an added meal shows the first letter of the person's name for it.
  const markerInitial = (meal: MealId) =>
    isDefaultMealId(meal) ? MEAL_INITIAL[meal] : (Array.from(mealName(mealConfig, meal))[0] ?? "M").toUpperCase();
  const [ref, width] = useWidth<HTMLDivElement>(320);
  const [active, setActive] = useState<number | null>(null);
  const describedBy = useId();
  const height = compact ? 132 : 210;
  const { startMs, endMs } = dayBounds(dateKey);
  const decimals = glucoseDecimals(unit);

  const layout = useMemo(() => {
    const values = samples.map((s) => toUnit(s.mgDl, unit));
    const lo = Math.min(toUnit(GLUCOSE_RANGE_MG_DL.low, unit), ...values);
    const hi = Math.max(toUnit(GLUCOSE_RANGE_MG_DL.high, unit), ...values);
    const scale = niceScale(lo, hi);
    const labels = scale.ticks.map((tick) => tick.toFixed(unit === "mmol/L" && scale.step < 1 ? 1 : 0));
    const gutter = Math.round(Math.max(...labels.map((l) => l.length), 2) * 6.8 + 10);
    const top = 18;
    const bottom = height - 22;
    const left = 4;
    const right = width - gutter;
    const x = (ms: number) => left + ((ms - startMs) / (endMs - startMs)) * (right - left);
    const y = (v: number) => bottom - ((v - scale.min) / (scale.max - scale.min)) * (bottom - top);
    const curves = fitCurves(
      samples.map((s) => ({ x: s.tMs, y: toUnit(s.mgDl, unit) })),
      { bandwidth: FIT_BANDWIDTH_MS, maxGap: FIT_MAX_GAP_MS, minPoints: 4, samples: 160 },
    ).map((curve) => curve.map((p) => ({ x: x(p.x), y: y(p.y) })));
    const fit = curves.map(fitPathData);
    const hours = (compact ? [6, 12, 18] : [0, 6, 12, 18, 24]).map((h) => startMs + h * 3_600_000);
    return { scale, labels, top, bottom, left, right, x, y, curves, fit, hours };
  }, [samples, unit, width, height, startMs, endMs, compact]);

  const dense = samples.length > 96;
  const pick = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (samples.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    let best = 0;
    let bestD = Infinity;
    samples.forEach((s, i) => {
      const d = Math.abs(layout.x(s.tMs) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setActive(bestD <= 24 ? best : null);
  };

  const activeSample = active !== null ? samples[active] : null;
  const summary = summarizeGlucose(samples);
  const srText = samples.length === 0
    ? t("No glucose readings on {date}.", { date: formatShort(dateKey) })
    : t("{count, plural, one {# glucose reading} other {# glucose readings}} on {date}, from {from} to {to}. Average {average} {unit}, lowest {lowest}, highest {highest}.", {
        count: samples.length,
        date: formatShort(dateKey),
        from: timeLabel(samples[0].tMs),
        to: timeLabel(samples[samples.length - 1].tMs),
        average: formatGlucose(summary.averageMgDl ?? 0, unit),
        unit,
        lowest: formatGlucose(Math.min(...samples.map((s) => s.mgDl)), unit),
        highest: formatGlucose(Math.max(...samples.map((s) => s.mgDl)), unit),
      });

  return (
    <div className={`glu-day${compact ? " glu-day--compact" : ""}`}>
      <div
        ref={ref}
        className="glu-day__plot"
        style={{ height }}
        role="img"
        aria-label={t("Glucose readings, {date}", { date: formatShort(dateKey) })}
        aria-describedby={describedBy}
        data-testid="glucose-day-chart"
        {...chartScrubProps<HTMLDivElement>(samples.length > 0, { onPointerDown: (e) => {
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* optional */ }
          pick(e);
        } })}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" || e.buttons > 0) pick(e);
        }}
        onPointerUp={(e) => { if (e.pointerType !== "mouse") setActive(null); }}
        onPointerCancel={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
      >
        <StepUnder runs={layout.curves} bottom={layout.bottom} drawKey={dateKey} color="var(--mike-accent)" />
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
          {(() => {
            const yHi = layout.y(toUnit(GLUCOSE_RANGE_MG_DL.high, unit));
            const yLo = layout.y(toUnit(GLUCOSE_RANGE_MG_DL.low, unit));
            return <rect className="glu-band" x={layout.left} width={layout.right - layout.left} y={yHi} height={Math.max(1, yLo - yHi)} rx={4} />;
          })()}
          {layout.scale.ticks.map((tick, k) => (
            <g key={tick}>
              <line className="glu-grid" x1={layout.left} x2={layout.right} y1={layout.y(tick)} y2={layout.y(tick)} />
              <text className="glu-axis" x={width - 2} y={layout.y(tick)} dy="0.32em" textAnchor="end">{layout.labels[k]}</text>
            </g>
          ))}
          {layout.hours.map((ms, i) => (
            <text
              key={ms}
              className="glu-axis"
              x={layout.x(ms)}
              y={height - 6}
              textAnchor={compact ? "middle" : i === 0 ? "start" : i === layout.hours.length - 1 ? "end" : "middle"}
            >
              {hourLabel(ms === endMs ? startMs : ms)}
            </text>
          ))}
          {markers.map((m) => (
            <g key={`${m.meal}-${m.timeMs}`} className="glu-meal" data-testid="glucose-meal-marker">
              <line x1={layout.x(m.timeMs)} x2={layout.x(m.timeMs)} y1={layout.top - 2} y2={layout.bottom} />
              <circle cx={layout.x(m.timeMs)} cy={9} r={8} />
              <text x={layout.x(m.timeMs)} y={9} dy="0.34em" textAnchor="middle">{markerInitial(m.meal)}</text>
            </g>
          ))}
          {samples.map((s) => (
            <circle key={s.tMs} className="glu-dot" cx={layout.x(s.tMs)} cy={layout.y(toUnit(s.mgDl, unit))} r={dense ? 1.7 : 3} />
          ))}
          {layout.fit.map((d, i) => (
            <path key={`fit-${i}`} className="glu-fit" data-testid="glucose-fit" d={d} />
          ))}
          {activeSample ? (
            <g className="glu-cross">
              <line x1={layout.x(activeSample.tMs)} x2={layout.x(activeSample.tMs)} y1={layout.top} y2={layout.bottom} />
              <circle cx={layout.x(activeSample.tMs)} cy={layout.y(toUnit(activeSample.mgDl, unit))} r={4.5} />
            </g>
          ) : null}
        </svg>
        {activeSample ? (
          <div
            className={`glu-tip${layout.x(activeSample.tMs) > width * 0.55 ? " glu-tip--left" : ""}`}
            style={{ left: layout.x(activeSample.tMs) }}
            aria-hidden="true"
          >
            <strong>{toUnit(activeSample.mgDl, unit).toFixed(decimals)} {unit}</strong>
            <span>{activeSample.userEntered ? t("{time} · entered", { time: timeLabel(activeSample.tMs) }) : timeLabel(activeSample.tMs)}</span>
          </div>
        ) : null}
        {samples.length === 0 ? <p className="glu-day__empty">{t("No readings this day")}</p> : null}
      </div>
      <p id={describedBy} className="sr-only">{srText}</p>
    </div>
  );
}

// ---------- the Trends square ----------

/** One average per day for the last 14, oldest first; null is a day without readings. */
function dailyAverages(overview: GlucoseOverview): readonly { date: string; mgDl: number | null }[] {
  const byDate = new Map(overview.daily.map((day) => [day.date, day.avgMgDl]));
  const today = todayKey();
  return Array.from({ length: OVERVIEW_DAYS }, (_, i) => {
    const date = addDays(today, i - (OVERVIEW_DAYS - 1));
    return { date, mgDl: byDate.get(date) ?? null };
  });
}

function averageLine(days: readonly { mgDl: number | null }[], unit: GlucoseUnit) {
  return evenPoints(days.map((day) => day.mgDl == null ? null : toUnit(day.mgDl, unit)));
}

interface GlucoseCardProps {
  readonly overview: GlucoseOverview;
  readonly unit: GlucoseUnit;
  readonly onConnect: () => unknown;
  readonly connecting: boolean;
  /** Opens the full page; the button that asked gets focus back when it closes. */
  readonly onOpen: (from: HTMLButtonElement) => void;
  /** The square was tapped open. */
  readonly onExpand?: () => void;
}

function GlucoseSummary({ overview, unit, onConnect, connecting, onOpen }: Omit<GlucoseCardProps, "onExpand">) {
  const t = useT();
  const [picked, setPicked] = useState<number | null>(null);
  const summary = useMemo(() => summarizeGlucose(overview.readings), [overview.readings]);
  const days = useMemo(() => dailyAverages(overview), [overview]);
  const line = useMemo(() => averageLine(days, unit), [days, unit]);
  const average = overview.status === "ok" ? summary.averageMgDl : null;
  const day = picked == null ? undefined : days.filter((d) => d.mgDl != null)[picked];

  return (
    <div className="tt-stack">
      {average != null ? (
        <div>
          <p className="tt-headline trends-headline" data-testid="charts-glucose-headline">{formatGlucose(day?.mgDl ?? average, unit)}<small>{unit}</small></p>
          <p className="tt-sub trends-sub">
            {day ? formatShort(day.date) : `${t("14-day average")} · ${t("{percent}% in range", { percent: Math.round(summary.inRange * 100) })}`}
          </p>
        </div>
      ) : <p className="trends-line">{statusLine(overview.status)}</p>}
      {average != null && line.length > 1 ? (
        <div>
          <div className="trends-plot">
            <StockLine points={line} Fill={StepFill} picked={picked} onPick={setPicked} label={t("14-day average")} />
          </div>
          <div className="tt-axis"><span>{formatShort(days[0].date)}</span><span>{formatShort(days[days.length - 1].date)}</span></div>
        </div>
      ) : null}
      {average != null ? <p className="tt-sub trends-sub">{freshnessText(overview.readings)}</p> : null}
      {overview.status === "disconnected" ? <ConnectHealthAction onConnect={onConnect} connecting={connecting} /> : null}
      <TrendTileLink testId="charts-card-glucose-details" onClick={onOpen}>{t("See glucose details")}</TrendTileLink>
    </div>
  );
}

export function GlucoseCard({ overview, unit, onConnect, connecting, onOpen, onExpand }: GlucoseCardProps) {
  const t = useT();
  const summary = useMemo(() => summarizeGlucose(overview.readings), [overview.readings]);
  const line = useMemo(() => averageLine(dailyAverages(overview), unit), [overview, unit]);
  const ok = overview.status === "ok" && summary.averageMgDl !== null;
  const value = ok ? formatGlucose(summary.averageMgDl as number, unit) : "—";
  // A square has room for a few words; the card it opens says the whole sentence.
  const short = ok ? null : overview.status === "disconnected" ? t("Connect Apple Health")
    : overview.status === "loading" ? null
      : overview.status === "unavailable" ? t("In the iPhone app")
        : overview.status === "denied" ? t("No access")
          : t("No readings yet");

  return (
    <TrendTile
      id="glucose"
      testId="charts-card-glucose"
      title={t("Glucose")}
      label={ok
        ? `${t("Glucose")}. ${t("14-day average")}: ${value} ${unit}. ${freshnessText(overview.readings) ?? ""}`
        : `${t("Glucose")}. ${statusLine(overview.status)}`}
      onOpen={onExpand}
      expanded={() => <GlucoseSummary overview={overview} unit={unit} onConnect={onConnect} connecting={connecting} onOpen={onOpen} />}
    >
      <span className="tt-value" data-empty={ok ? undefined : "true"}>{value}{ok ? <small>{unit}</small> : null}</span>
      {/* An average, never a "current" number: readings arrive late. The open card says when the newest was taken. */}
      {ok ? <span className="tt-note">{t("14-day average")}</span> : null}
      {short ? <span className="tt-note trends-empty">{short}</span>
        : <span className="tt-plot">{ok && line.length > 1 ? <StockLine points={line} Fill={StepFill} /> : null}</span>}
    </TrendTile>
  );
}

// ---------- the pushed page ----------

function carbsOfEntry(getFood: FoodResolver) {
  return (entry: DiaryEntry): number | null => {
    const food = getFood(entry.foodId);
    if (!food) return null;
    return scaleFood(food, entry.grams).carbohydrates ?? null;
  };
}

function RangeBar({ below, inRange, above }: { below: number; inRange: number; above: number }) {
  const t = useT();
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="glu-tir">
      <div className="glu-tir__bar" aria-hidden="true">
        {below > 0 ? <span className="glu-tir__seg is-below dth-end" style={{ flexGrow: below }} /> : null}
        {inRange > 0 ? <span className="glu-tir__seg is-in dth-end" style={{ flexGrow: inRange }} /> : null}
        {above > 0 ? <span className="glu-tir__seg is-above dth-end" style={{ flexGrow: above }} /> : null}
      </div>
      <ul className="glu-tir__legend">
        <li><i className="is-below" aria-hidden="true" />{t.rich("Below <b>{percent}</b>", { b: (s) => <b>{s}</b> }, { percent: pct(below) })}</li>
        <li><i className="is-in" aria-hidden="true" />{t.rich("In range <b>{percent}</b>", { b: (s) => <b>{s}</b> }, { percent: pct(inRange) })}</li>
        <li><i className="is-above" aria-hidden="true" />{t.rich("Above <b>{percent}</b>", { b: (s) => <b>{s}</b> }, { percent: pct(above) })}</li>
      </ul>
    </div>
  );
}

export function GlucoseDetailPage({
  overview,
  connected,
  onConnect,
  diary,
  getFood,
  initialDate,
  onClose,
}: {
  readonly overview: GlucoseOverview;
  readonly connected: boolean;
  readonly onConnect: () => void;
  readonly diary: readonly DiaryEntry[];
  readonly getFood: FoodResolver;
  readonly initialDate: string;
  readonly onClose: () => void;
}) {
  const t = useT();
  const [unit, setUnit] = useGlucoseUnit();
  const today = todayKey();
  const [date, setDate] = useState(initialDate > today ? today : initialDate);
  const day = useGlucoseDay(connected, date);
  const summary = useMemo(() => summarizeGlucose(overview.readings), [overview.readings]);
  const markers = useMemo(
    () => mealMarkers(diary.filter((e) => e.date === date), date, carbsOfEntry(getFood)),
    [diary, date, getFood],
  );
  const meals = useMemo(() => mealGlucose(markers, day.samples), [markers, day.samples]);
  const dailyPoints = useMemo(() => dailyAveragePoints(overview.daily, unit), [overview.daily, unit]);
  const band = { min: toUnit(GLUCOSE_RANGE_MG_DL.low, unit), max: toUnit(GLUCOSE_RANGE_MG_DL.high, unit) };
  const fresh = freshnessText(overview.readings);
  const { config: mealConfig } = useDiaryMeals();
  const mealLabel = (meal: MealId) => mealName(mealConfig, meal);

  return (
    <ChartsDetailShell title={t("Glucose")} testId="glucose-detail-page" onClose={onClose}>
      <p className="chart-detail-caption" data-testid="glucose-freshness">
        {fresh ?? statusLine(overview.status === "loading" ? day.status : overview.status)}
      </p>

      {!connected ? (
        <button type="button" className="chart-detail-action" onClick={onConnect}>{t("Connect Apple Health")}</button>
      ) : null}

      <section className="chart-detail-card glu-day-card" aria-label={t("Readings by day")}>
        <div className="glu-daynav">
          <button type="button" className="glu-daynav__btn" aria-label={t("Previous day")} onClick={() => setDate(addDays(date, -1))}>
            <Icon name="chevronLeft" size={20} />
          </button>
          <span className="glu-daynav__label" data-testid="glucose-day-label">{relativeLabel(date)}</span>
          <button
            type="button"
            className="glu-daynav__btn"
            aria-label={t("Next day")}
            disabled={date >= today}
            onClick={() => setDate(addDays(date, 1))}
          >
            <Icon name="chevronRight" size={20} />
          </button>
        </div>
        <GlucoseDayChart samples={day.samples} dateKey={date} unit={unit} markers={markers} />
        <ul className="glu-key" aria-label={t("Chart key")}>
          <li><i className="glu-key__dot" aria-hidden="true" />{t("Reading")}</li>
          <li><i className="glu-key__fit" aria-hidden="true" />{t("Best fit")}</li>
          <li><i className="glu-key__band" aria-hidden="true" />{formatRange(unit)}</li>
          {markers.length > 0 ? <li><i className="glu-key__meal" aria-hidden="true" />{t("Meal logged")}</li> : null}
        </ul>
      </section>

      {markers.length > 0 ? (
        <section className="chart-detail-card" aria-labelledby="glu-meals-h">
          <h3 id="glu-meals-h" className="chart-detail-h">{t("Around your meals")}</h3>
          <ul className="chart-detail-rows" data-testid="glucose-meal-rows">
            {meals.map((m) => (
              <li key={`${m.meal}-${m.timeMs}`} className="chart-detail-row">
                <span className="chart-detail-row-icon" aria-hidden="true"><Icon name={mealIconSpec(m.meal).icon} size={16} /></span>
                <span className="chart-detail-row-text">
                  <strong>
                    {m.carbsG !== null
                      ? t("{meal} · {time} · {count} g carbs", { meal: mealLabel(m.meal), time: timeLabel(m.timeMs), count: m.carbsG })
                      : t("{meal} · {time}", { meal: mealLabel(m.meal), time: timeLabel(m.timeMs) })}
                  </strong>
                  <span>
                    {m.riseMgDl !== null && m.peakMgDl !== null && m.peakMs !== null
                      ? t("{change} {unit} in the 2 hours after, highest {peak} at {time}", { change: formatGlucoseChange(m.riseMgDl, unit), unit, peak: formatGlucose(m.peakMgDl, unit), time: timeLabel(m.peakMs) })
                      : m.peakMgDl !== null && m.peakMs !== null
                        ? t("Highest {peak} {unit} at {time}; no reading just before the meal to compare", { peak: formatGlucose(m.peakMgDl, unit), unit, time: timeLabel(m.peakMs) })
                        : t("Not enough readings in the 2 hours after to compare")}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {summary.count > 0 ? (
        <section className="chart-detail-card" aria-labelledby="glu-sum-h" data-testid="glucose-summary">
          <h3 id="glu-sum-h" className="chart-detail-h">{t("Last 14 days")}</h3>
          <div className="glu-stats">
            <div>
              <span className="glu-stats__label">{t("Average")}</span>
              <span className="glu-stats__value">{formatGlucose(summary.averageMgDl as number, unit)} <small>{unit}</small></span>
            </div>
            <div>
              <span className="glu-stats__label">{t("Variability")}</span>
              <span className="glu-stats__value">{summary.cvPercent === null ? "—" : `${Math.round(summary.cvPercent)}%`} <small>CV</small></span>
            </div>
            <div>
              <span className="glu-stats__label">{t("Readings")}</span>
              <span className="glu-stats__value">{summary.count.toLocaleString()} <small>{t("{count} days", { count: summary.daysWithReadings })}</small></span>
            </div>
          </div>
          <RangeBar below={summary.below} inRange={summary.inRange} above={summary.above} />
          <p className="glu-note">{t("Share of readings inside {range}, the reference range commonly used for adults with diabetes. Your own range may differ; ask your care team.", { range: formatRange(unit) })}</p>
        </section>
      ) : null}

      {dailyPoints.length > 0 ? (
        <section className="chart-detail-card chart-detail-chart" aria-labelledby="glu-daily-h">
          <h3 id="glu-daily-h" className="chart-detail-h">{t("Daily average")}</h3>
          <TrendChart
            dither
            points={dailyPoints}
            label={t("Daily average glucose")}
            unit={unit}
            band={band}
            smoothing="none"
            decimals={glucoseDecimals(unit)}
            showInsights={false}
            defaultRange="1M"
            labels={{ daily: t("Daily average"), band: t("Reference range") }}
            headingLevel={4}
          />
        </section>
      ) : null}

      <section className="chart-detail-card glu-units" aria-labelledby="glu-units-h">
        <h3 id="glu-units-h" className="chart-detail-h">{t("Units")}</h3>
        <div className="glu-seg" role="group" aria-label={t("Glucose units")}>
          {(["mg/dL", "mmol/L"] as const).map((u) => (
            <button key={u} type="button" aria-pressed={unit === u} onClick={() => setUnit(u)}>{u}</button>
          ))}
        </div>
      </section>

      <p className="glu-note glu-note--foot">
        {t("For information only, not for medical decisions or dosing. Readings come from Apple Health and can arrive hours late (Dexcom writes about 3 hours behind). Mike doesn't send glucose anywhere: it stays on your iPhone.")}
      </p>
    </ChartsDetailShell>
  );
}

// ---------- the optional Today card ----------

export function TodayGlucoseCard({ connected, date, entries, getFood, onOpen }: {
  readonly connected: boolean;
  readonly date: string;
  readonly entries: readonly DiaryEntry[];
  readonly getFood: FoodResolver;
  readonly onOpen: () => void;
}) {
  const t = useT();
  const [unit] = useGlucoseUnit();
  const day = useGlucoseDay(connected, date);
  const markers = useMemo(() => mealMarkers(entries, date, carbsOfEntry(getFood)), [entries, date, getFood]);
  const fresh = freshnessText(day.samples);
  return (
    <section className="mike-today-section glu-today" aria-labelledby="glu-today-h" data-testid="today-glucose">
      <button type="button" className="glu-today__head" onClick={onOpen} aria-haspopup="dialog">
        <h2 id="glu-today-h" className="mike-today-section-title">{t("Glucose")}</h2>
        <span className="glu-today__chev" aria-hidden="true"><Icon name="chevronRight" size={16} /></span>
      </button>
      <p className="mike-today-meta glu-today__fresh">{fresh ?? statusLine(day.status)}</p>
      {day.samples.length > 0 ? <GlucoseDayChart samples={day.samples} dateKey={date} unit={unit} markers={markers} compact /> : null}
    </section>
  );
}
