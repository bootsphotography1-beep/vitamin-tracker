import { useEffect, useMemo, useState } from "react";
import { formatDate, lowerInSentence, t, useT } from "../../i18n";
import { haptic } from "../../lib/haptics";
import { FOCUS_AXES, formatFocusSets, muscleFocus, type FocusPeriod } from "../../lib/train/muscleFocus";
import type { WorkoutSession } from "../../lib/train/types";
import { useReducedMotion } from "../motion/useReducedMotion";
import { TrendTile } from "../trends/TrendTile";
import { PillTabs } from "./PillTabs";
import "./polish.css";
import "./focus.css";

/* Build 158 · Trends "Muscle focus": a polar-area chart (moved from the Train hub,
 * where the muscle map now lives). One wedge per muscle
 * group; each wedge reaches out from the centre in proportion to how much of the
 * period's training went to it (radius by the square root, so the area is true to
 * the sets). Weekly and Monthly rundowns, from logged workouts only.
 *
 * Build 180: on Trends it is a square holding the bare wheel and the top
 * muscle; the square opens into the full chart.
 *
 * Motion: every wedge is drawn at full size and scaled from the centre, so only
 * transform animates. Wedges grow out on a springy stagger as the card opens,
 * and glide to new sizes when the period changes (CSS transitions retarget
 * mid-flight). Reduced motion swaps the travel for a fade. */

const SIZE = 300;
const C = SIZE / 2;
const R = 100;
const LABEL_R = 126;
const RINGS = [0.25, 0.5, 0.75, 1];
const STEP = (Math.PI * 2) / FOCUS_AXES.length;
const GAP = 0.035;

function point(angle: number, radius: number): [number, number] {
  return [C + Math.cos(angle) * radius, C + Math.sin(angle) * radius];
}

function axisAngle(index: number): number {
  return -Math.PI / 2 + index * STEP;
}

