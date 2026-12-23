import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type PointerEvent, type ReactNode } from "react";
import {
  SLEEP_STAGE_NAMES,
  addDays,
  clockLabel,
  formatBpm,
  formatDurationMs,
  nightLabel,
  shortWeekday,
  weekDates,
  type HeartPoint,
  type ReadySleepAnalysis,
  type SleepStageKey,
  type TimeScale,
} from "../../src/lib/sleepAnalysis";
import { SleepLandscape } from "../../src/components/SleepLandscape";
import { Icon } from "../../src/components/ui/Icon";
import { sleepEffectiveness, type Effectiveness } from "./effectiveness";
import { SAMPLE_TODAY, sampleAnalysis } from "./sample";

export interface HeroProps {
  a: ReadySleepAnalysis;
  effectiveness: Effectiveness;
  onFullNight: () => void;
}

export const stageName = (k: SleepStageKey) => SLEEP_STAGE_NAMES[k];
export const stageColor = (k: string) => `var(--sd-${k})`;

/** Share of the whole night (time in bed), so the four add up to 100%. */
export const nightShare = (a: ReadySleepAnalysis, k: SleepStageKey) => a.stageMs[k] / a.inBedMs;

/** "7h 12m" that never wraps between its two halves. */
const unbroken = (ms: number) => formatDurationMs(ms).replace(" ", "\u00a0");

export function effectivenessLine(a: ReadySleepAnalysis, e: Effectiveness): string {
  return e.known
    ? `${unbroken(a.asleepMs)} asleep of ${unbroken(a.inBedMs)} in bed`
    : "Can’t be scored: time in bed wasn’t recorded.";
}

export function useWidth(fallback = 320): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => el.clientWidth && setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/** Heart-rate line through every sample; flat tangents, so it never overshoots. */
export function linePath(points: HeartPoint[], x: (ms: number) => number, y: (bpm: number) => number): string {
  return points
    .map((p, i) => {
      if (i === 0) return `M${x(p.ms).toFixed(1)} ${y(p.bpm).toFixed(1)}`;
      const q = points[i - 1];
      const mid = ((x(q.ms) + x(p.ms)) / 2).toFixed(1);
      return `C${mid} ${y(q.bpm).toFixed(1)} ${mid} ${y(p.bpm).toFixed(1)} ${x(p.ms).toFixed(1)} ${y(p.bpm).toFixed(1)}`;
    })
    .join("");
}

/** Touch / mouse / keyboard scrubbing over a chart that shares `scale`. */
export function scrubHandlers(scale: TimeScale, ms: number, set: (ms: number) => void) {
  const from = (e: PointerEvent<HTMLElement>) => set(scale.msAt(e.clientX - e.currentTarget.getBoundingClientRect().left));
  return {
    role: "slider",
    tabIndex: 0,
    "aria-label": "Time of night",
    "aria-valuemin": scale.startMs,
    "aria-valuemax": scale.endMs,
    "aria-valuenow": Math.round(ms),
    "aria-valuetext": clockLabel(ms),
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      from(e);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId) || e.pointerType === "mouse") from(e);
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const step = e.key === "ArrowRight" ? 5 : e.key === "ArrowLeft" ? -5 : 0;
      if (!step) return;
      e.preventDefault();
      set(Math.min(scale.endMs, Math.max(scale.startMs, ms + step * 60_000)));
    },
  };
}

export function Pane({ children, className = "", index = 0, label }: { children: ReactNode; className?: string; index?: number; label?: string }) {
  return (
    <section className={`sd-pane ${className}`} style={{ ["--i" as string]: index }} aria-label={label}>
      {children}
    </section>
  );
}

export function FullNightButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="sd-link" onClick={onClick}>
      Full night <Icon name="chevronRight" size={16} />
    </button>
  );
}

/** The soft field behind the glass: the night's stage colours, placed where each
 *  stage mostly happened (deep to the left, REM to the right). */
