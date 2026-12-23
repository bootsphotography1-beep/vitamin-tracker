import { useT } from "../i18n";
import { createHapticTicker } from "../lib/haptics";
import { fitCurves, fitPathData } from "./charts/fitCurve";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  SLEEP_LANE_ORDER,
  SLEEP_LIST_ORDER,
  SLEEP_STAGE_NAMES,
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
  nightDateRange,
  readingAt,
  sleepCycles,
  stageDisplayName,
  stageShare,
  type HeartPoint,
  type ReadySleepAnalysis,
  type SleepStageKey,
} from "../lib/sleepAnalysis";
import {
  hasNativeOrientation,
  isLandscapeLocked,
  isPortraitViewport,
  lockLandscape,
  lockPortrait,
} from "../lib/nativeOrientation";
import "../styles/sleep-landscape.css";
import { chartScrubProps } from "./motion/chartScrub";

/** The landscape "Full night" view (round 10, frame 4): cycle band, four stage
 *  lanes and the heart-rate line on one shared time axis, with one scrub
 *  hairline. On iOS the native plugin rotates the screen; on the web a portrait
 *  viewport turns the box 90° in CSS instead. Closing goes back to portrait. */

export const SLEEP_LANDSCAPE_MOTION = {
  /** The card grows / the canvas fades in. */
  expandMs: 220,
  /** Rows fade in once the viewport is landscape. */
  rowsMs: 160,
  /** Stage bars wipe left to right. */
  barsMs: 400,
  /** The heart-rate line draws. */
  hrMs: 600,
  /** Closing fades the content before the parent unmounts it. */
  closeMs: 160,
  ease: "cubic-bezier(0.2, 0.8, 0.2, 1)",
} as const;

const { expandMs, rowsMs, barsMs, hrMs, closeMs, ease } = SLEEP_LANDSCAPE_MOTION;

const FALLBACK_WIDTH = 734;
const FALLBACK_HEIGHT = 286;
const PAD_LEFT = 52;
const PAD_RIGHT = 34;
const BAND_TOP = 2;
const BAND_H = 18;
const LANE_TOP = 28;
const LANE_H = 30;
const HR_GAP_ABOVE = 12;
const AXIS_BAND = 20;
const KEY_STEP_MS = 5 * 60_000;
const KEY_BIG_STEP_MS = 30 * 60_000;
const SWIPE_CLOSE_PX = 96;

/** Measures the surface's *layout* box, never its transformed screen box.
 *
 *  Under `.is-rotated` the box is turned with `transform: rotate(90deg)`, so
 *  getBoundingClientRect() reports the swapped screen dimensions (285 × 816 on
 *  a 393 × 852 phone) while the element's own CSS layout box is still 816 × 285.
 *  Feeding the swapped pair into the viewBox letterboxed the whole chart into a
 *  strip. clientWidth / clientHeight are untransformed, so they come first; the
 *  rect is only a fallback for environments that report 0 (jsdom). */
function useElementSize(remeasureKey: unknown): [RefObject<HTMLDivElement>, number, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: FALLBACK_WIDTH, height: FALLBACK_HEIGHT });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize((prev) => {
        const width = el.clientWidth || Math.round(rect.width) || prev.width;
        const height = el.clientHeight || Math.round(rect.height) || prev.height;
        return width === prev.width && height === prev.height ? prev : { width, height };
      });
    };
    measure();
    // The rotated box takes its size from the viewport, so re-measure on resize
    // and whenever the rotation itself flips.
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    if (typeof ResizeObserver === "undefined") {
      return () => {
        window.removeEventListener("resize", measure);
        window.removeEventListener("orientationchange", measure);
      };
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      observer.disconnect();
    };
  }, [remeasureKey]);
  return [ref, size.width, size.height];
}

/** Half-width of the heart-rate best-fit curve's local fits. */
const HR_FIT_BANDWIDTH_MS = 30 * 60_000;

