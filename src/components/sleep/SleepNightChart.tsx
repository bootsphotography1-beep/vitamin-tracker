import { memo } from "react";
import { useT } from "../../i18n";
import {
  bpmAxis,
  hourLabel,
  hourTicks,
  type HeartPoint,
  type HeartRateAnalysis,
  type SleepSegmentInput,
  type SleepSegmentStage,
  type TimeScale,
} from "../../lib/sleepAnalysis";

/** The static drawing of the Sleep page's night: one row of bars per lane, and the
 *  heart-rate chart. Memoised, so a moving scrub line never rebuilds them. */

export const HR_HEIGHT = 132;
export const BAR_ROW = 20;

export function hrY(hr: HeartRateAnalysis): (bpm: number) => number {
  const axis = bpmAxis(hr.minBpm, hr.maxBpm);
  return (bpm) => 10 + (1 - (bpm - axis.lo) / (axis.hi - axis.lo)) * (HR_HEIGHT - 20);
}

/** Every segment of the given stages as bars. Very short ones stay visible. */
export const LaneBars = memo(function LaneBars({ segments, stage, scale }: { segments: SleepSegmentInput[]; stage: SleepSegmentStage; scale: TimeScale }) {
  return (
    <g className="sa-wipe">
      {segments.filter((s) => s.stage === stage).map((s) => {
        const x = scale.x(s.startMs);
        const width = Math.max(3, scale.x(s.endMs) - x);
        return <rect key={s.startMs} className={`sa-seg is-${stage}`} data-stage={stage} x={Math.min(x, scale.x1 - width)} y={2} width={width} height={16} rx={Math.min(4, width / 2)} />;
      })}
    </g>
  );
});

/** Heart-rate line through every sample; flat tangents, so it never overshoots. */
function linePath(points: HeartPoint[], x: (ms: number) => number, y: (bpm: number) => number): string {
  return points
    .map((p, i) => {
      if (i === 0) return `M${x(p.ms).toFixed(1)} ${y(p.bpm).toFixed(1)}`;
      const q = points[i - 1];
      const mid = ((x(q.ms) + x(p.ms)) / 2).toFixed(1);
      return `C${mid} ${y(q.bpm).toFixed(1)} ${mid} ${y(p.bpm).toFixed(1)} ${x(p.ms).toFixed(1)} ${y(p.bpm).toFixed(1)}`;
    })
    .join("");
}

/** Gridlines, the stage band under them and, once read, the line with its lowest point. Gaps stay gaps. */
export const HeartDrawing = memo(function HeartDrawing({ hr, segments, scale, width, grid }: { hr: HeartRateAnalysis | null; segments: SleepSegmentInput[]; scale: TimeScale; width: number; grid: boolean }) {
  const t = useT();
  const axis = hr ? bpmAxis(hr.minBpm, hr.maxBpm) : null;
  const y = hr ? hrY(hr) : null;
  const low = hr?.lowest ?? null;
  const lowX = low ? scale.x(low.ms) : 0;
  const flip = lowX > scale.x1 - 70;
  return (
    <>
      {segments.map((s) => (
        <rect key={s.startMs} className={`sa-band is-${s.stage}`} x={scale.x(s.startMs)} y={HR_HEIGHT - 5} width={Math.max(0.5, scale.x(s.endMs) - scale.x(s.startMs))} height={5} />
      ))}
      {(grid ? [0, 1, 2, 3] : []).map((i) => {
        const at = 10 + (1 - i / 3) * (HR_HEIGHT - 20);
        return (
          <g key={i}>
            <line className="sa-grid" x1={scale.x0} x2={scale.x1} y1={at} y2={at} />
            {axis ? <text className="sa-axis-label" x={width} y={at + 4} textAnchor="end">{axis.ticks[i]}</text> : null}
          </g>
        );
      })}
      {hr && y ? (
        <g className="sa-wipe" data-testid="sa-hr-line">
          {hr.runs.map((run) =>
            run.length > 1
              ? <path key={run[0].ms} className="sa-hr" d={linePath(run, scale.x, y)} />
              : <circle key={run[0].ms} className="sa-hr-point" cx={scale.x(run[0].ms)} cy={y(run[0].bpm)} r={2} />,
          )}
          {low ? (
            <>
              <circle className="sa-low" cx={lowX} cy={y(low.bpm)} r={4.5} />
              <text className="sa-callout" x={lowX + (flip ? -9 : 9)} y={Math.min(y(low.bpm) + 16, HR_HEIGHT - 8)} textAnchor={flip ? "end" : "start"}>
                {t("Low {bpm}", { bpm: Math.round(low.bpm) })}
              </text>
            </>
          ) : null}
        </g>
      ) : null}
    </>
  );
});

export const HourAxis = memo(function HourAxis({ scale, width }: { scale: TimeScale; width: number }) {
  return (
    <svg className="sa-svg" width={width} height={18} aria-hidden="true" focusable="false">
      {hourTicks(scale.startMs, scale.endMs, width < 300 ? 3 : 4).map((ms) => {
        const x = scale.x(ms);
        // A label near either end stays inside the chart instead of hanging off it.
        const anchor = x < 22 ? "start" : x > width - 22 ? "end" : "middle";
        return <text key={ms} className="sa-axis-label" x={x} y={13} textAnchor={anchor}>{hourLabel(ms)}</text>;
      })}
    </svg>
  );
});
