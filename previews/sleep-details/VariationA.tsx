/* A · Night horizon: the night as one ribbon, height = stage, over a shared time axis. */
import { useId, useState } from "react";
import {
  SLEEP_LANE_ORDER,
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

const LEFT = 42;
const RIGHT = 6;
const LEVEL = 46;
const TOP = 18;
const HEIGHT = TOP + LEVEL * 3 + 46;
const HR_HEIGHT = 156;

export function VariationA({ a, effectiveness, onFullNight }: HeroProps) {
  const uid = useId().replace(/:/g, "");
  const [ref, width] = useWidth();
  const [focus, setFocus] = useState<SleepStageKey | null>(null);
  const scale = createTimeScale(a.startMs, a.endMs, LEFT, width - RIGHT);
  const ticks = hourTicks(a.startMs, a.endMs, 4);
  const level = (k: string) => TOP + SLEEP_LANE_ORDER.indexOf(k as SleepStageKey) * LEVEL;
  const segs = a.segments.filter((s) => s.stage !== "unspecified");
  const dim = (k: string) => (focus && focus !== k ? "sd-mark is-dim" : "sd-mark");

  // A flowing ribbon: broad where the night stays in a stage, fine S-curves where it moves.
  const span = (i: number) => scale.x(segs[i].endMs) - scale.x(segs[i].startMs);
  const turn = (i: number) => Math.min(6, Math.max(2.5, Math.min(span(i), span(i + 1)) / 2));
  const flows = segs.slice(1).map((s, i) => {
    const x = scale.x(s.startMs);
    const h = turn(i);
    const from = segs[i].stage;
    const y0 = level(from);
    const y1 = level(s.stage);
    return { key: s.startMs, from, to: s.stage, y0, y1, d: `M${x - h} ${y0}C${x + 1} ${y0} ${x - 1} ${y1} ${x + h} ${y1}` };
  });

  const hr = a.heartRate!;
  const axis = bpmAxis(hr.minBpm, hr.maxBpm);
  const y = (bpm: number) => 14 + (1 - (bpm - axis.lo) / (axis.hi - axis.lo)) * (HR_HEIGHT - 40);
  const low = hr.lowest!;
  const lowX = scale.x(low.ms);
  const lowLeft = lowX > width - 110;

  return (
    <>
      <Pane className="sd-hero" label="Sleep stages">
        <div className="sd-title-row">
          <h2>Sleep stages</h2>
          <FullNightButton onClick={onFullNight} />
        </div>
        <div ref={ref}>
          <svg className="sd-svg sd-wipe" width={width} height={HEIGHT} role="img" aria-label="Sleep stages across the night">
            <defs>
              {SLEEP_LANE_ORDER.map((k) => (
                <linearGradient key={k} id={`${uid}-${k}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={stageColor(k)} stopOpacity="0.2" />
                  <stop offset="1" stopColor={stageColor(k)} stopOpacity="0" />
                </linearGradient>
              ))}
              {flows.map((f) => (
                <linearGradient key={f.key} id={`${uid}-${f.key}`} gradientUnits="userSpaceOnUse" x1="0" y1={f.y0} x2="0" y2={f.y1}>
                  <stop offset="0" stopColor={stageColor(f.from)} />
                  <stop offset="1" stopColor={stageColor(f.to)} />
                </linearGradient>
              ))}
            </defs>
            {SLEEP_LANE_ORDER.map((k) => (
              <g key={k}>
                <line className="sd-grid" x1={LEFT} x2={width - RIGHT} y1={level(k)} y2={level(k)} />
                <text className="sd-axis" x={0} y={level(k) + 4}>{stageName(k)}</text>
              </g>
            ))}
            {segs.map((s) => (
              <rect key={`f${s.startMs}`} className={dim(s.stage)} x={scale.x(s.startMs)} y={level(s.stage)} width={scale.x(s.endMs) - scale.x(s.startMs)} height={HEIGHT - 24 - level(s.stage)} fill={`url(#${uid}-${s.stage})`} />
            ))}
            {flows.map((f) => (
              <path key={f.key} className={focus ? "sa-flow is-dim" : "sa-flow"} d={f.d} stroke={`url(#${uid}-${f.key})`} />
            ))}
            {segs.map((s) => {
              const x = scale.x(s.startMs);
              const w = Math.max(6, scale.x(s.endMs) - x);
              return <rect key={s.startMs} className={dim(s.stage)} x={x} y={level(s.stage) - 8} width={w} height={16} rx={Math.min(8, w / 2)} fill={stageColor(s.stage)} />;
            })}
            {ticks.map((ms) => (
              <text key={ms} className="sd-axis" x={scale.x(ms)} y={HEIGHT - 6} textAnchor="middle">{hourLabel(ms)}</text>
            ))}
          </svg>
        </div>

        <div className="sa-totals" role="group" aria-label="Highlight a stage">
          {SLEEP_LANE_ORDER.map((k) => (
            <button key={k} type="button" aria-pressed={focus === k} onClick={() => setFocus(focus === k ? null : k)}>
              <span><i className="sd-dot" style={{ background: stageColor(k) }} />{stageName(k)}</span>
              <b>{formatDurationMs(a.stageMs[k])}</b>
              <small>{formatPercent(nightShare(a, k))}</small>
            </button>
          ))}
        </div>

        <div className="sa-score">
          <svg width="112" height="66" viewBox="0 0 112 66" aria-hidden="true">
            <path className="sa-arc-bg" d="M8 60a48 48 0 0 1 96 0" />
            {effectiveness.known ? (
              <path className="sa-arc" d="M8 60a48 48 0 0 1 96 0" pathLength={100} style={{ strokeDasharray: `${effectiveness.percent} 100` }} />
            ) : null}
            <text className="sa-arc-num" x="56" y="58" textAnchor="middle">{effectiveness.known ? `${effectiveness.percent}%` : "–"}</text>
          </svg>
          <div>
            <h3>Sleep effectiveness</h3>
            <p className="sd-word">{effectiveness.known ? effectiveness.word : "Not scored"}</p>
            <p className="sd-sub">{effectivenessLine(a, effectiveness)}</p>
          </div>
        </div>
      </Pane>

      <Pane index={1} label="Heart rate through stages">
        <div className="sd-title-row">
          <h2>Heart rate through stages</h2>
          <span className="sd-unit">bpm</span>
        </div>
        <svg className="sd-svg sd-wipe" width={width} height={HR_HEIGHT} role="img" aria-label={`Heart rate across the night, lowest ${low.bpm} bpm at ${clockLabel(low.ms)}`}>
          {segs.map((s) => (
            <rect key={s.startMs} className={focus ? (focus === s.stage ? "sd-band is-on" : "sd-band is-off") : "sd-band"} x={scale.x(s.startMs)} y={4} width={scale.x(s.endMs) - scale.x(s.startMs)} height={HR_HEIGHT - 28} fill={stageColor(s.stage)} />
          ))}
          {segs.map((s) => (
            <rect key={`k${s.startMs}`} x={scale.x(s.startMs)} y={HR_HEIGHT - 23} width={Math.max(1, scale.x(s.endMs) - scale.x(s.startMs))} height={4} fill={stageColor(s.stage)} />
          ))}
          {axis.ticks.map((v) => (
            <g key={v}>
              <line className="sd-grid" x1={LEFT} x2={width - RIGHT} y1={y(v)} y2={y(v)} />
              <text className="sd-axis" x={0} y={y(v) + 4}>{v}</text>
            </g>
          ))}
          {hr.runs.map((run) => <path key={run[0].ms} className="sd-hr" d={linePath(run, scale.x, y)} />)}
          <circle className="sd-low" cx={lowX} cy={y(low.bpm)} r={5} />
          <text className="sd-callout" x={lowX + (lowLeft ? -10 : 10)} y={y(low.bpm) + 14} textAnchor={lowLeft ? "end" : "start"}>Low {low.bpm} bpm</text>
          {ticks.map((ms) => (
            <text key={ms} className="sd-axis" x={scale.x(ms)} y={HR_HEIGHT - 6} textAnchor="middle">{hourLabel(ms)}</text>
          ))}
        </svg>
        <p className="sd-caption">Typical in each stage. Tap one to find it above.</p>
        <div className="sa-totals is-hr" role="group" aria-label="Typical heart rate by stage">
          {SLEEP_LANE_ORDER.map((k) => (
            <button key={k} type="button" aria-pressed={focus === k} onClick={() => setFocus(focus === k ? null : k)}>
              <span><i className="sd-dot" style={{ background: stageColor(k) }} />{stageName(k)}</span>
              <b>{hr.byStage[k].avg === null ? "–" : Math.round(hr.byStage[k].avg!)}</b>
              <small>avg bpm</small>
            </button>
          ))}
        </div>
      </Pane>
    </>
  );
}