function runPath(run: HeartPoint[], x: (ms: number) => number, y: (bpm: number) => number): string {
  return run.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.ms).toFixed(1)} ${y(p.bpm).toFixed(1)}`).join(" ");
}

function fillPath(run: HeartPoint[], x: (ms: number) => number, y: (bpm: number) => number, bottom: number): string {
  const line = runPath(run, x, y);
  const last = run[run.length - 1];
  const first = run[0];
  return `${line} L${x(last.ms).toFixed(1)} ${bottom.toFixed(1)} L${x(first.ms).toFixed(1)} ${bottom.toFixed(1)} Z`;
}


export interface SleepLandscapeProps {
  analysis: ReadySleepAnalysis;
  /** The night's wake-up day, "YYYY-MM-DD". */
  date: string;
  /** Closes the view and returns to the portrait Sleep page. */
  onClose: () => void;
}

export function SleepLandscape({ analysis, date, onClose }: SleepLandscapeProps) {
  const t = useT();
  const chartRef = useRef<HTMLDivElement>(null);
  const describedBy = useId();
  const gradientId = `sl-hr-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const [portrait, setPortrait] = useState(() => isPortraitViewport());
  const [closing, setClosing] = useState(false);
  const [scrubMs, setScrubMs] = useState<number | null>(null);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closeRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<number | null>(null);
  const closingRef = useRef(false);
  const pointerActive = useRef(false);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const wasLandscape = useRef(false);
  /** The scrub's haptic: one rate-limited tick each time the hairline reaches
   *  a new point (a new stage segment or heart-rate sample), reset when the
   *  gesture ends. */
  const scrubTick = useRef<{ ticker: ReturnType<typeof createHapticTicker>; key: string }>({
    ticker: createHapticTicker(),
    key: "",
  });

  // On web there is no plugin: a portrait viewport gets the rotated box.
  const nativeOrientation = hasNativeOrientation();
  const rotated = !nativeOrientation && portrait;

  // Measured after `rotated` and `portrait` are known: flipping either swaps
  // the box's layout dimensions, so the measurement has to start over.
  const [surfaceRef, width, height] = useElementSize(`${rotated}:${portrait}`);

  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    void lockPortrait();
    closeTimer.current = window.setTimeout(() => onCloseRef.current(), closeMs);
  }, []);

  useEffect(() => {
    void lockLandscape();
    closeRef.current?.focus();
    return () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
      if (isLandscapeLocked() && !closingRef.current) {
        void lockPortrait();
      }
    };
  }, []);

  // Turning the phone back to portrait on native closes the view. The CSS
  // fallback never sees landscape dimensions, so it stays open.
  useEffect(() => {
    const update = () => {
      const nowPortrait = isPortraitViewport();
      setPortrait(nowPortrait);
      if (!nowPortrait) wasLandscape.current = true;
      else if (wasLandscape.current && hasNativeOrientation()) requestClose();
    };
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, [requestClose]);

  // Capture phase so the Sleep page and PushedPage behind us never see Escape.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      requestClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [requestClose]);

  const cycles = useMemo(() => sleepCycles(analysis), [analysis]);
  const startMs = analysis.startMs;
  const endMs = analysis.endMs;
  const plotLeft = PAD_LEFT;
  const plotRight = Math.max(plotLeft + 40, width - PAD_RIGHT);
  const lanesBottom = LANE_TOP + SLEEP_LANE_ORDER.length * LANE_H;
  const hrTop = lanesBottom + HR_GAP_ABOVE;
  const hrBottom = Math.max(hrTop + 40, height - AXIS_BAND);
  const hrH = hrBottom - hrTop;

  const scale = useMemo(
    () => createTimeScale(startMs, endMs, plotLeft, plotRight),
    [startMs, endMs, plotLeft, plotRight],
  );
  const ticks = useMemo(() => hourTicks(startMs, endMs, 8), [startMs, endMs]);
  const hr = analysis.heartRate;
  const axis = useMemo(() => (hr ? bpmAxis(hr.minBpm, hr.maxBpm) : null), [hr]);

  const yBpm = (bpm: number): number => {
    if (!axis) return hrTop;
    const top = hrTop + 8;
    const bottom = hrBottom - 8;
    return top + (1 - (bpm - axis.lo) / (axis.hi - axis.lo)) * (bottom - top);
  };
  const laneCenter = (stage: SleepStageKey): number => LANE_TOP + SLEEP_LANE_ORDER.indexOf(stage) * LANE_H + LANE_H / 2;

  const defaultMs = hr?.lowest?.ms ?? startMs;
  const reading = readingAt(analysis, scrubMs ?? defaultMs);
  const active = scrubMs !== null;
  const stage = stageDisplayName(reading.stage);

  const msFromPointer = (clientX: number, clientY: number): number => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return startMs;
    // Rotated 90° clockwise the visual left→right axis runs down the screen, so
    // clientY over the (post-transform) rect height is the fraction along the
    // surface's own layout width — which is what `width` now holds.
    const fraction = rotated
      ? (clientY - rect.top) / Math.max(1, rect.height)
      : (clientX - rect.left) / Math.max(1, rect.width);
    return scale.msAt(fraction * width);
  };

  /** Move the hairline and tick when it reaches a new point of the night. */
  const scrubTo = (ms: number) => {
    setScrubMs(ms);
    const at = readingAt(analysis, ms);
    const segment = analysis.segments.findIndex((s) => ms >= s.startMs && ms < s.endMs);
    const key = `${segment}:${at.sampleMs ?? ""}`;
    const tick = scrubTick.current;
    if (key !== tick.key) {
      tick.key = key;
      tick.ticker.tick();
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pointerActive.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* capture is best effort */
    }
    scrubTick.current.key = "";
    scrubTick.current.ticker.reset();
    scrubTo(msFromPointer(event.clientX, event.clientY));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerActive.current || event.pointerType === "mouse") {
      scrubTo(msFromPointer(event.clientX, event.clientY));
    }
  };
  const onPointerUp = () => {
    pointerActive.current = false;
    scrubTick.current.key = "";
    scrubTick.current.ticker.reset();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const base = scrubMs ?? startMs;
    const step = event.shiftKey || event.key === "PageUp" || event.key === "PageDown" ? KEY_BIG_STEP_MS : KEY_STEP_MS;
    let next: number | undefined;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
      case "PageUp":
        next = Math.min(endMs, base + step);
        break;
      case "ArrowLeft":
      case "ArrowDown":
      case "PageDown":
        next = Math.max(startMs, base - step);
        break;
      case "Home":
        next = startMs;
        break;
      case "End":
        next = endMs;
        break;
      default:
        return;
    }
    event.preventDefault();
    scrubTo(next);
  };

  const onBoxPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('[data-testid="sl-surface"]') || target.closest("button")) return;
    swipeRef.current = { x: event.clientX, y: event.clientY };
  };
  const onBoxPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    // In the CSS-rotated frame the visual "down" direction is screen-left.
    const visualDy = rotated ? -dx : dy;
    const visualDx = rotated ? dy : dx;
    if (visualDy > SWIPE_CLOSE_PX && Math.abs(visualDy) > Math.abs(visualDx) * 1.5) requestClose();
  };

  const hairX = scale.x(reading.ms);
  const dot = reading.sampleMs != null && reading.bpm != null
    ? { x: scale.x(reading.sampleMs), y: yBpm(reading.bpm) }
    : { x: hairX, y: reading.stage && reading.stage !== "unspecified" ? laneCenter(reading.stage) : lanesBottom };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className={`sl-overlay${rotated ? " is-rotated" : ""}${closing ? " is-closing" : ""}`}
      data-testid="sl-landscape"
      data-rotated={rotated ? "true" : "false"}
      data-closing={closing ? "true" : "false"}
      style={{
        ["--sl-expand-ms" as string]: `${expandMs}ms`,
        ["--sl-rows-ms" as string]: `${rowsMs}ms`,
        ["--sl-bars-ms" as string]: `${barsMs}ms`,
        ["--sl-hr-ms" as string]: `${hrMs}ms`,
        ["--sl-close-ms" as string]: `${closeMs}ms`,
        ["--sl-ease" as string]: ease,
      }}
      onPointerDown={onBoxPointerDown}
      onPointerUp={onBoxPointerUp}
      onPointerCancel={() => (swipeRef.current = null)}
      role="dialog"
      aria-modal="true"
      aria-label={t("Full night sleep view")}
    >
      <div className="sl-box">
        <div className="sl-head">
          <div className="sl-titles">
            <b className="sl-title" data-testid="sl-title">
              {t("{range} · {duration} asleep", { range: nightDateRange(date), duration: formatDurationMs(analysis.asleepMs) })}
            </b>
            <span className="sl-subtitle" data-testid="sl-subtitle">
              {t("{start} – {end} · {percent} efficient · {count, plural, one {# cycle} other {# cycles}}", { start: clockLabel(startMs), end: clockLabel(endMs), percent: formatPercent(analysis.efficiency), count: cycles.length })}
            </span>
          </div>
          <div className="sl-readout" data-testid="sl-readout" data-active={active ? "true" : "false"}>
            <span className="sl-readout-time">{clockLabel(reading.ms)}</span>
            <i className={`sl-swatch is-${reading.stage ?? "unspecified"}`} aria-hidden="true" />
            <span className="sl-readout-stage">{stage == null ? "—" : t(stage)}</span>
            <span className={`sl-readout-hr${reading.bpm === null ? " is-empty" : ""}`}>
              ♥ {reading.bpm !== null ? t("{count} bpm", { count: Math.round(reading.bpm) }) : "—"}
            </span>
          </div>
          <button type="button" ref={closeRef} className="sl-close" aria-label={t("Close full night view")} data-testid="sl-close" onClick={requestClose}>
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        <div className="sl-chart" ref={chartRef}>
          <div
            ref={surfaceRef}
            className="sl-surface"
            data-testid="sl-surface"
            role="slider"
            tabIndex={0}
            aria-label={t("Full night timeline")}
            aria-orientation="horizontal"
            aria-valuemin={startMs}
            aria-valuemax={endMs}
            aria-valuenow={Math.round(reading.ms)}
            aria-valuetext={formatReading(reading)}
            aria-describedby={describedBy}
            {...chartScrubProps(true, { onPointerDown })}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
          >
            <svg className="sl-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" className="sl-hr-fill-top" />
                  <stop offset="1" className="sl-hr-fill-bottom" />
                </linearGradient>
              </defs>

              {/* Sleep cycles: one pill per REM-ended cycle. */}
              <g className="sl-cycles" data-testid="sl-cycles">
                <text className="sl-band-label" x={plotLeft - 8} y={BAND_TOP + 12} textAnchor="end">
                  {t("Cycles")}
                </text>
                {cycles.map((cycle) => {
                  const x = scale.x(cycle.startMs) + 1;
                  const w = Math.max(2, scale.x(cycle.endMs) - x - 1);
                  return (
                    <g key={cycle.index} data-testid={`sl-cycle-${cycle.index}`}>
                      <rect className={`sl-cycle${cycle.index % 2 === 0 ? " is-even" : " is-odd"}`} x={x} y={BAND_TOP} width={w} height={BAND_H} rx={5} />
                      <text className="sl-cycle-label" x={x + w / 2} y={BAND_TOP + 12.5} textAnchor="middle">
                        {t("Cycle {count}", { count: cycle.index })}
                      </text>
                    </g>
                  );
                })}
              </g>

              {/* Stage lanes: vertical transitions, bars wiping in. */}
              <g className="sl-rows" data-testid="sl-stages">
                {SLEEP_LANE_ORDER.map((key, i) => (
                  <g key={key}>
                    <rect className="sl-lane" x={plotLeft} y={LANE_TOP + i * LANE_H + 1} width={plotRight - plotLeft} height={LANE_H - 2} rx={4} />
                    <text className="sl-lane-label" x={plotLeft - 8} y={laneCenter(key) + 4} textAnchor="end">
                      {t(SLEEP_STAGE_NAMES[key])}
                    </text>
                  </g>
                ))}
                {analysis.segments.map((seg, i) => {
                  const prev = analysis.segments[i - 1];
                  if (!prev || prev.stage === "unspecified" || seg.stage === "unspecified" || prev.stage === seg.stage) return null;
                  const x = scale.x(seg.startMs);
                  return <line key={`step-${seg.startMs}`} className="sl-step" x1={x} x2={x} y1={laneCenter(prev.stage)} y2={laneCenter(seg.stage)} />;
                })}
                {analysis.segments.map((seg) => {
                  const x = scale.x(seg.startMs);
                  const w = Math.max(2, scale.x(seg.endMs) - x);
                  if (seg.stage === "unspecified") {
                    return <rect key={`seg-${seg.startMs}`} className="sl-bar is-unspecified" data-stage="unspecified" x={x} y={lanesBottom - 5} width={w} height={4} rx={2} />;
                  }
                  return (
                    <rect
                      key={`seg-${seg.startMs}`}
                      className={`sl-bar is-${seg.stage}`}
                      data-stage={seg.stage}
                      x={x}
                      y={laneCenter(seg.stage) - (LANE_H - 8) / 2}
                      width={w}
                      height={LANE_H - 8}
                      rx={3}
                      style={{ animationDelay: `${Math.round((x / Math.max(1, plotRight)) * 120)}ms` }}
                    />
                  );
                })}
              </g>

              {/* Heart rate panel: line + light fill, avg dashed, lowest ringed. */}
              <g className="sl-hr-panel" data-testid="sl-hr-panel">
                <rect className="sl-hr-bg" x={plotLeft} y={hrTop} width={plotRight - plotLeft} height={hrH} rx={6} />
                {axis ? (
                  <>
                    {axis.ticks.map((tick) => (
                      <g key={tick}>
                        <line className="sl-hr-grid" x1={plotLeft} x2={plotRight} y1={yBpm(tick)} y2={yBpm(tick)} />
                        <text className="sl-bpm-label" x={plotRight + 6} y={yBpm(tick) + 3.5}>
                          {tick}
                        </text>
                      </g>
                    ))}
                    <text className="sl-hr-axis-title" x={plotLeft - 8} y={hrTop + 14} textAnchor="end">
                      {t.ctx("heart rate axis title", "Heart")}
                    </text>
                    <text className="sl-hr-axis-title" x={plotLeft - 8} y={hrTop + 28} textAnchor="end">
                      {t.ctx("heart rate axis title", "rate")}
                    </text>
                  </>
                ) : null}
                {hr && axis ? (
                  <g data-testid="sl-hr-line">
                    {hr.runs.map((run) =>
                      run.length > 1 ? (
                        <g key={`run-${run[0].ms}`}>
                          <path className="sl-hr-fill" d={fillPath(run, scale.x, yBpm, hrBottom)} fill={`url(#${gradientId})`} />
                          <path className="sl-hr" d={runPath(run, scale.x, yBpm)} pathLength={1} strokeDasharray={1} strokeDashoffset={0} />
                          {fitCurves(run.map((p) => ({ x: p.ms, y: p.bpm })), { bandwidth: HR_FIT_BANDWIDTH_MS }).map((curve, k) => (
                            <path
                              key={`fit-${k}`}
                              className="sl-hr-fit"
                              data-testid="sl-hr-fit"
                              d={fitPathData(curve.map((p) => ({ x: scale.x(p.x), y: yBpm(p.y) })))}
                            />
                          ))}
                        </g>
                      ) : (
                        <circle key={`run-${run[0].ms}`} className="sl-hr-dot" cx={scale.x(run[0].ms)} cy={yBpm(run[0].bpm)} r={2.5} />
                      ),
                    )}
                    {hr.asleepAvg !== null ? (
                      <g data-testid="sl-hr-avg">
                        <line className="sl-avg-line" x1={plotLeft} x2={plotRight} y1={yBpm(hr.asleepAvg)} y2={yBpm(hr.asleepAvg)} />
                        <text className="sl-avg-label" x={plotRight - 4} y={yBpm(hr.asleepAvg) - 6} textAnchor="end">
                          {t("avg asleep {count}", { count: Math.round(hr.asleepAvg) })}
                        </text>
                      </g>
                    ) : null}
                    {hr.lowest ? (
                      <circle
                        className="sl-lowest"
                        data-testid="sl-lowest"
                        cx={scale.x(hr.lowest.ms)}
                        cy={yBpm(hr.lowest.bpm)}
                        r={4}
                      />
                    ) : null}
                  </g>
                ) : (
                  <text className="sl-hr-empty" x={(plotLeft + plotRight) / 2} y={hrTop + hrH / 2} textAnchor="middle">
                    {t("No heart rate recorded for this night.")}
                  </text>
                )}
              </g>

              {/* One shared time axis: vertical grid + hour labels. */}
              <g className="sl-axis">
                {ticks.map((ms) => (
                  <g key={ms}>
                    <line className="sl-grid" x1={scale.x(ms)} x2={scale.x(ms)} y1={LANE_TOP} y2={hrBottom} />
                    <text className="sl-axis-label" x={scale.x(ms)} y={hrBottom + 14} textAnchor="middle">
                      {hourLabel(ms)}
                    </text>
                  </g>
                ))}
              </g>

              {/* One scrub hairline and indicator across every row. */}
              <g data-testid="sl-hairline">
                <line className="sl-hairline" x1={hairX} x2={hairX} y1={BAND_TOP + BAND_H} y2={hrBottom} />
                <circle className="sl-marker" cx={dot.x} cy={dot.y} r={4.5} />
              </g>
            </svg>
          </div>
        </div>

        <div className="sl-totals" data-testid="sl-totals">
          {SLEEP_LIST_ORDER.map((key) => (
            <span key={key} className="sl-total" data-testid={`sl-total-${key}`}>
              <i className={`sl-swatch is-${key}`} aria-hidden="true" />
              {t(SLEEP_STAGE_NAMES[key])} <b>{formatDurationMs(analysis.stageMs[key])}</b> · {formatPercent(stageShare(analysis, key))}
            </span>
          ))}
          {hr ? (
            <span className="sl-total-hr" data-testid="sl-total-hr">
              {hr.lowest ? (
                <>
                  {t.rich("Lowest <b>{bpm}</b>", { b: (s) => <b>{s}</b> }, { bpm: formatBpm(hr.lowest.bpm) })}
                </>
              ) : null}
              {hr.asleepAvg !== null ? (
                <>
                  {" · "}{t.rich("Avg asleep <b>{bpm}</b>", { b: (s) => <b>{s}</b> }, { bpm: formatBpm(hr.asleepAvg) })}
                </>
              ) : null}
            </span>
          ) : null}
        </div>

        <p id={describedBy} className="sl-sr">
          {describeSleepNight(analysis)}
        </p>
      </div>
    </div>,
    document.body,
  );
}
