import { useEffect, useMemo, useState } from "react";
import { t, useT } from "../i18n";
import { readAppleHealthSleepStages, type AppleHealthSleepStages } from "../lib/appleHealth";
import {
  SLEEP_STAGE_LABELS,
  SLEEP_STAGE_ORDER,
  formatSleepDuration,
  resolveSleepStages,
  type SleepStageSummary,
} from "../lib/bodyMetrics";
import "../styles/today-health-and-macro.css";

/** Apple Health sleep stages as a graph (owner feedback 2026-12-04).
 *
 *  A step chart of the night: one row per stage (Awake, REM, Core, Deep from
 *  top to bottom, as Apple Health draws them), time left to right between the
 *  first and last sample. Colour never carries the meaning alone: the rows
 *  have fixed positions and the legend names every stage with its minutes.
 *  Nothing is drawn without a reading. */

const VIEW_WIDTH = 320;
const ROW_HEIGHT = 16;
const ROW_GAP = 6;
const VIEW_HEIGHT = SLEEP_STAGE_ORDER.length * ROW_HEIGHT + (SLEEP_STAGE_ORDER.length - 1) * ROW_GAP;

function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** The graph's accessible description: every stage with its time. */
export function sleepStagesLabel(summary: SleepStageSummary): string {
  const parts = SLEEP_STAGE_ORDER.map((stage) => t("{stage} {duration}", { stage: t(SLEEP_STAGE_LABELS[stage]), duration: formatSleepDuration(summary.minutes[stage]) }));
  return t("Sleep stages, {start} to {end}: {parts}", { start: clockTime(summary.startMs), end: clockTime(summary.endMs), parts: parts.join(", ") });
}

export function SleepStagesGraph({ summary }: { summary: SleepStageSummary }) {
  const t = useT();
  const span = Math.max(1, summary.endMs - summary.startMs);
  return (
    <div className="mike-sleep-stages" data-testid="sleep-stages">
      <svg
        className="mike-sleep-graph"
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={sleepStagesLabel(summary)}
        data-testid="sleep-stages-graph"
      >
        {SLEEP_STAGE_ORDER.map((stage, row) => (
          <rect
            key={`lane-${stage}`}
            className="mike-sleep-lane"
            x={0}
            y={row * (ROW_HEIGHT + ROW_GAP)}
            width={VIEW_WIDTH}
            height={ROW_HEIGHT}
            rx={3}
          />
        ))}
        {summary.segments.map((seg) => {
          const row = SLEEP_STAGE_ORDER.indexOf(seg.stage as (typeof SLEEP_STAGE_ORDER)[number]);
          const x = ((seg.startMs - summary.startMs) / span) * VIEW_WIDTH;
          const width = Math.max(1, ((seg.endMs - seg.startMs) / span) * VIEW_WIDTH);
          // The unstaged "asleep" value has no lane: it is a thin muted strip under the lanes.
          const y = row === -1 ? VIEW_HEIGHT - 3 : row * (ROW_HEIGHT + ROW_GAP);
          return (
            <rect
              key={`${seg.stage}-${seg.startMs}`}
              className={`mike-sleep-seg is-${seg.stage}`}
              data-stage={seg.stage}
              x={x}
              y={y}
              width={width}
              height={row === -1 ? 3 : ROW_HEIGHT}
              rx={3}
            />
          );
        })}
      </svg>
      <div className="mike-sleep-axis" aria-hidden="true">
        <span>{clockTime(summary.startMs)}</span>
        <span>{clockTime(summary.endMs)}</span>
      </div>
      <ul className="mike-sleep-legend" aria-label={t("Sleep stage totals")}>
        {SLEEP_STAGE_ORDER.map((stage) => (
          <li key={stage} className="mike-sleep-legend-item" data-stage={stage}>
            <span className={`mike-sleep-swatch is-${stage}`} aria-hidden="true" />
            <span className="mike-sleep-legend-name">{t(SLEEP_STAGE_LABELS[stage])}</span>
            <strong className="mike-sleep-legend-time">{formatSleepDuration(summary.minutes[stage])}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Today bento: the night as one thin proportional bar (a stage per stretch of
 *  time, left to right). Decorative; the full graph and its totals stay in the
 *  DOM for assistive tech right beside it. */
export function SleepStageBar({ summary }: { summary: SleepStageSummary }) {
  const span = Math.max(1, summary.endMs - summary.startMs);
  return (
    <div className="mike-sleep-bar" aria-hidden="true" data-testid="sleep-stage-bar">
      {summary.segments.map((seg) => (
        <i
          key={`${seg.stage}-${seg.startMs}`}
          className={`mike-sleep-bar-seg is-${seg.stage}`}
          data-stage={seg.stage}
          style={{
            left: `${((seg.startMs - summary.startMs) / span) * 100}%`,
            width: `${Math.max(0.5, ((seg.endMs - seg.startMs) / span) * 100)}%`,
          }}
        />
      ))}
    </div>
  );
}

type Load = { date: string; result: AppleHealthSleepStages } | null;

/** Reads the night's stages for `date` and shows them, or says why not.
 *  Renders nothing while loading, when Health is not connected, and when the
 *  night has no sleep at all (the tile already says "No sleep data").
 *  `compact` (the Today bento) draws the thin stage bar and keeps the full
 *  graph with its stage totals off-screen for assistive tech. */
export function TodaySleepStages({ date, connected, compact = false }: { date: string; connected: boolean; compact?: boolean }) {
  const t = useT();
  const [load, setLoad] = useState<Load>(null);

  useEffect(() => {
    if (!connected) {
      setLoad(null);
      return;
    }
    let active = true;
    // A finished night's stages do not change: this read may share one another
    // surface just made (or made a moment ago) instead of asking HealthKit again.
    void readAppleHealthSleepStages(date, { passive: true }).then((result) => {
      if (active) setLoad({ date, result });
    });
    return () => {
      active = false;
    };
  }, [connected, date]);

  const result = load && load.date === date ? load.result : null;
  const summary = useMemo(() => (result?.status === "ready" ? resolveSleepStages(result.segments) : null), [result]);

  if (!connected || !result) return null;
  if (result.status === "unavailable") {
    return <p className="mike-sleep-note" data-testid="sleep-stages-unavailable">{t("Sleep stages aren’t available from Apple Health right now.")}</p>;
  }
  if (!summary) return null;
  if (!summary.staged) {
    return <p className="mike-sleep-note" data-testid="sleep-stages-unstaged">{t("Your sleep source didn’t report stages for this night.")}</p>;
  }
  if (compact) {
    return (
      <>
        <SleepStageBar summary={summary} />
        <div className="mike-sleep-sr"><SleepStagesGraph summary={summary} /></div>
      </>
    );
  }
  return <SleepStagesGraph summary={summary} />;
}
