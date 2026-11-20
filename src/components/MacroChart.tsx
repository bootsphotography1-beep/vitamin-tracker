import { useRef, useState, type TouchEvent } from "react";
import "../styles/mike-nutrition-charts.css";
import "../styles/mike-daily-flow.css";
import { useReducedMotion } from "./motion/useReducedMotion";
import { macroSlug, normalizedShares, type MacroSplitModel } from "./macroTotalsModel";
import {
  RING_BAND,
  RING_CENTER_X,
  RING_CENTER_Y,
  RING_RADIUS,
  RING_VIEW_HEIGHT,
  RING_VIEW_WIDTH,
  SECTOR_GAP,
  ringLabels,
  ringSectors,
} from "./macroRingLayout";

/** The Macro split card (docs/design/mike-daily-flow/README.md ·
 *  "Nutrients uses a two-page horizontal chart region of equal height").
 *
 *  The card shows ONE day: the logged grams, the share of macro calories
 *  those grams carry, and the suggested grams. The chart is a two-page
 *  region of EQUAL HEIGHT — the ring first, the bars second — that a
 *  horizontal swipe moves between. A vertical drag is never captured: the
 *  page keeps scrolling.
 *
 *  The two pages are the same numbers drawn two ways, so switching never
 *  changes the data. The two dots below the chart are real buttons (so the
 *  pages work with a keyboard and a screen reader) and each one names the
 *  view it opens. */

export type MacroChartView = "ring" | "bars";

/** A horizontal drag of this many pixels moves to the next page. */
const SWIPE_THRESHOLD = 40;
const AXIS_SLOP = 8;

interface ChartSwipe {
  id: number;
  x: number;
  y: number;
  axis: "horizontal" | "vertical" | null;
  baseOffset: number;
}

export interface MacroChartProps {
  model: MacroSplitModel;
}

export function MacroChart({ model }: MacroChartProps) {
  const [view, setView] = useState<MacroChartView>("ring");
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const touchStart = useRef<ChartSwipe | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const page = view === "ring" ? 0 : 1;

  const cancelSwipe = () => {
    touchStart.current = null;
    setDragOffset(null);
  };

  const showView = (next: MacroChartView) => {
    cancelSwipe();
    setView(next);
  };

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (event.touches.length !== 1) {
      cancelSwipe();
      return;
    }
    const touch = event.touches[0];
    touchStart.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, axis: null, baseOffset: 0 };
  };

  const onTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    if (!start || start.axis === "vertical") return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== start.id) {
      cancelSwipe();
      return;
    }

    const viewport = event.currentTarget;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const width = viewport.clientWidth;
    if (!start.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_SLOP) return;
      start.axis = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
      if (start.axis === "vertical") return;
      // Pick up from the painted position if the previous page is still settling.
      const paintedX = track.current?.getBoundingClientRect().left ?? viewport.getBoundingClientRect().left;
      start.baseOffset = paintedX - viewport.getBoundingClientRect().left + page * width;
    }
    if (!reduced) {
      setDragOffset(Math.min(page * width, Math.max((page - 1) * width, dx + start.baseOffset)));
    }
  };

  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    cancelSwipe();
    if (!start || start.axis === "vertical" || event.touches.length !== 0) return;
    const touch = Array.from(event.changedTouches).find((item) => item.identifier === start.id);
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < SWIPE_THRESHOLD || (start.axis === null && Math.abs(dx) <= Math.abs(dy))) return;
    setView(dx < 0 ? "bars" : "ring");
  };

  return (
    <section className="mike-macro-card" aria-label="Macro split">
      <div className="mike-macro-head">
        <h2 className="mike-macro-title">Macro split</h2>
      </div>

      {model.message ? <p className="mike-macro-message">{model.message}</p> : null}

      {model.message ? null : (
        <>
          <div
            className="mike-chart-pages"
            data-testid="macro-chart"
            data-view={view}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={cancelSwipe}
          >
            <div
              ref={track}
              className="mike-chart-track"
              data-dragging={dragOffset !== null && !reduced}
              style={{ transform: `translateX(calc(${-page * 100}% + ${reduced ? 0 : dragOffset ?? 0}px))` }}
            >
              <div className="mike-chart-page" data-page="ring" aria-hidden={view !== "ring"}>
                <MacroRing model={model} />
              </div>
              <div className="mike-chart-page" data-page="bars" aria-hidden={view !== "bars"}>
                <MacroBars model={model} />
              </div>
            </div>
          </div>

          <div className="mike-chart-dots" role="group" aria-label="Chart pages">
            <button
              type="button"
              className={`mike-chart-dot${view === "ring" ? " is-active" : ""}`}
              aria-label="Ring view"
              aria-current={view === "ring" ? "true" : undefined}
              onClick={() => showView("ring")}
            />
            <button
              type="button"
              className={`mike-chart-dot${view === "bars" ? " is-active" : ""}`}
              aria-label="Bars view"
              aria-current={view === "bars" ? "true" : undefined}
              onClick={() => showView("bars")}
            />
          </div>
        </>
      )}

      <div className="mike-macro-legend" role="presentation">
        <span>Macro</span>
        <span>Logged</span>
        <span className="is-right">Share</span>
        <span className="is-right">Suggested</span>
      </div>

      {model.rows.map((row) => (
        <div key={row.id} className="mike-macro-row" data-macro={row.id}>
          <span className="mike-macro-name">
            <span className={`mike-macro-swatch is-${macroSlug(row.id)}`} aria-hidden="true" />
            {row.label}
          </span>
          <span className="mike-macro-logged">{row.loggedText}</span>
          <span className="mike-macro-share">{row.shareText}</span>
          <span className="mike-macro-suggested">{row.suggestedText}</span>
        </div>
      ))}
    </section>
  );
}

