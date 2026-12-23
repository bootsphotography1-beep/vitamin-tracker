/* C · Layered night: stages in glass lanes with the heart beneath, one scrub line. */
import { useState } from "react";
import {
  SLEEP_LANE_ORDER,
  bpmAxis,
  clockLabel,
  createTimeScale,
  formatDurationMs,
  formatPercent,
  hourLabel,
  hourTicks,
  readingAt,
} from "../../src/lib/sleepAnalysis";
import { Icon } from "../../src/components/ui/Icon";
import { FullNightButton, Pane, effectivenessLine, linePath, nightShare, scrubHandlers, stageColor, stageName, useWidth, type HeroProps } from "./shared";

const HR_HEIGHT = 132;
const GUTTER = 30;

export function VariationC({ a, effectiveness, onFullNight }: HeroProps) {
  const [ref, width] = useWidth();
  const [open, setOpen] = useState(false);
  const hr = a.heartRate!;
  const low = hr.lowest!;
  const [scrub, setScrub] = useState<number | null>(null);
  const reading = readingAt(a, scrub ?? low.ms);
  const scale = createTimeScale(a.startMs, a.endMs, 0, width - GUTTER);
  const x = scale.x(reading.ms);
  const axis = bpmAxis(hr.minBpm, hr.maxBpm);
  const y = (bpm: number) => 10 + (1 - (bpm - axis.lo) / (axis.hi - axis.lo)) * (HR_HEIGHT - 20);
  const stage = reading.stage && reading.stage !== "unspecified" ? reading.stage : null;

  return (
    <Pane className="sd-hero" label="Sleep stages">
      <div className="sd-title-row">
        <h2>Sleep stages</h2>
        <button type="button" className="sc-badge" aria-expanded={open} aria-controls="sc-why" onClick={() => setOpen(!open)}>
          <span className="sc-ring" style={{ ["--p" as string]: effectiveness.known ? effectiveness.percent : 0 }} aria-hidden="true" />
          <span className="sc-badge-text">
            <small>Effectiveness</small>
            {effectiveness.known ? <span><b>{effectiveness.percent}%</b> {effectiveness.word}</span> : <span>Not scored</span>}
          </span>
          <Icon name={open ? "chevronUp" : "chevronDown"} size={16} />
        </button>
      </div>
      <div id="sc-why" className={`sc-why${open ? " is-open" : ""}`} {...(open ? {} : { inert: "" })}>
        <div>
          <div className="sc-why-card">
            <h3>Sleep effectiveness</h3>
            <p className="sd-sub">{effectivenessLine(a, effectiveness)}{effectiveness.known ? ". Good from 85%, Fair 75–84%, Low under 75%." : ""}</p>
          </div>
        </div>
      </div>

      <div className="sc-readout" aria-live="off">
        <span><small>Time</small><b>{clockLabel(reading.ms)}</b></span>
        <span><small>Stage</small><b><i className="sd-dot" style={{ background: stageColor(stage ?? "core") }} />{stage ? stageName(stage) : "–"}</b></span>
        <span><small>Heart rate</small><b>{reading.bpm === null ? "–" : `${reading.bpm} bpm`}</b></span>
      </div>

      <div ref={ref} className="sc-surface" {...scrubHandlers(scale, reading.ms, setScrub)}>
        {SLEEP_LANE_ORDER.map((k) => (
          <div key={k} className={`sc-lane${stage === k ? " is-on" : ""}`}>
            <div className="sc-lane-head">
              <span><b>{stageName(k)}</b> {formatDurationMs(a.stageMs[k])} · {formatPercent(nightShare(a, k))}</span>
              <span>{hr.byStage[k].avg === null ? "–" : `avg ${Math.round(hr.byStage[k].avg!)} bpm`}</span>
            </div>
            <svg className="sd-svg sd-wipe" width={width - GUTTER} height={20} aria-hidden="true">
              {a.segments.filter((s) => s.stage === k).map((s) => (
                <rect key={s.startMs} x={scale.x(s.startMs)} y={2} width={Math.max(3, scale.x(s.endMs) - scale.x(s.startMs))} height={16} rx={4} fill={stageColor(k)} />
              ))}
              <line className="sc-line" x1={x} x2={x} y1={-1} y2={21} />
            </svg>
          </div>
        ))}

        <div className="sc-hr-title">
          <h2>Heart rate through stages</h2>
          <span className="sd-unit">bpm</span>
        </div>
        <svg className="sd-svg sd-wipe" width={width} height={HR_HEIGHT} role="img" aria-label={`Heart rate across the night, lowest ${low.bpm} bpm at ${clockLabel(low.ms)}`}>
          {a.segments.map((s) => (
            <rect key={s.startMs} className="sd-band" x={scale.x(s.startMs)} y={HR_HEIGHT - 5} width={Math.max(0.5, scale.x(s.endMs) - scale.x(s.startMs))} height={5} style={{ opacity: 1 }} fill={stageColor(s.stage)} />
          ))}
          {axis.ticks.map((v) => (
            <g key={v}>
              <line className="sd-grid" x1={0} x2={width - GUTTER} y1={y(v)} y2={y(v)} />
              <text className="sd-axis" x={width} y={y(v) + 4} textAnchor="end">{v}</text>
            </g>
          ))}
          {hr.runs.map((run) => <path key={run[0].ms} className="sd-hr" d={linePath(run, scale.x, y)} />)}
          <circle className="sd-low" cx={scale.x(low.ms)} cy={y(low.bpm)} r={4.5} />
          <text className="sd-callout" x={scale.x(low.ms) + (scale.x(low.ms) > width - 110 ? -9 : 9)} y={y(low.bpm) + 16} textAnchor={scale.x(low.ms) > width - 110 ? "end" : "start"}>Low {low.bpm}</text>
          <line className="sc-line" x1={x} x2={x} y1={0} y2={HR_HEIGHT} />
          {reading.sampleMs !== null && reading.bpm !== null ? <circle className="sc-dot" cx={scale.x(reading.sampleMs)} cy={y(reading.bpm)} r={5} /> : null}
        </svg>
      </div>
      <svg className="sd-svg" width={width} height={18} aria-hidden="true">
        {hourTicks(a.startMs, a.endMs, 4).map((ms) => (
          <text key={ms} className="sd-axis" x={scale.x(ms)} y={13} textAnchor="middle">{hourLabel(ms)}</text>
        ))}
      </svg>
      <div className="sc-foot">
        <p className="sd-caption">Drag across the night</p>
        <FullNightButton onClick={onFullNight} />
      </div>
    </Pane>
  );
}
