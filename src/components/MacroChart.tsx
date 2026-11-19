import { useRef, useState, type TouchEvent } from "react";
import "../styles/mike-nutrition-charts.css";
import {
  MACRO_IDS,
  macroSlug,
  normalizedShares,
  type MacroSplitModel,
} from "./macroTotalsModel";

/** The Macro split card (Figma 96:2112 pie, 96:2195 bars).
 *
 *  The card shows ONE day: the logged grams, the share of macro calories
 *  those grams carry, and the suggested grams. Pie and Bars are the same
 *  numbers drawn two ways, so switching never changes the data.
 *
 *  The toggle is two real buttons (so it works with a keyboard and a
 *  screen reader); a horizontal swipe on the chart surface is the optional
 *  shortcut. A vertical drag is never captured — the page keeps scrolling. */

export type MacroChartView = "pie" | "bars";

/** The ring's geometry, taken from the board's ring track: a 134px ring
 *  whose inner radius is 0.76 of the outer one (a 16px band), so the
 *  stroke sits on a radius of 59px. */
const RING_SIZE = 134;
const RING_RADIUS = 59;
const RING_BAND = 16;

/** The hairline gap the board leaves between two valid sectors. */
const SECTOR_GAP = 2;

/** A horizontal drag of this many pixels switches the chart. */
const SWIPE_THRESHOLD = 40;

export interface MacroChartProps {
  model: MacroSplitModel;
}

export function MacroChart({ model }: MacroChartProps) {
  const [view, setView] = useState<MacroChartView>("pie");
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.changedTouches[0];
    touchStart.current = { x: touch.clientX, y: touch.clientY };
  };

  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // A vertical drag belongs to the page, never to the chart.
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return;
    setView(dx < 0 ? "bars" : "pie");
  };

  return (
    <section className="mike-macro-card" aria-label="Macro split">
      <div className="mike-macro-head">
        <h2 className="mike-macro-title">Macro split</h2>
        <div className="mike-chart-toggle" role="group" aria-label="Chart view">
          <button
            type="button"
            className={`mike-chart-toggle-btn${view === "pie" ? " is-active" : ""}`}
            aria-pressed={view === "pie"}
            onClick={() => setView("pie")}
          >
            Pie
          </button>
          <button
            type="button"
            className={`mike-chart-toggle-btn${view === "bars" ? " is-active" : ""}`}
            aria-pressed={view === "bars"}
            onClick={() => setView("bars")}
          >
            Bars
          </button>
        </div>
      </div>

      {model.message ? <p className="mike-macro-message">{model.message}</p> : null}

      {model.message ? null : (
        <div
          className="mike-chart-surface"
          data-testid="macro-chart"
          data-view={view}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {view === "pie" ? <MacroPie model={model} /> : <MacroBars model={model} />}
        </div>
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

/** The donut: one arc per macro, from twelve o'clock, clockwise. */
function MacroPie({ model }: { model: MacroSplitModel }) {
  const shares = normalizedShares(model);
  const circumference = 2 * Math.PI * RING_RADIUS;
  let consumed = 0;

  return (
    <div className="mike-chart-pie">
      <svg
        className="mike-pie"
        width={RING_SIZE}
        height={RING_SIZE}
        viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
        role="img"
        aria-label={pieLabel(model)}
      >
        <g transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}>
          <circle
            className="mike-pie-track"
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            strokeWidth={RING_BAND}
          />
          {shares
            ? MACRO_IDS.map((id) => {
                const length = (shares[id] / 100) * circumference;
                // The sector is shortened so the next one starts with a
                // hairline gap, exactly as the board draws them.
                const dash = `${Math.max(length - SECTOR_GAP, 0)} ${circumference}`;
                const offset = -consumed;
                consumed += length;
                return (
                  <circle
                    key={id}
                    className={`mike-pie-arc is-${macroSlug(id)}`}
                    cx={RING_SIZE / 2}
                    cy={RING_SIZE / 2}
                    r={RING_RADIUS}
                    strokeWidth={RING_BAND}
                    strokeDasharray={dash}
                    strokeDashoffset={offset}
                  />
                );
              })
            : null}
        </g>
      </svg>
      <p className="mike-pie-center">
        <span className="mike-pie-center-title">% of</span>
        <span className="mike-pie-center-sub">macro calories</span>
      </p>
    </div>
  );
}

function pieLabel(model: MacroSplitModel): string {
  const parts = model.rows
    .filter((row) => row.sharePercent != null)
    .map((row) => `${row.label} ${row.shareText}`);
  if (parts.length === 0) return "Share of macro calories";
  return `Share of macro calories: ${parts.join(", ")}`;
}

/** The same numbers as horizontal bars on a 100% track. */
function MacroBars({ model }: { model: MacroSplitModel }) {
  return (
    <div className="mike-chart-bars">
      {model.rows.map((row) => (
        <div key={row.id} className="mike-bar-row">
          <span className="mike-bar-label">{row.label}</span>
          <span className="mike-bar-track" role="presentation">
            <span
              className={`mike-bar-fill is-${macroSlug(row.id)}`}
              style={{ width: `${row.shareFillPercent}%` }}
            />
          </span>
          <span className="mike-bar-value">{row.shareText}</span>
        </div>
      ))}
    </div>
  );
}
