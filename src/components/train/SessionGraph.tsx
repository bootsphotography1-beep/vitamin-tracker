import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { formatDate, useT } from "../../i18n";
import { formatShort } from "../../lib/dates";
import { createHapticTicker } from "../../lib/haptics";
import {
  availableMetrics, nearestIndex, niceScale, timePositions, type SessionMetric, type SessionPoint,
} from "../../lib/train/sessionSeries";
import type { LoggedSet, WeightUnit } from "../../lib/train/types";
import { displayLoad, formatAmount, loggedInNote, unitLabel } from "../../lib/train/units";
import { cubicBezier } from "../ScoreRing3D";
import { useReducedMotion } from "../motion/useReducedMotion";
import { PillTabs } from "./PillTabs";
import { chartScrubProps } from "../motion/chartScrub";
import { StepUnder } from "../dither/StepUnder";
import { smoothPath } from "../trends/StockLine";

const HEIGHT = 168;
const PLOT = { left: 44, right: 12, top: 12, bottom: 140 };
const FALLBACK_WIDTH = 320;
const MOVE_MS = 320;
/** Under a dragging finger the marker has to keep up. */
const DRAG_MS = 120;
const sCurve = cubicBezier(0.65, 0, 0.35, 1);

/** Numbers that travel to their targets on the S-curve, retargeting from wherever
 *  they are. Line, dots and marker share it, so they never drift apart. */
