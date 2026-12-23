/* B · Stage pillars: how much of each stage, then what the heart did in each. */
import { useState } from "react";
import {
  SLEEP_LIST_ORDER,
  bpmAxis,
  clockLabel,
  createTimeScale,
  formatDurationMs,
  formatPercent,
  hourLabel,
  hourTicks,
  type SleepStageKey,
} from "../../src/lib/sleepAnalysis";
import { FullNightButton, Pane, effectivenessLine, linePath, nightShare, stageColor, stageName, useWidth, type HeroProps } from "./shared";

const SPARK = 140;
const PLOT = 22;

export function VariationB({ a, effectiveness, onFullNight }: HeroProps) {
  const [focus, setFocus] = useState<SleepStageKey | null>(null);
  const [ref, width] = useWidth();
  const scale = createTimeScale(a.startMs, a.endMs, 0, width);
  const ticks = hourTicks(a.startMs, a.endMs, 4).filter((ms) => scale.x(ms) > 20 && scale.x(ms) < width - 20);
  const segs = a.segments.filter((s) => s.stage !== "unspecified");

  const hr = a.heartRate!;
  const axis = bpmAxis(hr.minBpm, hr.maxBpm);
  const pct = (bpm: number) => ((bpm - axis.lo) / (axis.hi - axis.lo)) * 100;
  const sy = (bpm: number) => 8 + (1 - (bpm - axis.lo) / (axis.hi - axis.lo)) * (SPARK - 34);
  const hrScale = createTimeScale(a.startMs, a.endMs, PLOT, width);
  const low = hr.lowest!;
  const stats = SLEEP_LIST_ORDER.map((k) => {
    const v = hr.points.filter((p) => p.stage === k).map((p) => p.bpm);
    return { k, avg: hr.byStage[k].avg, min: Math.min(...v), max: Math.max(...v), count: v.length };
  });

  return (
    <>
      <Pane className="sd-hero" label="Sleep stages">
        <div className="sd-title-row">
          <h2>Sleep stages</h2>
          <FullNightButton onClick={onFullNight} />
        </div>
        <div className="sb-pillars" role="group" aria-label="Stage share of the night. Tap to show it on the timeline">
          {SLEEP_LIST_ORDER.map((k, i) => (
            <button key={k} type="button" className="sb-pillar" aria-pressed={focus === k} onClick={() => setFocus(focus === k ? null : k)} style={{ ["--c" as string]: stageColor(k), ["--i" as string]: i }}>
              <b>{formatPercent(nightShare(a, k))}</b>
              <span className="sb-vessel"><i style={{ height: `${nightShare(a, k) * 100}%` }} /></span>
              <span className="sb-name">{stageName(k)}</span>
              <span className="sb-time">{formatDurationMs(a.stageMs[k])}</span>
            </button>
          ))}
        </div>
        <p className="sd-caption sb-note">Share of your time in bed</p>
        <div ref={ref}>
          <svg className="sd-svg sd-wipe" width={width} height={42} role="img" aria-label="When each stage happened">
            {segs.map((s) => (
              <rect key={s.startMs} className={focus && focus !== s.stage ? "sd-mark is-dim" : "sd-mark"} x={scale.x(s.startMs)} y={4} width={Math.max(1, scale.x(s.endMs) - scale.x(s.startMs) - 0.8)} height={16} rx={2} fill={stageColor(s.stage)} />
            ))}
            <text className="sd-axis" x={0} y={38}>{clockLabel(a.startMs)}</text>
            {ticks.filter((ms) => scale.x(ms) > 70 && scale.x(ms) < width - 70).map((ms) => (
              <text key={ms} className="sd-axis" x={scale.x(ms)} y={38} textAnchor="middle">{hourLabel(ms)}</text>
            ))}
            <text className="sd-axis" x={width} y={38} textAnchor="end">{clockLabel(a.endMs)}</text>
          </svg>
        </div>
      </Pane>

      <Pane index={1} label="Sleep effectiveness">
        <h2>Sleep effectiveness</h2>
        <div className="sb-score">
          <strong>{effectiveness.known ? effectiveness.percent : "–"}{effectiveness.known ? <small>%</small> : null}</strong>
          <div>
            <p className="sd-word">{effectiveness.known ? effectiveness.word : "Not scored"}</p>
            <p className="sd-sub">{effectivenessLine(a, effectiveness)}</p>
          </div>
        </div>
        {effectiveness.known ? (
          <>
            <div className="sb-bar" aria-hidden="true">
              {Array.from({ length: 25 }, (_, i) => <i key={i} className={(i + 0.5) * 4 < effectiveness.percent ? "is-on" : ""} style={{ ["--i" as string]: i }} />)}
            </div>
            <div className="sb-legend">
              <span>Asleep {effectiveness.percent}%</span>
              <span>Awake {100 - effectiveness.percent}%</span>
            </div>
            <p className="sd-caption">Good from 85% · Fair 75–84% · Low under 75%</p>
          </>
        ) : null}
      </Pane>

      <Pane index={2} label="Heart rate through stages">
        <div className="sd-title-row">
          <h2>Heart rate through stages</h2>
          <span className="sd-unit">bpm</span>
        </div>
        <p className="sd-sub sb-lede">Slowest in Deep, typically {Math.round(hr.byStage.deep.avg!)} bpm. Lowest {low.bpm} bpm at {clockLabel(low.ms)}.</p>
        <svg className="sd-svg sd-wipe" width={width} height={SPARK} role="img" aria-label="Heart rate across the night, coloured by stage">
          {axis.ticks.map((v) => (
            <g key={v}>
              <line className="sd-grid" x1={PLOT} x2={width} y1={sy(v)} y2={sy(v)} />
              <text className="sd-axis" x={0} y={sy(v) + 4}>{v}</text>
            </g>
          ))}
          {hr.points.slice(1).map((p, i) => (
            <path key={p.ms} className={focus && focus !== p.stage ? "sb-spark is-dim" : "sb-spark"} stroke={stageColor(p.stage ?? "core")} d={linePath([hr.points[i], p], hrScale.x, sy)} />
          ))}
          <circle className="sd-low" cx={hrScale.x(low.ms)} cy={sy(low.bpm)} r={4.5} />
          {hourTicks(a.startMs, a.endMs, 4).map((ms) => (
            <text key={ms} className="sd-axis" x={hrScale.x(ms)} y={SPARK - 4} textAnchor="middle">{hourLabel(ms)}</text>
          ))}
        </svg>
        <ul className="sb-rows">
          {stats.map(({ k, avg, min, max, count }) => (
            <li key={k} className={focus && focus !== k ? "is-dim" : ""}>
              <span className="sb-row-name"><i className="sd-dot" style={{ background: stageColor(k) }} />{stageName(k)}</span>
              <span className="sb-scale">
                {count ? (
                  <>
                    <i className="sb-range" style={{ left: `${pct(min)}%`, width: `${pct(max) - pct(min)}%`, ["--c" as string]: stageColor(k) }} />
                    <i className="sb-avg" style={{ left: `${pct(avg!)}%` }} />
                  </>
                ) : null}
              </span>
              <span className="sb-value"><b>{count ? Math.round(avg!) : "–"}</b><small>{count ? `${min}–${max}` : "no data"}</small></span>
            </li>
          ))}
        </ul>
        <div className="sb-axis" aria-hidden="true">
          <span />
          <span className="sb-ticks">{axis.ticks.map((v) => <i key={v} style={{ left: `${pct(v)}%` }}>{v}</i>)}</span>
          <span />
        </div>
        <p className="sd-caption">Bar: lowest to highest. Mark and large number: average.</p>
      </Pane>
    </>
  );
}
