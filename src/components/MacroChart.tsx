import { useRef, useState, type KeyboardEvent, type TouchEvent } from "react";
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
  ringSectors,
} from "./macroRingLayout";
import "../styles/today-health-and-macro.css";
import { msg, t, useT } from "../i18n";
import { chartScrubProps } from "./motion/chartScrub";
import { stepSpan } from "./dither/steps";
import { Tones, Wash } from "./dither/Tones";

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
 *  changes the data. Two page dots below the chart (no Ring / Bars text
 *  toggle) are usable with a keyboard and a screen reader: each dot is a
 *  button that names the view it opens, and the current one says so. A
 *  horizontal drag stays inside the chart: the tab swipe ignores it. */

export type MacroChartView = "ring" | "bars";

/** A horizontal drag of this many pixels moves to the next page. */
const SWIPE_THRESHOLD = 40;
const AXIS_SLOP = 8;

const PAGES: ReadonlyArray<{ view: MacroChartView; label: string }> = [
  { view: "ring", label: msg("Ring view") },
  { view: "bars", label: msg("Bars view") },
];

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
  const t = useT();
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

  const onDotsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const next: MacroChartView = event.key === "ArrowRight" ? "bars" : "ring";
    showView(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-view-dot="${next}"]`)?.focus();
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
    <section className="mike-macro-card" aria-label={t("Macro split")}>
      <div className="mike-macro-head">
        <h2 className="mike-macro-title">{t("Macro split")}</h2>
      </div>

      {model.message ? <p className="mike-macro-message">{model.message}</p> : null}

      {model.message ? null : (
        <>
          <div
            className="mike-chart-pages"
            data-testid="macro-chart"
            data-view={view}
            {...chartScrubProps(true, { onTouchStart })}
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

          <div
            className="mike-chart-dots"
            role="group"
            aria-label={t("Macro chart pages")}
            data-testid="macro-chart-dots"
            onKeyDown={onDotsKeyDown}
          >
            {PAGES.map((item) => (
              <button
                key={item.view}
                type="button"
                className="mike-chart-dot"
                data-view-dot={item.view}
                aria-label={t(item.label)}
                aria-current={view === item.view ? "true" : undefined}
                onClick={() => showView(item.view)}
              />
            ))}
          </div>
          <p className="mike-note mike-macro-basis" id="macro-share-basis">
            {t("Shares use estimates of 4 kcal/g for protein and carbs and 9 kcal/g for fat. Logged calories use the food sources' reported values.")}
          </p>
        </>
      )}

      <table className="mike-macro-table" aria-label={t("Daily macronutrients")} aria-describedby={model.message ? undefined : "macro-share-basis"}>
        <thead>
          <tr className="mike-macro-legend">
            <th scope="col">{t("Macro")}</th>
            <th scope="col">{t("Logged")}</th>
            <th scope="col">{t("Share")}</th>
            {model.energySuggested != null ? <th scope="col">{t("Suggested")}</th> : null}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row) => (
            <tr key={row.id} className="mike-macro-row" data-macro={row.id}>
              <th scope="row">
                <span className="mike-macro-name">
                  <span className={`mike-macro-swatch is-${macroSlug(row.id)}`} aria-hidden="true" />
                  {row.label}
                </span>
              </th>
              <td className="mike-macro-logged">{row.loggedText}</td>
              <td className="mike-macro-share">{row.shareText}</td>
              {model.energySuggested != null ? <td className="mike-macro-suggested">{row.suggestedText}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** One arc per macro. The table presents all three labels in fixed rows. */
function MacroRing({ model }: { model: MacroSplitModel }) {
  useT();
  const sectors = ringSectors(normalizedShares(model));
  const circumference = 2 * Math.PI * RING_RADIUS;
  const topRow = model.rows
    .filter((row) => row.sharePercent != null)
    .sort((a, b) => (b.sharePercent ?? 0) - (a.sharePercent ?? 0))[0] ?? null;

  const turned = `rotate(-90 ${RING_CENTER_X} ${RING_CENTER_Y})`;
  // The sector is shortened so the next one starts with a hairline gap, exactly as the board draws them.
  const arcs = (part: (from: number, to: number) => readonly [number, number]) => sectors.map((sector) => {
    const [from, to] = part(sector.offset, sector.offset + Math.max(sector.length - SECTOR_GAP, 0));
    return (
      <circle
        key={sector.id}
        className={`mike-ring-arc is-${macroSlug(sector.id)}`}
        cx={RING_CENTER_X}
        cy={RING_CENTER_Y}
        r={RING_RADIUS}
        strokeWidth={RING_BAND}
        strokeDasharray={`${to - from} ${circumference}`}
        strokeDashoffset={-from}
      />
    );
  });

  return (
    <div className="mike-ring">
      <svg
        className="mike-ring-svg"
        viewBox={`0 0 ${RING_VIEW_WIDTH} ${RING_VIEW_HEIGHT}`}
        role="img"
        aria-label={ringLabel(model)}
      >
        <g transform={turned}>
          <circle
            className="mike-ring-track"
            cx={RING_CENTER_X}
            cy={RING_CENTER_Y}
            r={RING_RADIUS}
            strokeWidth={RING_BAND}
          />
          <Wash>{arcs((from, to) => [from, to])}</Wash>
        </g>
        <Tones box={[0, 0, RING_VIEW_WIDTH, RING_VIEW_HEIGHT]}>{(step) => <g transform={turned}>{arcs((from, to) => stepSpan(from, to, step))}</g>}</Tones>
      </svg>
      {topRow ? (
        <div className="mike-ring-center" aria-hidden="true">
          <strong className="mike-ring-center-value">{topRow.shareText}</strong>
          <span className="mike-ring-center-label">{topRow.label}</span>
        </div>
      ) : null}
    </div>
  );
}

function ringLabel(model: MacroSplitModel): string {
  const parts = model.rows
    .filter((row) => row.sharePercent != null)
    .map((row) => `${row.label} ${row.shareText}`);
  if (parts.length === 0) return t("Share of macro calories");
  return t("Share of macro calories: {parts}", { parts: parts.join(", ") });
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
              className={`mike-bar-fill dth-end is-${macroSlug(row.id)}`}
              style={{ width: `${row.shareFillPercent}%` }}
            />
          </span>
        </div>
      ))}
    </div>
  );
}
