import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useT } from "../i18n";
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
  hourLabel,
  hourTicks,
  nightLabel,
  shortWeekday,
  stageShare,
  summarizeWeekNight,
  todayKey,
  weekDates,
  weekWindowEnd,
  type ReadySleepAnalysis,
  type SleepNightData,
  type SleepStageKey,
  type WeekNight,
} from "../lib/sleepAnalysis";
import { SleepLandscape } from "./SleepLandscape";
import { Icon } from "./ui/Icon";
import "../styles/sleep-analysis.css";

/** The Sleep page: a night's stage card (which opens the full landscape night)
 *  plus heart rate by stage, the breakdown and the last seven nights (owner
 *  request 2026-12-05). Standalone and presentational: it never makes a native
 *  call itself. The caller supplies the night(s) either as data (`nights`,
 *  keyed by day) or through `loadNight(date)`.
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
  /** Loads one night; called for the selected night, then the 7-night window.
   *  It may report the night early (stages in, heart rate still coming). */
  loadNight?: (date: string, onPartial?: (data: SleepNightData) => void) => Promise<SleepNightData>;
  /** A night already in memory, shown at once while `loadNight` refreshes it. */
  peekNight?: (date: string) => SleepNightData | undefined;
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

/* ── Stages card ──────────────────────────────────────────────────────────── */

const CHART_HEIGHT = 150;
const FALLBACK_WIDTH = 320;
const PAD_LEFT = 44;
const PAD_TOP = 6;
const PAD_BOTTOM = 22;
const UNSTAGED_STRIP = 6;

function useElementWidth(): [RefObject<HTMLSpanElement>, number] {
  const ref = useRef<HTMLSpanElement>(null);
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

function LandscapeGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" focusable="false">
      <rect x="2.5" y="4.5" width="11" height="7" rx="1.6" />
      <path d="M5 2.5h6M8 13.5v0" />
    </svg>
  );
}

/** The portrait hero: stages only, one button, no heart-rate line or scrub. The
 *  whole card opens the landscape "Full night" view. */
function StagesCard({ analysis, onOpen }: { analysis: ReadySleepAnalysis; onOpen: () => void }) {
  const t = useT();
  const [surfaceRef, width] = useElementWidth();
  const describedBy = useId();

  const plotLeft = PAD_LEFT;
  const plotRight = Math.max(plotLeft + 40, width - 10);
  const plotTop = PAD_TOP;
  const plotBottom = CHART_HEIGHT - PAD_BOTTOM;
  const lanesBottom = plotBottom - UNSTAGED_STRIP;
  const laneH = (lanesBottom - plotTop) / SLEEP_LANE_ORDER.length;
  const barH = Math.round(laneH * 0.6);

  const scale = useMemo(
    () => createTimeScale(analysis.startMs, analysis.endMs, plotLeft, plotRight),
    [analysis.startMs, analysis.endMs, plotLeft, plotRight],
  );
  const ticks = useMemo(
    () => hourTicks(analysis.startMs, analysis.endMs, plotRight - plotLeft > 260 ? 6 : 4),
    [analysis.startMs, analysis.endMs, plotLeft, plotRight],
  );
  const laneCenter = (stage: SleepStageKey): number => plotTop + SLEEP_LANE_ORDER.indexOf(stage) * laneH + laneH / 2;

  return (
    <button
      type="button"
      className="sa-card sa-stages"
      data-testid="sa-stages-button"
      aria-label={t("Sleep stages. Open the full night view.")}
      aria-describedby={describedBy}
      onClick={onOpen}
    >
      <span className="sa-stages-top">
        <b className="sa-stages-title">{t("Stages")}</b>
        <span className="sa-expand">
          {t("Full night")} <LandscapeGlyph />
        </span>
      </span>
      <span className="sa-hyp" ref={surfaceRef}>
        <svg className="sa-svg" width={width} height={CHART_HEIGHT} viewBox={`0 0 ${width} ${CHART_HEIGHT}`} aria-hidden="true" focusable="false">
          {SLEEP_LANE_ORDER.map((stage, i) => (
            <g key={stage}>
              <rect className="sa-lane" x={plotLeft} y={plotTop + i * laneH + 1} width={plotRight - plotLeft} height={laneH - 2} rx={4} />
              <text className="sa-lane-label" x={plotLeft - 8} y={laneCenter(stage) + 3.5} textAnchor="end">
                {t(SLEEP_STAGE_NAMES[stage])}
              </text>
            </g>
          ))}
          {ticks.map((ms) => (
            <g key={ms}>
              <line className="sa-grid" x1={scale.x(ms)} x2={scale.x(ms)} y1={plotTop} y2={plotBottom} />
              <text className="sa-axis-label" x={scale.x(ms)} y={CHART_HEIGHT - 6} textAnchor="middle">
                {hourLabel(ms)}
              </text>
            </g>
          ))}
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
        </svg>
      </span>
      <span className="sa-stage-legend" aria-hidden="true">
        {SLEEP_LIST_ORDER.map((key) => (
          <span key={key} className="sa-stage-legend-item" data-stage={key}>
            <span className="sa-stage-legend-name">
              <i className={`sa-stage-dot is-${key}`} />
              {t(SLEEP_STAGE_NAMES[key])}
            </span>
            <b>{formatDurationMs(analysis.stageMs[key])}</b>
          </span>
        ))}
      </span>
      <span id={describedBy} className="sa-sr">
        {describeSleepNight(analysis)}
      </span>
    </button>
  );
}

