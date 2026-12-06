import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import {
  SLEEP_LANE_ORDER,
  SLEEP_LIST_ORDER,
  SLEEP_STAGE_NAMES,
  addDays,
  analyzeSleepNight,
  bpmAxis,
  clockLabel,
  createTimeScale,
  describeSleepNight,
  formatBpm,
  formatDurationMs,
  formatPercent,
  formatReading,
  hourLabel,
  hourTicks,
  nightLabel,
  readingAt,
  shortWeekday,
  stageShare,
  summarizeWeekNight,
  todayKey,
  weekDates,
  weekWindowEnd,
  type HeartPoint,
  type ReadySleepAnalysis,
  type SleepNightData,
  type SleepStageKey,
  type WeekNight,
} from "../lib/sleepAnalysis";
import { Icon } from "./ui/Icon";
import "../styles/sleep-analysis.css";

/** The Sleep page: a night's stages with the heart-rate line over them
 *  (owner request 2026-12-05). Standalone and presentational: it never makes a
 *  native call itself. The caller supplies the night(s) either as data
 *  (`nights`, keyed by day) or through `loadNight(date)`.
 *
 *  `date` is the local day key "YYYY-MM-DD" of the day the night ENDS on (the
 *  key `readAppleHealthSleepStages(date)` takes); `onChangeNight` receives the
 *  same format. Descriptive only: no medical claims or advice. */

export interface SleepAnalysisScreenProps {
  /** The night's wake-up day, "YYYY-MM-DD" (local). */
  date: string;
  onBack: () => void;
  /** The user picked another night (arrows or a bar in "Last 7 nights"). */
  onChangeNight: (date: string) => void;
  /** "Connect Apple Health" button on the not-connected state. */
  onConnectHealth?: () => void;
  /** Loads one night; called for the selected night and the 7-night window. */
  loadNight?: (date: string) => Promise<SleepNightData>;
  /** Injected data keyed by day; wins over `loadNight`. Handy for fixtures. */
  nights?: Record<string, SleepNightData>;
  /** The newest night that can be shown (default: today's local day key). */
  today?: string;
  /** Change it to drop loaded nights and load them again (e.g. after connecting). */
  reloadKey?: string | number;
}

const UNAVAILABLE: SleepNightData = {
  connected: true,
  stages: { status: "unavailable", segments: [] },
  heartRate: { status: "unavailable" },
};

/* ── Chart geometry ───────────────────────────────────────────────────────── */

const CHART_HEIGHT = 220;
const FALLBACK_WIDTH = 320;
const PAD_LEFT = 44;
const PAD_TOP = 10;
const PAD_BOTTOM = 24;
const UNSTAGED_STRIP = 6;
const KEY_STEP_MS = 5 * 60_000;
const KEY_BIG_STEP_MS = 30 * 60_000;

