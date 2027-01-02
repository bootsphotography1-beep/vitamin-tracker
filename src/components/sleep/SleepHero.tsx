import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { useT } from "../../i18n";
import { createHapticTicker } from "../../lib/haptics";
import {
  SLEEP_LANE_ORDER,
  SLEEP_STAGE_NAMES,
  clockLabel,
  createTimeScale,
  describeSleepNight,
  formatBpm,
  formatDurationMs,
  formatPercent,
  formatReading,
  nightShare,
  readingAt,
  sleepEffectiveness,
  stageAt,
  type ReadySleepAnalysis,
  type SleepSegmentStage,
} from "../../lib/sleepAnalysis";
import { chartScrubProps } from "../motion/chartScrub";
import { Icon } from "../ui/Icon";
import { StepUnder } from "../dither/StepUnder";
import { BAR_ROW, HR_HEIGHT, HeartDrawing, HourAxis, LaneBars, hrY } from "./SleepNightChart";

/** The Sleep page's hero pane: stages in glass lanes with the heart beneath, and one scrub line across both. */

/** Room kept right of the plot for the bpm labels. */
const GUTTER = 30;
/** Bars start just inside the lane's rounded edge. */
const INSET = 6;
const FALLBACK_WIDTH = 320;
const KEY_STEP_MS = 5 * 60_000;
const KEY_BIG_STEP_MS = 30 * 60_000;
/** A finger this far sideways is scrubbing, not starting a scroll. */
const DRAG_PX = 6;

function useElementWidth(): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    // clientWidth ignores the page's push-in transform.
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** "7h 12m" that never wraps between its two halves. */
const unbroken = (ms: number) => formatDurationMs(ms).replace(" ", "\u00a0");

function Effectiveness({ a }: { a: ReadySleepAnalysis }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const whyId = useId();
  const { percent, rating } = sleepEffectiveness(a);
  const word = rating === "good" ? t.ctx("sleep effectiveness", "Good") : rating === "fair" ? t.ctx("sleep effectiveness", "Fair") : t.ctx("sleep effectiveness", "Low");
  const values = { asleep: unbroken(a.asleepMs), inBed: unbroken(a.inBedMs) };
  return (
    <>
      <div className="sa-title-row">
        <h2 className="sa-hero-title">{t("Sleep stages")}</h2>
        <button type="button" className="sa-badge" data-testid="sa-badge" aria-expanded={open} aria-controls={whyId} onClick={() => setOpen(!open)}>
          <span className="sa-ring" style={{ ["--p" as string]: percent }} aria-hidden="true" />
          <span className="sa-badge-text">
            <small>{t("Effectiveness")}</small>
            <span><b>{percent}%</b> {word}</span>
          </span>
          <span className="sa-badge-chevron" aria-hidden="true"><Icon name="chevronDown" size={16} /></span>
        </button>
      </div>
      <div id={whyId} className={`sa-why${open ? " is-open" : ""}`} data-testid="sa-why" {...(open ? {} : { inert: "" })}>
        <div>
          <div className="sa-why-card">
            <h3>{t("Sleep effectiveness")}</h3>
            <p>
              {a.inBedSource === "record"
                ? t("{asleep} asleep of {inBed} in bed.", values)
                : t("{asleep} asleep of {inBed} from first to last sleep stage. Apple Health has no In Bed record for this night.", values)}
            </p>
            <p>{t("Good is 85% or more, Fair 75–84%, Low under 75%.")}</p>
          </div>
        </div>
      </div>
    </>
  );
}