/* ── Cards ────────────────────────────────────────────────────────────────── */

function SummaryRow({ a }: { a: ReadySleepAnalysis }) {
  const t = useT();
  return (
    <div className="sa-summary" data-testid="sa-summary">
      <div className="sa-card sa-stat">
        <span className="sa-stat-label">{t("Asleep")}</span>
        <strong className="sa-stat-value" data-testid="sa-asleep">{formatDurationMs(a.asleepMs)}</strong>
      </div>
      <div className="sa-card sa-stat">
        <span className="sa-stat-label">{t("In bed")}</span>
        <strong className="sa-stat-value" data-testid="sa-in-bed">{formatDurationMs(a.inBedMs)}</strong>
        <span className="sa-stat-sub" data-testid="sa-efficiency">{t("{percent} efficient", { percent: formatPercent(a.efficiency) })}</span>
      </div>
      <div className="sa-card sa-stat is-wide">
        <span className="sa-stat-label">{t("Bed–Wake")}</span>
        <strong className="sa-stat-value is-time" data-testid="sa-bed-wake">
          {clockLabel(a.startMs)} – {clockLabel(a.endMs)}
        </strong>
      </div>
    </div>
  );
}

function HeartByStageCard({ a }: { a: ReadySleepAnalysis }) {
  const t = useT();
  const hr = a.heartRate;
  // While it is being read the card holds its place, so nothing below it moves when the numbers land.
  const pending = a.heartRateState === "pending";
  if (!hr && !pending) return null;
  const avgs = SLEEP_LIST_ORDER.map((k) => hr?.byStage[k].avg ?? null).filter((v): v is number => v !== null);
  const top = Math.max(1, ...avgs);
  return (
    <section className="sa-card sa-block" data-testid="sa-hr-card" aria-labelledby="sa-hr-title" aria-busy={pending || undefined}>
      <h2 className="sa-block-title" id="sa-hr-title">{t("Heart rate × stage")}</h2>
      <ul className="sa-rows">
        {SLEEP_LIST_ORDER.map((k) => {
          const avg = hr?.byStage[k].avg ?? null;
          return (
            <li key={k} className="sa-row" data-stage={k}>
              <span className="sa-row-name">{t(SLEEP_STAGE_NAMES[k])}</span>
              <span className="sa-track" aria-hidden="true">
                {avg !== null ? <i className={`sa-fill is-${k}`} style={{ width: `${Math.max(2, (avg / top) * 100)}%` }} /> : null}
              </span>
              <strong className="sa-row-value">{avg !== null ? formatBpm(avg) : "—"}</strong>
            </li>
          );
        })}
      </ul>
      <dl className="sa-facts">
        {!hr ? [t("Lowest"), t("Average while asleep"), t("Resting heart rate (Apple Health)")].map((name) => (
          <div className="sa-fact" key={name}>
            <dt>{name}</dt>
            <dd>—</dd>
          </div>
        )) : null}
        {hr?.lowest ? (
          <div className="sa-fact" data-testid="sa-lowest">
            <dt>{t("Lowest")}</dt>
            <dd>
              {hr.lowest.stage && hr.lowest.stage !== "unspecified"
                ? t("{bpm} at {time} ({stage})", { bpm: formatBpm(hr.lowest.bpm), time: clockLabel(hr.lowest.ms), stage: t(SLEEP_STAGE_NAMES[hr.lowest.stage]) })
                : t("{bpm} at {time}", { bpm: formatBpm(hr.lowest.bpm), time: clockLabel(hr.lowest.ms) })}
            </dd>
          </div>
        ) : null}
        {hr && hr.asleepAvg !== null ? (
          <div className="sa-fact" data-testid="sa-asleep-avg">
            <dt>{t("Average while asleep")}</dt>
            <dd>{formatBpm(hr.asleepAvg)}</dd>
          </div>
        ) : null}
        {hr && hr.restingBpm !== null ? (
          <div className="sa-fact" data-testid="sa-resting">
            <dt>{t("Resting heart rate (Apple Health)")}</dt>
            <dd>{formatBpm(hr.restingBpm)}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

function StageBreakdownCard({ a }: { a: ReadySleepAnalysis }) {
  const t = useT();
  return (
    <section className="sa-card sa-block" data-testid="sa-breakdown" aria-labelledby="sa-breakdown-title">
      <h2 className="sa-block-title" id="sa-breakdown-title">{t("Stage breakdown")}</h2>
      <ul className="sa-rows is-breakdown">
        {SLEEP_LIST_ORDER.map((k) => {
          const share = stageShare(a, k);
          return (
            <li key={k} className="sa-row" data-stage={k}>
              <span className="sa-row-name">
                <i className={`sa-swatch is-${k}`} aria-hidden="true" />
                {t(SLEEP_STAGE_NAMES[k])}
              </span>
              <span className="sa-row-main">
                <span className="sa-row-meta">
                  <strong>{formatDurationMs(a.stageMs[k])}</strong>
                  <span>{k === "awake" ? t("{percent} of time in bed", { percent: formatPercent(share) }) : t("{percent} of sleep", { percent: formatPercent(share) })}</span>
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
              {t("Unstaged")}
            </span>
            <span className="sa-row-main">
              <span className="sa-row-meta">
                <strong>{formatDurationMs(a.unspecifiedMs)}</strong>
                <span>{t("{percent} of sleep", { percent: formatPercent(a.unspecifiedMs / a.asleepMs) })}</span>
              </span>
            </span>
          </li>
        ) : null}
      </ul>
      <div className="sa-counts">
        <div className="sa-count" data-testid="sa-rem-cycles">
          <strong>{a.remCycles}</strong>
          <span>{t("{count, plural, one {REM cycle} other {REM cycles}}", { count: a.remCycles })}</span>
        </div>
        <div className="sa-count" data-testid="sa-awakenings">
          <strong>{a.awakenings}</strong>
          <span>{t("{count, plural, one {awakening} other {awakenings}}", { count: a.awakenings })}</span>
        </div>
      </div>
    </section>
  );
}

function WeekCard({ nights, selected, onPick }: { nights: WeekNight[]; selected: string; onPick: (date: string) => void }) {
  const t = useT();
  const maxAsleep = Math.max(6 * 3_600_000, ...nights.map((n) => n.asleepMs));
  const bpms = nights.map((n) => n.avgBpm).filter((v): v is number => v !== null);
  const axis = bpms.length > 0 ? bpmAxis(Math.min(...bpms), Math.max(...bpms)) : null;
  return (
    <section className="sa-card sa-block" data-testid="sa-week" aria-labelledby="sa-week-title">
      <h2 className="sa-block-title" id="sa-week-title">{t("Last 7 nights")}</h2>
      <div className="sa-week">
        {nights.map((n) => {
          const day = shortWeekday(n.date);
          const label =
            n.state === "ready"
              ? n.avgBpm !== null
                ? t("{day} {date}, asleep {duration}, average sleeping heart rate {bpm}", { day, date: n.date, duration: formatDurationMs(n.asleepMs), bpm: formatBpm(n.avgBpm) })
                : t("{day} {date}, asleep {duration}", { day, date: n.date, duration: formatDurationMs(n.asleepMs) })
              : n.state === "loading"
                ? t("{day} {date}, loading", { day, date: n.date })
                : t("{day} {date}, no sleep recorded", { day, date: n.date });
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
        <span className="sa-legend-bar" /> {t("Time asleep")} <span className="sa-legend-dot" /> {t("Average sleeping heart rate")}
      </p>
    </section>
  );
}

/** The heart-rate note and card. When the read lands, the space they held eases to its final height. */
function HeartRateSlot({ a }: { a: ReadySleepAnalysis }) {
  const t = useT();
  const slot = useRef<HTMLDivElement>(null);
  const held = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = slot.current;
    if (!el) return;
    const height = el.getBoundingClientRect().height;
    const from = held.current;
    held.current = a.heartRateState === "pending" ? height : null;
    if (from === null || a.heartRateState === "pending" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    el.animate?.(
      [{ height: `${from}px`, overflow: "hidden", opacity: 0.55 }, { height: `${height}px`, overflow: "hidden", opacity: 1 }],
      { duration: 260, easing: "cubic-bezier(0.65, 0, 0.35, 1)" },
    );
  }, [a]);
  return (
    <div className="sa-hr-slot" ref={slot}>
      {a.heartRateState === "none" ? (
        <p className="sa-note" data-testid="sa-no-hr-note">
          {t("Heart rate during sleep needs an Apple Watch worn to bed.")}
        </p>
      ) : null}
      {a.heartRateState === "denied" ? (
        <p className="sa-note" data-testid="sa-hr-denied-note">
          {t("Heart rate isn’t shared with Mike. You can allow it in Apple Health settings.")}
        </p>
      ) : null}
      <HeartByStageCard a={a} />
    </div>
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

export function SleepAnalysisScreen({ date, onBack, onChangeNight, onConnectHealth, loadNight, peekNight, nights, today, reloadKey }: SleepAnalysisScreenProps) {
  const t = useT();
  const titleId = useId();
  const latest = today ?? todayKey();
  const [fullNight, setFullNight] = useState(false);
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

  const dataFor = (d: string): SleepNightData | undefined => nights?.[d] ?? loaded[d] ?? peekNight?.(d);
  const current = dataFor(date);
  const shown = Boolean(current);

  useEffect(() => {
    const load = loaderRef.current;
    if (!load) return;
    // The night on screen first; the rest of its week once it has something to show.
    for (const d of shown ? [date, ...windowDates] : [date]) {
      if (nights?.[d] || requested.current.has(d)) continue;
      requested.current.add(d);
      const issued = requested.current;
      const put = (result: SleepNightData) => {
        if (alive.current && requested.current === issued) setLoaded((prev) => ({ ...prev, [d]: result }));
      };
      void load(d, put)
        .catch((): SleepNightData => UNAVAILABLE)
        .then(put);
    }
  }, [date, windowDates, shown, nights, reloadKey, Boolean(loadNight)]);

  const analysis = useMemo(() => (current ? analyzeSleepNight(current) : null), [current]);
  const weekNights = windowDates.map((d) => summarizeWeekNight(d, dataFor(d)));
  // What appears after "Loading sleep…" fades in; a night already in memory is simply there.
  const waited = useRef(false);
  if (!analysis) waited.current = true;

  const canNext = addDays(date, 1) <= latest;
  const go = (delta: number) => {
    const next = addDays(date, delta);
    if (next <= latest) onChangeNight(next);
  };

  return (
    <section className={`sa-screen${waited.current ? " is-arriving" : ""}`} data-testid="sleep-analysis-screen" aria-labelledby={titleId}>
      <header className="sa-header">
        <button type="button" className="sa-back" onClick={onBack} aria-label={t("Back")} data-testid="sa-back">
          <Icon name="chevronLeft" size={24} />
        </button>
        <h1 className="sa-title" id={titleId}>{t("Sleep")}</h1>
      </header>

      <div className="sa-selector" data-testid="sa-selector">
        <button type="button" className="sa-arrow" onClick={() => go(-1)} aria-label={t("Previous night")} data-testid="sa-prev">
          <Chevron dir="left" />
        </button>
        <span className="sa-selector-label" aria-live="polite" data-testid="sa-night-label">{nightLabel(date, latest)}</span>
        <button type="button" className="sa-arrow" onClick={() => go(1)} disabled={!canNext} aria-label={t("Next night")} data-testid="sa-next">
          <Chevron dir="right" />
        </button>
      </div>

      {!analysis ? (
        <div className="sa-card sa-state" aria-busy="true" data-testid="sa-loading">
          <p className="sa-state-text">{t("Loading sleep…")}</p>
        </div>
      ) : analysis.kind === "not_connected" ? (
        <div className="sa-card sa-state" data-testid="sa-not-connected">
          <h2 className="sa-state-title">{t("See how you sleep")}</h2>
          <p className="sa-state-text">{t("Your sleep stages and the heart rate that goes with them come from Apple Health.")}</p>
          <button type="button" className="sa-cta" onClick={() => onConnectHealth?.()} data-testid="sa-connect">
            {t("Connect Apple Health")}
          </button>
        </div>
      ) : analysis.kind === "unavailable" ? (
        <div className="sa-card sa-state" data-testid="sa-unavailable">
          <p className="sa-state-text">{t("Sleep stages aren’t available from Apple Health right now.")}</p>
        </div>
      ) : analysis.kind === "no_sleep" ? (
        <div className="sa-card sa-state" data-testid="sa-no-sleep">
          <p className="sa-state-text">{t("No sleep recorded for this night.")}</p>
        </div>
      ) : (
        <>
          <SummaryRow a={analysis} />
          <StagesCard key={date} analysis={analysis} onOpen={() => setFullNight(true)} />
          <HeartRateSlot key={date} a={analysis} />
          <StageBreakdownCard a={analysis} />
        </>
      )}

      {analysis && analysis.kind !== "not_connected" ? <WeekCard nights={weekNights} selected={date} onPick={onChangeNight} /> : null}

      {fullNight && analysis && analysis.kind === "ready" ? (
        <SleepLandscape analysis={analysis} date={date} onClose={() => setFullNight(false)} />
      ) : null}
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
      if (event.key !== "Escape") return;
      // The PushedPage parent would also hear Escape; this page owns it and
      // asks its parent (onBack) to pop so state stays in sync.
      event.preventDefault();
      event.stopPropagation();
      onBack();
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