/** The ring: one arc per macro, from twelve o'clock, clockwise.
 *
 *  The centre stays EMPTY, and every macro's name and share sit OUTSIDE
 *  the ring, beside the sector they belong to. */
function MacroRing({ model }: { model: MacroSplitModel }) {
  const sectors = ringSectors(normalizedShares(model));
  const labels = ringLabels(sectors, model.rows);
  const circumference = 2 * Math.PI * RING_RADIUS;

  return (
    <div className="mike-ring">
      <svg
        className="mike-ring-svg"
        viewBox={`0 0 ${RING_VIEW_WIDTH} ${RING_VIEW_HEIGHT}`}
        role="img"
        aria-label={ringLabel(model)}
      >
        <g transform={`rotate(-90 ${RING_CENTER_X} ${RING_CENTER_Y})`}>
          <circle
            className="mike-ring-track"
            cx={RING_CENTER_X}
            cy={RING_CENTER_Y}
            r={RING_RADIUS}
            strokeWidth={RING_BAND}
          />
          {sectors.map((sector) => (
            <circle
              key={sector.id}
              className={`mike-ring-arc is-${macroSlug(sector.id)}`}
              cx={RING_CENTER_X}
              cy={RING_CENTER_Y}
              r={RING_RADIUS}
              strokeWidth={RING_BAND}
              // The sector is shortened so the next one starts with a
              // hairline gap, exactly as the board draws them.
              strokeDasharray={`${Math.max(sector.length - SECTOR_GAP, 0)} ${circumference}`}
              strokeDashoffset={-sector.offset}
            />
          ))}
        </g>
      </svg>

      {labels.map((label) => (
        <div
          key={label.id}
          className={`mike-ring-label is-${macroSlug(label.id)}`}
          data-macro={label.id}
          data-anchor={label.anchor}
          style={{
            left: `${(label.x / RING_VIEW_WIDTH) * 100}%`,
            top: `${(label.y / RING_VIEW_HEIGHT) * 100}%`,
          }}
        >
          <span className="mike-ring-label-name">{label.label}</span>
          <span className="mike-ring-label-value">{label.percentText}</span>
        </div>
      ))}
    </div>
  );
}

function ringLabel(model: MacroSplitModel): string {
  const parts = model.rows
    .filter((row) => row.sharePercent != null)
    .map((row) => `${row.label} ${row.shareText}`);
  if (parts.length === 0) return "Share of macro calories";
  return `Share of macro calories: ${parts.join(", ")}`;
}

/** The same numbers as horizontal bars, with the share at the right of
 *  each bar. */
function MacroBars({ model }: { model: MacroSplitModel }) {
  return (
    <div className="mike-chart-bars">
      {model.rows.map((row) => (
        <div key={row.id} className="mike-bar-row" data-macro={row.id}>
          <div className="mike-bar-head">
            <span className="mike-bar-label">{row.label}</span>
            <span className={`mike-bar-value is-${macroSlug(row.id)}`}>{row.shareText}</span>
          </div>
          <span className="mike-bar-track" role="presentation">
            <span
              className={`mike-bar-fill is-${macroSlug(row.id)}`}
              style={{ width: `${row.shareFillPercent}%` }}
            />
          </span>
        </div>
      ))}
    </div>
  );
}