function useElementWidth(): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function runPath(run: HeartPoint[], x: (ms: number) => number, y: (bpm: number) => number): string {
  return run.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.ms).toFixed(1)} ${y(p.bpm).toFixed(1)}`).join(" ");
}

function HeroChart({ analysis }: { analysis: ReadySleepAnalysis }) {
  const [surfaceRef, width] = useElementWidth();
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const pointerActive = useRef(false);
  const describedBy = useId();
  const hr = analysis.heartRate;

  const padRight = hr ? 38 : 10;
  const plotLeft = PAD_LEFT;
  const plotRight = Math.max(plotLeft + 40, width - padRight);
  const plotTop = PAD_TOP;
  const plotBottom = CHART_HEIGHT - PAD_BOTTOM;
  const lanesBottom = plotBottom - UNSTAGED_STRIP;
  const laneH = (lanesBottom - plotTop) / SLEEP_LANE_ORDER.length;
  const barH = Math.round(laneH * 0.6);

  const scale = useMemo(
    () => createTimeScale(analysis.startMs, analysis.endMs, plotLeft, plotRight),
    [analysis.startMs, analysis.endMs, plotLeft, plotRight],
  );
  const ticks = useMemo(() => hourTicks(analysis.startMs, analysis.endMs, plotRight - plotLeft > 260 ? 6 : 4), [analysis.startMs, analysis.endMs, plotLeft, plotRight]);
  const axis = useMemo(() => (hr ? bpmAxis(hr.minBpm, hr.maxBpm) : null), [hr]);

  const yBpm = (bpm: number): number => {
    if (!axis) return plotTop;
    const top = plotTop + 8;
    const bottom = lanesBottom - 8;
    return top + (1 - (bpm - axis.lo) / (axis.hi - axis.lo)) * (bottom - top);
  };
  const laneCenter = (stage: SleepStageKey): number => plotTop + SLEEP_LANE_ORDER.indexOf(stage) * laneH + laneH / 2;

  const reading = scrubMs === null ? null : readingAt(analysis, scrubMs);
  const readoutText = reading ? formatReading(reading) : null;

  const msFromClientX = (clientX: number): number => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    return scale.msAt(clientX - (rect?.left ?? 0));
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    pointerActive.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* not every environment supports capture */
    }
    setScrubMs(msFromClientX(e.clientX));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerActive.current || e.pointerType === "mouse") setScrubMs(msFromClientX(e.clientX));
  };
  const endPointer = (e: PointerEvent<HTMLDivElement>) => {
    pointerActive.current = false;
    // A finger lifting ends the scrub; a mouse keeps hovering until it leaves.
    if (e.pointerType !== "mouse") setScrubMs(null);
  };
  const onPointerLeave = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && !pointerActive.current) setScrubMs(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const base = scrubMs ?? analysis.startMs;
    const big = e.shiftKey || e.key === "PageUp" || e.key === "PageDown";
    const step = big ? KEY_BIG_STEP_MS : KEY_STEP_MS;
    let next: number | null | undefined;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowUp":
      case "PageUp":
        next = Math.min(analysis.endMs, base + step);
        break;
      case "ArrowLeft":
      case "ArrowDown":
      case "PageDown":
        next = Math.max(analysis.startMs, base - step);
        break;
      case "Home":
        next = analysis.startMs;
        break;
      case "End":
        next = analysis.endMs;
        break;
      case "Escape":
        next = null;
        break;
      default:
        return;
    }
    e.preventDefault();
    setScrubMs(next);
  };

  const sampleX = reading?.sampleMs != null ? scale.x(reading.sampleMs) : null;
  const sampleY = reading?.bpm != null ? yBpm(reading.bpm) : null;

  return (
    <div className="sa-chart" data-testid="sa-chart">
      <div className="sa-readout" data-testid="sa-readout" data-active={reading ? "true" : "false"}>
        {readoutText ?? (hr ? "Drag across the night to read each moment" : "Drag across the night to read the stage")}
      </div>
      <div
        ref={surfaceRef}
        className="sa-surface"
        role="slider"
        tabIndex={0}
        aria-label="Night timeline"
        aria-orientation="horizontal"
        aria-valuemin={analysis.startMs}
        aria-valuemax={analysis.endMs}
        aria-valuenow={Math.round(reading?.ms ?? analysis.startMs)}
        aria-valuetext={readoutText ?? `${clockLabel(analysis.startMs)}. Use the arrow keys to move through the night.`}
        aria-describedby={describedBy}
        data-testid="sa-surface"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onPointerLeave={onPointerLeave}
        onKeyDown={onKeyDown}
        onBlur={() => setScrubMs(null)}
      >
        <svg className="sa-svg" width={width} height={CHART_HEIGHT} viewBox={`0 0 ${width} ${CHART_HEIGHT}`} aria-hidden="true" focusable="false">
          {SLEEP_LANE_ORDER.map((stage, i) => (
            <g key={stage}>
              <rect className="sa-lane" x={plotLeft} y={plotTop + i * laneH + 1} width={plotRight - plotLeft} height={laneH - 2} rx={4} />
              <text className="sa-lane-label" x={plotLeft - 8} y={laneCenter(stage) + 3.5} textAnchor="end">
                {SLEEP_STAGE_NAMES[stage]}
              </text>
            </g>
          ))}
          {ticks.map((ms) => (
            <g key={ms}>
              <line className="sa-grid" x1={scale.x(ms)} x2={scale.x(ms)} y1={plotTop} y2={plotBottom} />
              <text className="sa-axis-label" x={scale.x(ms)} y={CHART_HEIGHT - 7} textAnchor="middle">
                {hourLabel(ms)}
              </text>
            </g>
          ))}
          {/* Step connectors under the bars. */}
          {analysis.segments.map((seg, i) => {
            const prev = analysis.segments[i - 1];
            if (!prev || prev.stage === "unspecified" || seg.stage === "unspecified" || prev.stage === seg.stage) return null;
            const x = scale.x(seg.startMs);
            return <line key={`step-${seg.startMs}`} className="sa-step" x1={x} x2={x} y1={laneCenter(prev.stage)} y2={laneCenter(seg.stage)} />;
          })}
          {analysis.segments.map((seg) => {
            const x = scale.x(seg.startMs);
            const w = Math.max(1.5, scale.x(seg.endMs) - x);
            if (seg.stage === "unspecified") {
              return <rect key={`seg-${seg.startMs}`} className="sa-seg is-unspecified" data-stage="unspecified" x={x} y={plotBottom - UNSTAGED_STRIP + 2} width={w} height={3} rx={1.5} />;
            }
            return (
              <rect
                key={`seg-${seg.startMs}`}
                className={`sa-seg is-${seg.stage}`}
                data-stage={seg.stage}
                x={x}
                y={laneCenter(seg.stage) - barH / 2}
                width={w}
                height={barH}
                rx={3}
              />
            );
          })}
          {hr && axis ? (
            <g data-testid="sa-hr-line">
              {axis.ticks.map((tick) => (
                <text key={tick} className="sa-axis-label is-bpm" x={plotRight + 6} y={yBpm(tick) + 3.5}>
                  {tick}
                </text>
              ))}
              <text className="sa-axis-label is-bpm" x={plotRight + 6} y={CHART_HEIGHT - 7}>
                bpm
              </text>
              {hr.runs.map((run) =>
                run.length > 1 ? (
                  <g key={`run-${run[0].ms}`} data-run={run.length}>
                    <path className="sa-hr-halo" d={runPath(run, scale.x, yBpm)} />
                    <path className="sa-hr" d={runPath(run, scale.x, yBpm)} />
                  </g>
                ) : (
                  <g key={`run-${run[0].ms}`} data-run="1">
                    <circle className="sa-hr-halo-dot" cx={scale.x(run[0].ms)} cy={yBpm(run[0].bpm)} r={4} />
                    <circle className="sa-hr-dot" cx={scale.x(run[0].ms)} cy={yBpm(run[0].bpm)} r={2.5} />
                  </g>
                ),
              )}
            </g>
          ) : null}
          {reading ? (
            <g data-testid="sa-hairline">
              <line className="sa-hairline" x1={scale.x(reading.ms)} x2={scale.x(reading.ms)} y1={plotTop} y2={plotBottom} />
              {sampleX !== null && sampleY !== null ? <circle className="sa-marker" cx={sampleX} cy={sampleY} r={4.5} /> : null}
            </g>
          ) : null}
        </svg>
      </div>
      <p id={describedBy} className="sa-sr">
        {describeSleepNight(analysis)}
      </p>
      {analysis.heartRateState === "none" ? (
        <p className="sa-note" data-testid="sa-no-hr-note">
          Heart rate during sleep needs an Apple Watch worn to bed.
        </p>
      ) : null}
      {analysis.heartRateState === "denied" ? (
        <p className="sa-note" data-testid="sa-hr-denied-note">
          Heart rate isn’t shared with Mike. You can allow it in Apple Health settings.
        </p>
      ) : null}
      {hr ? (
        <p className="sa-legend" aria-hidden="true">
          <span className="sa-legend-line" /> Heart rate · gaps mean no reading
        </p>
      ) : null}
    </div>
  );
}

/* ── Cards ────────────────────────────────────────────────────────────────── */

function SummaryRow({ a }: { a: ReadySleepAnalysis }) {
  return (
    <div className="sa-summary" data-testid="sa-summary">
      <div className="sa-card sa-stat">
        <span className="sa-stat-label">Asleep</span>
        <strong className="sa-stat-value" data-testid="sa-asleep">{formatDurationMs(a.asleepMs)}</strong>
      </div>
      <div className="sa-card sa-stat">
        <span className="sa-stat-label">In bed</span>
        <strong className="sa-stat-value" data-testid="sa-in-bed">{formatDurationMs(a.inBedMs)}</strong>
        <span className="sa-stat-sub" data-testid="sa-efficiency">{formatPercent(a.efficiency)} efficient</span>
      </div>
      <div className="sa-card sa-stat is-wide">
        <span className="sa-stat-label">Bed–Wake</span>
        <strong className="sa-stat-value is-time" data-testid="sa-bed-wake">
          {clockLabel(a.startMs)} – {clockLabel(a.endMs)}
        </strong>
      </div>
    </div>
  );
}

function HeartByStageCard({ a }: { a: ReadySleepAnalysis }) {
  const hr = a.heartRate;
  if (!hr) return null;
  const avgs = SLEEP_LIST_ORDER.map((k) => hr.byStage[k].avg).filter((v): v is number => v !== null);
  const top = Math.max(1, ...avgs);
  return (
    <section className="sa-card sa-block" data-testid="sa-hr-card" aria-labelledby="sa-hr-title">
      <h2 className="sa-block-title" id="sa-hr-title">Heart rate × stage</h2>
      <ul className="sa-rows">
        {SLEEP_LIST_ORDER.map((k) => {
          const avg = hr.byStage[k].avg;
          return (
            <li key={k} className="sa-row" data-stage={k}>
              <span className="sa-row-name">{SLEEP_STAGE_NAMES[k]}</span>
              <span className="sa-track" aria-hidden="true">
                {avg !== null ? <i className={`sa-fill is-${k}`} style={{ width: `${Math.max(2, (avg / top) * 100)}%` }} /> : null}
              </span>
              <strong className="sa-row-value">{avg !== null ? formatBpm(avg) : "—"}</strong>
            </li>
          );
        })}
      </ul>
      <dl className="sa-facts">
        {hr.lowest ? (
          <div className="sa-fact" data-testid="sa-lowest">
            <dt>Lowest</dt>
            <dd>
              {formatBpm(hr.lowest.bpm)} at {clockLabel(hr.lowest.ms)}
              {hr.lowest.stage && hr.lowest.stage !== "unspecified" ? ` (${SLEEP_STAGE_NAMES[hr.lowest.stage]})` : ""}
            </dd>
          </div>
        ) : null}
        {hr.asleepAvg !== null ? (
          <div className="sa-fact" data-testid="sa-asleep-avg">
            <dt>Average while asleep</dt>
            <dd>{formatBpm(hr.asleepAvg)}</dd>
          </div>
        ) : null}
        {hr.restingBpm !== null ? (
          <div className="sa-fact" data-testid="sa-resting">
            <dt>Resting heart rate (Apple Health)</dt>
            <dd>{formatBpm(hr.restingBpm)}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

function StageBreakdownCard({ a }: { a: ReadySleepAnalysis }) {
  return (
    <section className="sa-card sa-block" data-testid="sa-breakdown" aria-labelledby="sa-breakdown-title">
      <h2 className="sa-block-title" id="sa-breakdown-title">Stage breakdown</h2>
      <ul className="sa-rows is-breakdown">
        {SLEEP_LIST_ORDER.map((k) => {
          const share = stageShare(a, k);
          return (
            <li key={k} className="sa-row" data-stage={k}>
              <span className="sa-row-name">
                <i className={`sa-swatch is-${k}`} aria-hidden="true" />
                {SLEEP_STAGE_NAMES[k]}
              </span>
              <span className="sa-row-main">
                <span className="sa-row-meta">
                  <strong>{formatDurationMs(a.stageMs[k])}</strong>
                  <span>{formatPercent(share)}{k === "awake" ? " of time in bed" : " of sleep"}</span>
                </span>
                <span className="sa-track is-thin" aria-hidden="true">
                  <i className={`sa-fill is-${k}`} style={{ width: `${Math.max(share > 0 ? 1.5 : 0, share * 100)}%` }} />
                </span>
              </span>
            </li>
          );
        })}
        {a.unspecifiedMs > 0 ? (
          <li className="sa-row" data-stage="unspecified">
            <span className="sa-row-name">
              <i className="sa-swatch is-unspecified" aria-hidden="true" />
              Unstaged
            </span>
            <span className="sa-row-main">
              <span className="sa-row-meta">
                <strong>{formatDurationMs(a.unspecifiedMs)}</strong>
                <span>{formatPercent(a.unspecifiedMs / a.asleepMs)} of sleep</span>
              </span>
            </span>
          </li>
        ) : null}
      </ul>
      <div className="sa-counts">
        <div className="sa-count" data-testid="sa-rem-cycles">
          <strong>{a.remCycles}</strong>
          <span>{a.remCycles === 1 ? "REM cycle" : "REM cycles"}</span>
        </div>
        <div className="sa-count" data-testid="sa-awakenings">
          <strong>{a.awakenings}</strong>
          <span>{a.awakenings === 1 ? "awakening" : "awakenings"}</span>
        </div>
      </div>
    </section>
  );
}

function WeekCard({ nights, selected, onPick }: { nights: WeekNight[]; selected: string; onPick: (date: string) => void }) {
  const maxAsleep = Math.max(6 * 3_600_000, ...nights.map((n) => n.asleepMs));
  const bpms = nights.map((n) => n.avgBpm).filter((v): v is number => v !== null);
  const axis = bpms.length > 0 ? bpmAxis(Math.min(...bpms), Math.max(...bpms)) : null;
  return (
    <section className="sa-card sa-block" data-testid="sa-week" aria-labelledby="sa-week-title">
      <h2 className="sa-block-title" id="sa-week-title">Last 7 nights</h2>
      <div className="sa-week">
        {nights.map((n) => {
          const day = shortWeekday(n.date);
          const label =
            n.state === "ready"
              ? `${day} ${n.date}, asleep ${formatDurationMs(n.asleepMs)}${n.avgBpm !== null ? `, average sleeping heart rate ${formatBpm(n.avgBpm)}` : ""}`
              : `${day} ${n.date}, ${n.state === "loading" ? "loading" : "no sleep recorded"}`;
          const dot = axis && n.avgBpm !== null ? 10 + ((n.avgBpm - axis.lo) / (axis.hi - axis.lo)) * 78 : null;
          return (
            <button
              key={n.date}
              type="button"
              className={`sa-week-night${n.date === selected ? " is-selected" : ""}${n.state === "loading" ? " is-loading" : ""}`}
              aria-pressed={n.date === selected}
              aria-label={label}
              data-testid={`sa-week-night-${n.date}`}
              data-state={n.state}
              onClick={() => onPick(n.date)}
            >
              <span className="sa-week-track" aria-hidden="true">
                {n.state === "ready" ? <i className="sa-week-bar" style={{ height: `${Math.max(4, (n.asleepMs / maxAsleep) * 100)}%` }} /> : null}
                {dot !== null ? <b className="sa-week-dot" style={{ bottom: `${dot}%` }} /> : null}
              </span>
              <span className="sa-week-hours" aria-hidden="true">{n.state === "ready" ? formatDurationMs(n.asleepMs) : "—"}</span>
              <span className="sa-week-day" aria-hidden="true">{day}</span>
            </button>
          );
        })}
      </div>
      <p className="sa-legend" aria-hidden="true">
        <span className="sa-legend-bar" /> Time asleep <span className="sa-legend-dot" /> Average sleeping heart rate
      </p>
    </section>
  );
}

/* ── Screen ───────────────────────────────────────────────────────────────── */

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === "left" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"} />
    </svg>
  );
}

export function SleepAnalysisScreen({ date, onBack, onChangeNight, onConnectHealth, loadNight, nights, today, reloadKey }: SleepAnalysisScreenProps) {
  const titleId = useId();
  const latest = today ?? todayKey();
  const [loaded, setLoaded] = useState<Record<string, SleepNightData>>({});
  const requested = useRef<Set<string>>(new Set());
  const alive = useRef(true);
  // An inline loader must not restart loading on every render.
  const loaderRef = useRef(loadNight);
  loaderRef.current = loadNight;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    requested.current = new Set();
    setLoaded({});
  }, [reloadKey]);

  const windowEnd = weekWindowEnd(date, latest);
  const windowDates = useMemo(() => weekDates(windowEnd), [windowEnd]);

  const dataFor = (d: string): SleepNightData | undefined => nights?.[d] ?? loaded[d];

  useEffect(() => {
    const load = loaderRef.current;
    if (!load) return;
    for (const d of [date, ...windowDates]) {
      if (nights?.[d] || requested.current.has(d)) continue;
      requested.current.add(d);
      const issued = requested.current;
      void load(d)
        .catch((): SleepNightData => UNAVAILABLE)
        .then((result) => {
          if (alive.current && requested.current === issued) setLoaded((prev) => ({ ...prev, [d]: result }));
        });
    }
  }, [date, windowDates, nights, reloadKey, Boolean(loadNight)]);

  const current = dataFor(date);
  const analysis = useMemo(() => (current ? analyzeSleepNight(current) : null), [current]);
  const weekNights = windowDates.map((d) => summarizeWeekNight(d, dataFor(d)));

  const canNext = addDays(date, 1) <= latest;
  const go = (delta: number) => {
    const next = addDays(date, delta);
    if (next <= latest) onChangeNight(next);
  };

  return (
    <section className="sa-screen" data-testid="sleep-analysis-screen" aria-labelledby={titleId}>
      <header className="sa-header">
        <button type="button" className="sa-back" onClick={onBack} aria-label="Back" data-testid="sa-back">
          <Icon name="chevronLeft" size={24} />
        </button>
        <h1 className="sa-title" id={titleId}>Sleep</h1>
      </header>

      <div className="sa-selector" data-testid="sa-selector">
        <button type="button" className="sa-arrow" onClick={() => go(-1)} aria-label="Previous night" data-testid="sa-prev">
          <Chevron dir="left" />
        </button>
        <span className="sa-selector-label" aria-live="polite" data-testid="sa-night-label">{nightLabel(date, latest)}</span>
        <button type="button" className="sa-arrow" onClick={() => go(1)} disabled={!canNext} aria-label="Next night" data-testid="sa-next">
          <Chevron dir="right" />
        </button>
      </div>

      {!analysis ? (
        <div className="sa-card sa-state" aria-busy="true" data-testid="sa-loading">
          <p className="sa-state-text">Loading sleep…</p>
        </div>
      ) : analysis.kind === "not_connected" ? (
        <div className="sa-card sa-state" data-testid="sa-not-connected">
          <h2 className="sa-state-title">See how you sleep</h2>
          <p className="sa-state-text">Your sleep stages and the heart rate that goes with them come from Apple Health.</p>
          <button type="button" className="sa-cta" onClick={() => onConnectHealth?.()} data-testid="sa-connect">
            Connect Apple Health
          </button>
        </div>
      ) : analysis.kind === "unavailable" ? (
        <div className="sa-card sa-state" data-testid="sa-unavailable">
          <p className="sa-state-text">Sleep stages aren’t available from Apple Health on this device.</p>
        </div>
      ) : analysis.kind === "no_sleep" ? (
        <div className="sa-card sa-state" data-testid="sa-no-sleep">
          <p className="sa-state-text">No sleep recorded for this night.</p>
        </div>
      ) : (
        <>
          <SummaryRow a={analysis} />
          <section className="sa-card sa-hero" aria-label="Sleep stages and heart rate">
            <HeroChart key={date} analysis={analysis} />
          </section>
          <HeartByStageCard a={analysis} />
          <StageBreakdownCard a={analysis} />
        </>
      )}

      {analysis && analysis.kind !== "not_connected" ? <WeekCard nights={weekNights} selected={date} onPick={onChangeNight} /> : null}
    </section>
  );
}

/** The Sleep page as Today pushes it: the same full-screen layer, 56px header
 *  and slide-in as Log weight. Render it on <body> (the Today pager uses CSS
 *  containment, which would otherwise pin a fixed layer to the page). Escape
 *  goes back; the app behind it is inert while it is open. */
export function SleepAnalysisPage(props: SleepAnalysisScreenProps) {
  const { onBack } = props;
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onBack]);

  useEffect(() => {
    const app = document.getElementById("root");
    if (!app) return undefined;
    const hadInert = app.hasAttribute("inert");
    const hadHidden = app.getAttribute("aria-hidden");
    app.setAttribute("inert", "");
    app.setAttribute("aria-hidden", "true");
    return () => {
      if (!hadInert) app.removeAttribute("inert");
      if (hadHidden == null) app.removeAttribute("aria-hidden");
      else app.setAttribute("aria-hidden", hadHidden);
    };
  }, []);

  return (
    <div className="sa-page" data-testid="sleep-analysis-page">
      <SleepAnalysisScreen {...props} />
    </div>
  );
}