/** The wedge for axis `index`: full size in the card, where it is scaled to its value. */
function wedgePath(index: number, radius = R): string {
  const mid = axisAngle(index);
  const a0 = mid - STEP / 2 + GAP;
  const a1 = mid + STEP / 2 - GAP;
  const [x0, y0] = point(a0, radius);
  const [x1, y1] = point(a1, radius);
  const r = +radius.toFixed(2);
  return `M ${C} ${C} L ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
}

function shortDay(day: string): string {
  return formatDate(new Date(day + "T12:00"), { month: "short", day: "numeric" });
}

function rangeLabel(period: FocusPeriod, start: string, end: string): string {
  if (period === "month") return formatDate(new Date(start + "T12:00"), { month: "long" });
  const a = new Date(start + "T12:00"), b = new Date(end + "T12:00");
  return t("{start} – {end}", { start: shortDay(start), end: a.getMonth() === b.getMonth() ? String(b.getDate()) : shortDay(end) });
}

function Rings() {
  return (
    <g className="tr-focus-grid" aria-hidden="true">
      {RINGS.map((k) => <circle key={k} cx={C} cy={C} r={R * k} />)}
      {FOCUS_AXES.map((_, i) => {
        const [x, y] = point(axisAngle(i) - STEP / 2, R);
        return <line key={i} x1={C} y1={C} x2={x} y2={y} />;
      })}
    </g>
  );
}

export function MuscleFocusCard({ sessions, today }: { sessions: readonly WorkoutSession[]; today: string }) {
  const t = useT();
  const [period, setPeriod] = useState<FocusPeriod>("week");
  const focus = useMemo(() => muscleFocus(sessions, today, period), [sessions, today, period, t]);
  const top = focus.axes.find((a) => a.id === focus.ranking[0]);

  return (
    <TrendTile id="muscle_focus" testId="trends-muscle-focus" title={t("Muscle focus")} scope="tr trends-focus"
      label={`${t("Muscle focus")}, ${top?.label ?? t("No sets logged yet")}`}
      expanded={() => <FocusDetail sessions={sessions} today={today} period={period} onPeriod={setPeriod} />}>
      <span className="tt-plot tr-focus-mini">
        {/* The wheel alone, cropped to its outer ring. */}
        <svg viewBox={`${C - R - 2} ${C - R - 2} ${R * 2 + 4} ${R * 2 + 4}`} aria-hidden="true">
          <Rings />
          {focus.axes.map((axis, i) => axis.sets > 0 && (
            <path key={axis.id} className="tr-focus-mini-wedge" data-top={axis.id === top?.id ? "true" : undefined}
              d={wedgePath(i, R * Math.sqrt(axis.reach))} style={{ opacity: 0.42 + 0.58 * axis.reach }} />
          ))}
        </svg>
      </span>
      <span className="tt-note tr-tile-muscle">{top?.label ?? t("No sets yet")}</span>
    </TrendTile>
  );
}

function FocusDetail({ sessions, today, period, onPeriod }: {
  sessions: readonly WorkoutSession[]; today: string; period: FocusPeriod; onPeriod: (period: FocusPeriod) => void;
}) {
  const t = useT();
  const reduced = useReducedMotion();
  const [picked, setPicked] = useState<string | null>(null);
  const focus = useMemo(() => muscleFocus(sessions, today, period), [sessions, today, period, t]);
  /** Wedges stay folded into the centre while the card starts to open, then grow out with it. */
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), 140);
    return () => window.clearTimeout(timer);
  }, []);
  // A wedge picked in one period may be empty in the other.
  useEffect(() => {
    if (picked && !focus.ranking.includes(picked)) setPicked(null);
  }, [focus, picked]);

  const top = focus.ranking[0] ? focus.axes.find((a) => a.id === focus.ranking[0])! : null;
  const least = focus.ranking.length > 1 ? focus.axes.find((a) => a.id === focus.ranking[focus.ranking.length - 1])! : null;
  const pickedAxis = picked ? focus.axes.find((a) => a.id === picked) ?? null : null;
  const empty = focus.ranking.length === 0;
  const pick = (id: string) => {
    haptic("selection");
    setPicked((cur) => (cur === id ? null : id));
  };

  return (
    <div className="tr-focus" data-period={period} data-shown={shown ? "true" : "false"} data-still={reduced ? "true" : undefined}>
      <div className="tr-focus-bar">
        <PillTabs
          label={t("Muscle focus period")}
          testId="trends-muscle-focus-period"
          value={period}
          onChange={(next) => { setPicked(null); onPeriod(next); }}
          items={[{ id: "week", label: t("Weekly") }, { id: "month", label: t("Monthly") }]}
        />
        <p key={period} className="tt-sub tr-swap">{rangeLabel(period, focus.start, focus.end)}</p>
      </div>
      <div className="tr-focus-chart">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={empty ? t("No sets logged yet") : focus.axes
          .filter((a) => a.sets > 0).map((a) => `${a.label} ${formatFocusSets(a.sets)}`).join(", ")}>
          <Rings />
          <g className="tr-focus-wedges">
            {focus.axes.map((axis, i) => {
              // Square root: the wedge's area, not its reach, is true to the sets.
              const k = shown ? Math.sqrt(axis.reach) : 0;
              const rank = focus.ranking.indexOf(axis.id);
              return (
                <path
                  key={axis.id}
                  d={wedgePath(i)}
                  className="tr-focus-wedge"
                  data-axis={axis.id}
                  data-top={rank === 0 ? "true" : undefined}
                  data-picked={picked === axis.id ? "true" : undefined}
                  data-dim={picked && picked !== axis.id ? "true" : undefined}
                  style={{
                    transform: `scale(${k.toFixed(4)})`,
                    transitionDelay: reduced ? "0ms" : `${i * 34}ms`,
                    opacity: axis.sets > 0 ? 0.42 + 0.58 * axis.reach : 0,
                  }}
                  onClick={axis.sets > 0 ? () => pick(axis.id) : undefined}
                />
              );
            })}
          </g>
          <g className="tr-focus-labels" aria-hidden="true">
            {focus.axes.map((axis, i) => {
              const [x, y] = point(axisAngle(i), LABEL_R);
              return (
                <text key={axis.id} x={x} y={y} textAnchor="middle" dominantBaseline="middle"
                  data-worked={axis.sets > 0 ? "true" : undefined} data-picked={picked === axis.id ? "true" : undefined}
                  onClick={axis.sets > 0 ? () => pick(axis.id) : undefined}>
                  {axis.label}
                </text>
              );
            })}
          </g>
          {empty ? null : <circle className="tr-focus-hub" cx={C} cy={C} r={3} aria-hidden="true" />}
        </svg>
        {empty ? (
          <p className="tr-focus-empty" data-testid="trends-muscle-focus-empty">
            {period === "week" ? t("No workouts logged this week yet") : t("No workouts logged this month yet")}
          </p>
        ) : null}
      </div>
      <div className="tr-focus-foot" aria-live="polite">
        {pickedAxis ? (
          <p data-testid="trends-muscle-focus-picked"><b>{pickedAxis.label}</b> · {formatFocusSets(pickedAxis.sets)} · {t("{percent}% of your sets", { percent: Math.round(pickedAxis.share * 100) })}</p>
        ) : top ? (
          <p data-testid="trends-muscle-focus-summary">
            {least
              ? t.rich("Most work went to <b>{top}</b> ({sets}), least to <b>{least}</b>.", { b: (s) => <b>{s}</b> }, { top: lowerInSentence(top.label), sets: formatFocusSets(top.sets), least: lowerInSentence(least.label) })
              : t.rich("Most work went to <b>{top}</b> ({sets}).", { b: (s) => <b>{s}</b> }, { top: lowerInSentence(top.label), sets: formatFocusSets(top.sets) })}{" "}
            {t("{count, plural, one {# workout} other {# workouts}}", { count: focus.workouts })}.
          </p>
        ) : (
          <p>{t("Finish a workout and each muscle group grows out from the center by how much you trained it.")}</p>
        )}
      </div>
    </div>
  );
}