function Field() {
  return (
    <div className="sd-field" aria-hidden="true">
      <i className="is-deep" />
      <i className="is-core" />
      <i className="is-rem" />
      <i className="is-awake" />
      <i className="is-rem2" />
    </div>
  );
}

function Details({ a }: { a: ReadySleepAnalysis }) {
  const hr = a.heartRate!;
  const low = hr.lowest!;
  const rows: [string, string][] = [
    ["REM cycles", String(a.remCycles)],
    ["Awakenings", String(a.awakenings)],
    ["Lowest heart rate", `${formatBpm(low.bpm)} at ${clockLabel(low.ms)}`],
    ["Average while asleep", formatBpm(hr.asleepAvg!)],
  ];
  if (hr.restingBpm) rows.push(["Resting (Apple Health)", formatBpm(hr.restingBpm)]);
  return (
    <Pane className="sd-quiet" index={3} label="Night details">
      <h2 className="sd-quiet-title">Night details</h2>
      <dl className="sd-facts">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </Pane>
  );
}

function Week({ date, onPick }: { date: string; onPick: (d: string) => void }) {
  const start = addDays(SAMPLE_TODAY, -6);
  const days = weekDates(date >= start ? SAMPLE_TODAY : addDays(date, 6));
  const nights = days.map((d) => ({ d, a: sampleAnalysis(d) }));
  const max = Math.max(...nights.map((n) => n.a.asleepMs));
  return (
    <Pane className="sd-quiet" index={4} label="Last 7 nights">
      <h2 className="sd-quiet-title">Last 7 nights</h2>
      <div className="sd-week">
        {nights.map(({ d, a }) => (
          <button key={d} type="button" className="sd-day" aria-pressed={d === date} onClick={() => onPick(d)} aria-label={`${shortWeekday(d)}, asleep ${formatDurationMs(a.asleepMs)}`}>
            <span className="sd-day-hours">{(a.asleepMs / 3_600_000).toFixed(1)}</span>
            <span className="sd-day-track"><i style={{ height: `${(a.asleepMs / max) * 100}%` }} /></span>
            <span className="sd-day-name">{shortWeekday(d)}</span>
          </button>
        ))}
      </div>
      <p className="sd-caption">Hours asleep</p>
    </Pane>
  );
}

export function PreviewScreen({ variation, inBedKnown, Hero }: { variation: string; inBedKnown: boolean; Hero: ComponentType<HeroProps> }) {
  const [date, setDate] = useState(SAMPLE_TODAY);
  const [full, setFull] = useState(false);
  const a = sampleAnalysis(date);
  const effectiveness = sleepEffectiveness(a.asleepMs, inBedKnown ? a.inBedMs : null);
  useEffect(() => {
    document.title = `Preview ${variation.toUpperCase()} · Sleep details`;
  }, [variation]);
  return (
    <main className={`sd sd-${variation}`}>
      <Field />
      <header className="sd-head">
        <button type="button" className="sd-round" aria-label="Back"><Icon name="chevronLeft" size={24} /></button>
        <h1>Sleep</h1>
      </header>
      <nav className="sd-nav" aria-label="Night">
        <button type="button" className="sd-round" aria-label="Previous night" onClick={() => setDate(addDays(date, -1))}><Icon name="chevronLeft" size={20} /></button>
        <span aria-live="polite">{nightLabel(date, SAMPLE_TODAY)}</span>
        <button type="button" className="sd-round" aria-label="Next night" disabled={date >= SAMPLE_TODAY} onClick={() => setDate(addDays(date, 1))}><Icon name="chevronRight" size={20} /></button>
      </nav>
      <div className="sd-stack" key={date}>
        <Hero a={a} effectiveness={effectiveness} onFullNight={() => setFull(true)} />
        <Details a={a} />
        <Week date={date} onPick={setDate} />
      </div>
      <p className="sd-caption sd-sample">Preview with sample data</p>
      {full ? <SleepLandscape analysis={a} date={date} onClose={() => setFull(false)} /> : null}
    </main>
  );
}