export function SleepHero({ a, onFullNight }: { a: ReadySleepAnalysis; onFullNight: () => void }) {
  const t = useT();
  const [surfaceRef, width] = useElementWidth();
  const describedBy = useId();
  const [scrub, setScrub] = useState<number | null>(null);
  const press = useRef<{ x: number; y: number; scrubbing: boolean } | null>(null);
  const haptic = useRef(createHapticTicker());

  const hr = a.heartRate;
  const state = a.heartRateState;
  // No reading is coming: the area says why, with no empty chart behind the words.
  const noHr = state === "none" || state === "denied";
  const scale = useMemo(() => createTimeScale(a.startMs, a.endMs, INSET, width - GUTTER), [a.startMs, a.endMs, width]);
  const reading = readingAt(a, scrub ?? hr?.lowest?.ms ?? (a.startMs + a.endMs) / 2);
  const x = scale.x(reading.ms);
  const dotY = hr && reading.bpm !== null ? hrY(hr)(reading.bpm) : null;

  // A source that never staged the night gets one lane for its sleep, not four empty ones.
  const staged = a.stageMs.rem + a.stageMs.core + a.stageMs.deep > 0;
  const lanes: SleepSegmentStage[] = staged
    ? [...SLEEP_LANE_ORDER, ...(a.unspecifiedMs > 0 ? (["unspecified"] as const) : [])]
    : [...(a.stageMs.awake > 0 ? (["awake"] as const) : []), "unspecified"];
  const stageName = (stage: SleepSegmentStage) =>
    stage !== "unspecified" ? SLEEP_STAGE_NAMES[stage] : staged ? t("Unstaged") : t("Asleep");
  const tracked = a.asleepMs + a.stageMs.awake;

  const moveTo = (ms: number) => {
    const next = readingAt(a, ms);
    setScrub(next.ms);
    const stage = stageAt(a.segments, next.ms);
    if (stage !== reading.stage) haptic.current.tick();
  };
  const fromPointer = (event: PointerEvent<HTMLDivElement>) => moveTo(scale.msAt(event.clientX - event.currentTarget.getBoundingClientRect().left));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    press.current = { x: event.clientX, y: event.clientY, scrubbing: event.pointerType === "mouse" };
    haptic.current.reset();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* capture is best effort */
    }
    // A finger may be starting a scroll: the line waits for a sideways drag or a tap.
    if (press.current.scrubbing) fromPointer(event);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (p && !p.scrubbing) {
      const dx = Math.abs(event.clientX - p.x);
      p.scrubbing = dx >= DRAG_PX && dx >= Math.abs(event.clientY - p.y);
    }
    if (p?.scrubbing || (!p && event.pointerType === "mouse")) fromPointer(event);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (p && !p.scrubbing && Math.hypot(event.clientX - p.x, event.clientY - p.y) < DRAG_PX) fromPointer(event);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey || event.key === "PageUp" || event.key === "PageDown" ? KEY_BIG_STEP_MS : KEY_STEP_MS;
    let next: number;
    if (event.key === "ArrowRight" || event.key === "ArrowUp" || event.key === "PageUp") next = reading.ms + step;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown" || event.key === "PageDown") next = reading.ms - step;
    else if (event.key === "Home") next = a.startMs;
    else if (event.key === "End") next = a.endMs;
    else return;
    event.preventDefault();
    moveTo(next);
  };

  return (
    <section className="sa-pane sa-hero" data-testid="sa-hero" aria-label={t("Sleep stages")}>
      <Effectiveness a={a} />
      {staged ? null : <p className="sa-note" data-testid="sa-unstaged-note">{t("Your sleep source didn’t report stages for this night.")}</p>}

      <div className="sa-readout" data-testid="sa-readout">
        <span>
          <small>{t("Time")}</small>
          <b data-testid="sa-readout-time">{clockLabel(reading.ms)}</b>
        </span>
        <span>
          <small>{t("Stage")}</small>
          <b data-testid="sa-readout-stage">
            {reading.stage ? <><i className={`sa-dot is-${reading.stage}`} aria-hidden="true" />{stageName(reading.stage)}</> : "–"}
          </b>
        </span>
        <span>
          <small>{t("Heart rate")}</small>
          <b data-testid="sa-readout-bpm">{reading.bpm === null ? "–" : formatBpm(reading.bpm)}</b>
        </span>
      </div>

      <div className="sa-surface" ref={surfaceRef}>
        {lanes.map((stage) => {
          const ms = stage === "unspecified" ? a.unspecifiedMs : a.stageMs[stage];
          const share = stage === "unspecified" ? (tracked > 0 ? ms / tracked : 0) : nightShare(a, stage);
          const avg = stage === "unspecified" ? (staged ? null : hr?.asleepAvg ?? null) : hr?.byStage[stage].avg ?? null;
          return (
            <div key={stage} className={`sa-lane${reading.stage === stage ? " is-on" : ""}`} data-testid={`sa-lane-${stage}`}>
              <div className="sa-lane-head">
                <span><b>{stageName(stage)}</b> {formatDurationMs(ms)} · {formatPercent(share)}</span>
                {noHr || (stage === "unspecified" && staged) ? null : (
                  <span>{avg === null ? "–" : t("avg {bpm}", { bpm: formatBpm(avg) })}</span>
                )}
              </div>
              <svg className="sa-svg sa-bars" width={width - GUTTER} height={BAR_ROW} aria-hidden="true" focusable="false">
                <LaneBars segments={a.segments} stage={stage} scale={scale} />
              </svg>
              <svg className="sa-svg sa-over" width={width - GUTTER} height={BAR_ROW} aria-hidden="true" focusable="false">
                <line className="sa-scrub-line" x1={x} x2={x} y1={-1} y2={BAR_ROW + 1} />
              </svg>
            </div>
          );
        })}

        <div className="sa-hr-area" data-testid="sa-hr-card" aria-busy={state === "pending" || undefined}>
          <div className="sa-hr-head">
            <h2 className="sa-hero-title">{t("Heart rate through stages")}</h2>
            {noHr ? null : <span className="sa-unit">{t("bpm")}</span>}
          </div>
          <div className="sa-hr-plot">
            {hr ? <StepUnder runs={hr.runs.map((run) => run.map((p) => ({ x: scale.x(p.ms), y: hrY(hr)(p.bpm) })))} bottom={HR_HEIGHT - 6} color="var(--sa-hr)" /> : null}
            <svg className="sa-svg" width={width} height={HR_HEIGHT} aria-hidden="true" focusable="false">
              <HeartDrawing hr={hr} segments={a.segments} scale={scale} width={width} grid={!noHr} />
              {noHr ? null : <line className="sa-scrub-line" x1={x} x2={x} y1={0} y2={HR_HEIGHT} />}
              {dotY !== null && reading.sampleMs !== null ? <circle className="sa-scrub-dot" cx={scale.x(reading.sampleMs)} cy={dotY} r={5} /> : null}
            </svg>
            {state === "none" ? (
              <p className="sa-hr-note" data-testid="sa-no-hr-note">{t("Heart rate during sleep needs an Apple Watch worn to bed.")}</p>
            ) : state === "denied" ? (
              <p className="sa-hr-note" data-testid="sa-hr-denied-note">{t("Heart rate isn’t shared with Mike. You can allow it in Apple Health settings.")}</p>
            ) : null}
          </div>
        </div>

        <div
          {...chartScrubProps<HTMLDivElement>(true, { onPointerDown })}
          className="sa-scrub"
          data-testid="sa-surface"
          role="slider"
          tabIndex={0}
          aria-label={t("Time of night")}
          aria-orientation="horizontal"
          aria-valuemin={a.startMs}
          aria-valuemax={a.endMs}
          aria-valuenow={reading.ms}
          aria-valuetext={formatReading(reading)}
          aria-describedby={describedBy}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { press.current = null; }}
          onKeyDown={onKeyDown}
        />
      </div>
      <HourAxis scale={scale} width={width} />
      <span id={describedBy} className="sa-sr">{describeSleepNight(a)}</span>

      <div className="sa-foot">
        <p className="sa-caption">{t("Drag across the night")}</p>
        <button type="button" className="sa-link" data-testid="sa-full-night" onClick={onFullNight}>
          {t("Full night")} <Icon name="chevronRight" size={16} />
        </button>
      </div>
    </section>
  );
}