function useGlide(target: number[], duration: number): number[] {
  const [shown, setShown] = useState(target);
  const at = useRef(target);
  const ms = useRef(duration);
  ms.current = duration;
  const key = target.join(",");
  useEffect(() => {
    const from = at.current;
    const set = (next: number[]) => { at.current = next; setShown(next); };
    if (ms.current <= 0 || from.length !== target.length) { set(target); return; }
    let raf = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      const p = Math.min(1, Math.max(0, (now - start) / ms.current));
      const k = sCurve(p);
      set(target.map((v, i) => from[i] + (v - from[i]) * k));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return shown.length === target.length ? shown : target;
}

function setsLine(sets: LoggedSet[], unit: WeightUnit, t: ReturnType<typeof useT>): string {
  let unitShown = false;
  let anyApprox = false;
  const parts = sets.map(s => {
    if (!s.load) return String(s.reps);
    const shown = displayLoad(s.load, unit);
    if (shown.approx) anyApprox = true;
    const loadText = unitShown ? formatAmount(shown.amount) : shown.text.replace("≈", "");
    unitShown = true;
    return t("{load} × {reps}", { load: loadText, reps: s.reps });
  });
  return anyApprox ? t("≈ {list}", { list: parts.join(", ") }) : parts.join(", ");
}

function axisDate(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return formatDate(new Date(y, m - 1, d), { month: "short", day: "numeric" });
}

/** One dot per session over time, with a metric switch and a readout for the picked dot. */
export function SessionGraph({ points, total, unit }: { points: SessionPoint[]; total: number; unit: WeightUnit }) {
  const t = useT();
  const reduced = useReducedMotion();
  const names: Record<SessionMetric, string> = {
    volume: t("Volume"), top: t("Top weight"), e1rm: t("Est. 1RM"), sets: t("Sets"), reps: t("Reps"),
  };
  const metrics = availableMetrics(points);
  const [picked, setPicked] = useState<SessionMetric | null>(null);
  const metric = picked && metrics.includes(picked) ? picked : metrics[0];
  const [pickedId, setPickedId] = useState<string | null>(null);
  const found = points.findIndex(p => p.id === pickedId);
  const selected = found >= 0 ? found : points.length - 1;
  const [dragging, setDragging] = useState(false);

  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const values = points.map(p => p.values[metric]);
  const drawn = values.map(v => v !== null);
  const scale = niceScale(values.filter((v): v is number => v !== null), metric === "sets" || metric === "reps");
  const span = width - PLOT.left - PLOT.right;
  // Positions are inset by a dot's radius so the end dots are never clipped.
  const fractions = timePositions(points.map(p => p.date));
  const xOf = (fraction: number) => PLOT.left + 8 + fraction * (span - 16);
  const xs = fractions.map(xOf);
  const yOf = (v: number) => PLOT.bottom - ((v - scale.min) / (scale.max - scale.min || 1)) * (PLOT.bottom - PLOT.top);
  const ys = useGlide(values.map(v => (v === null ? PLOT.bottom : yOf(v))), reduced ? 0 : MOVE_MS);
  const targetValue = values[selected];
  const [markFraction, markY] = useGlide(
    [fractions[selected], targetValue === null ? PLOT.bottom : yOf(targetValue)],
    reduced ? 0 : dragging ? DRAG_MS : MOVE_MS,
  );
  const markX = xOf(markFraction);

  const show = (p: SessionPoint, m: SessionMetric): string => {
    const v = p.values[m];
    if (v === null) return "—";
    if (m === "sets") return t("{count, plural, one {# set} other {# sets}}", { count: v });
    if (m === "reps") return t("{count, plural, one {# rep} other {# reps}}", { count: v });
    const args = { amount: formatAmount(v), unit: unitLabel(unit) };
    return p.approx ? t("≈{amount} {unit}", args) : t("{amount} {unit}", args);
  };
  const meta = (p: SessionPoint) => {
    const note = loggedInNote(p.sets.flatMap(s => (s.load ? [s.load.unit] : [])), unit);
    return t("{count, plural, one {# set} other {# sets}}", { count: p.sets.length }) + (note ? " · " + note : "");
  };

  const ticker = useRef(createHapticTicker());
  const select = (i: number) => {
    if (i < 0 || i === selected) return;
    ticker.current.tick();
    setPickedId(points[i].id);
  };
  const pickAt = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect();
    select(nearestIndex(xs, drawn, (clientX - rect.left) * (rect.width ? width / rect.width : 1)));
  };

  // A finger may be starting a scroll, so touch only selects on a tap or a
  // sideways drag; a mouse selects on press.
  const press = useRef<{ id: number; x: number; y: number; scrubbing: boolean } | null>(null);
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    ticker.current.reset();
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, scrubbing: e.pointerType === "mouse" };
    if (e.pointerType === "mouse") pickAt(e.clientX, e.currentTarget);
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = press.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = Math.abs(e.clientX - p.x);
    if (!p.scrubbing) {
      if (dx < 6 || dx <= Math.abs(e.clientY - p.y)) return;
      p.scrubbing = true;
    }
    if (!dragging && dx >= 6) {
      setDragging(true);
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    }
    pickAt(e.clientX, e.currentTarget);
  };
  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = press.current;
    if (p && p.id === e.pointerId && !p.scrubbing && Math.abs(e.clientY - p.y) < 10) pickAt(e.clientX, e.currentTarget);
    press.current = null;
    setDragging(false);
  };
  const onCancel = () => { press.current = null; setDragging(false); };

  const reachable = drawn.flatMap((d, i) => (d ? [i] : []));
  const tabStop = drawn[selected] ? selected : reachable[reachable.length - 1];
  const onKey = (e: KeyboardEvent<SVGGElement>, i: number) => {
    const at = reachable.indexOf(i);
    let next: number | undefined;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = reachable[Math.max(0, at - 1)];
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = reachable[Math.min(reachable.length - 1, at + 1)];
    else if (e.key === "Home") next = reachable[0];
    else if (e.key === "End") next = reachable[reachable.length - 1];
    else if (e.key === "Enter" || e.key === " ") next = i;
    if (next === undefined) return;
    e.preventDefault();
    select(next);
    e.currentTarget.parentElement?.querySelector<SVGGElement>(`[data-index="${next}"]`)?.focus();
  };

  const line = smoothPath(reachable.map(i => ({ x: xs[i], y: ys[i] })));
  const current = points[selected];
  const tickText = (v: number) => (v >= 10000 ? formatAmount(v / 1000) + "k" : formatAmount(v));
  const last = points.length - 1;

  return <div className="tr-graph">
    <PillTabs label={t("Chart metric")} testId="session-metric" value={metric}
      items={metrics.map(id => ({ id, label: names[id] }))} onChange={setPicked} />

    <div className="tr-graph-readout" aria-live="polite" aria-atomic="true">
      <div key={current.id} className="tr-graph-readout-in">
        <span className="tr-graph-date">{formatShort(current.date)}</span>
        <span className="tr-graph-meta">{meta(current)}</span>
      </div>
      <strong key={current.id + metric} className="tr-graph-value">{show(current, metric)}</strong>
      <div className="tr-graph-sets">
        {/* Unseen copies of every summary hold the tallest height, so picking never shifts the chart. */}
        {points.map(p => <span key={p.id} className="tr-graph-sizer" aria-hidden="true" data-text={setsLine(p.sets, unit, t)} />)}
        <span key={current.id} className="tr-graph-sets-now">{setsLine(current.sets, unit, t)}</span>
      </div>
    </div>

    <div ref={wrap} className="tr-graph-plot">
      <StepUnder runs={[reachable.map(i => ({ x: xs[i], y: yOf(values[i]!) }))]} bottom={PLOT.bottom} drawKey={metric} color="var(--tr-green)"/>
      <svg width="100%" height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} role="group"
        aria-label={t("{metric} by session", { metric: names[metric] })}
        {...chartScrubProps(reachable.length > 1, { onPointerDown: onDown })} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}>
        <g key={metric} className="tr-graph-axis" aria-hidden="true">
          {scale.ticks.map(v => <g key={v}>
            <line className="tr-graph-grid" x1={PLOT.left} x2={width - PLOT.right} y1={yOf(v)} y2={yOf(v)} />
            <text x={PLOT.left - 8} y={yOf(v)} textAnchor="end" dominantBaseline="central">{tickText(v)}</text>
          </g>)}
        </g>
        <g className="tr-graph-dates" aria-hidden="true">
          {last === 0
            ? <text x={xs[0]} y={HEIGHT - 6} textAnchor="middle">{axisDate(points[0].date)}</text>
            : <>
              <text x={PLOT.left} y={HEIGHT - 6} textAnchor="start">{axisDate(points[0].date)}</text>
              <text x={width - PLOT.right} y={HEIGHT - 6} textAnchor="end">{axisDate(points[last].date)}</text>
            </>}
        </g>
        <g className="tr-graph-mark" aria-hidden="true" data-hidden={targetValue === null ? "true" : undefined}>
          <line className="tr-graph-guide" x1={markX} x2={markX} y1={PLOT.top} y2={PLOT.bottom} />
          <circle className="tr-graph-halo" cx={markX} cy={markY} r={11} />
        </g>
        {reachable.length > 1 ? <path className="tr-graph-line" d={line} aria-hidden="true" /> : null}
        {points.map((p, i) => <g key={p.id} className="tr-graph-dot" data-index={i} data-selected={i === selected}
          data-empty={!drawn[i]} role="button" tabIndex={i === tabStop ? 0 : -1}
          aria-pressed={i === selected} aria-hidden={drawn[i] ? undefined : true}
          aria-label={`${formatShort(p.date)}: ${show(p, metric)}. ${setsLine(p.sets, unit, t)}`}
          onClick={() => select(i)} onKeyDown={e => onKey(e, i)}>
          <circle className="tr-graph-ring" cx={xs[i]} cy={ys[i]} r={10} />
          <circle className="tr-graph-point" cx={xs[i]} cy={ys[i]} r={i === selected ? 6 : 4.5} />
        </g>)}
      </svg>
    </div>

    {total > points.length
      ? <p className="tr-graph-caption">{t("Last {count} sessions", { count: points.length })}</p>
      : null}
  </div>;
}
