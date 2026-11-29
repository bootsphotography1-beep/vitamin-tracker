import { useRef, useState, type TouchEvent } from "react";
import { formatLong } from "../lib/dates";
import type { DashboardHabits } from "../lib/dashboardInsights";
import type { DayTotals, NutrientTotal } from "../lib/nutrition";
import type { NutritionTargets } from "../lib/nutritionTargets";
import type { DiaryNutrientPreviewModel, DiaryPreviewReading } from "./diaryNutrientPreviewModel";
import { formatAmountWithUnit, formatGroupedInteger } from "./macroTotalsModel";
import "../styles/mike-daily-flow.css";
import "../styles/mike-dashboard.css";

export interface DiaryNutrientPreviewProps {
  model: DiaryNutrientPreviewModel;
  totals: DayTotals["totals"];
  targets: NutritionTargets;
  hasEntries: boolean;
  referenceLabel: string;
  usesDri?: boolean;
  habits: DashboardHabits;
  selectedDate: string;
  onHabitSelect: (dateKey: string) => void;
  onSeeAll: () => void;
}

const SLIDES = ["Food Log Focus", "Nutrition Habits", "Micronutrients"];
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];
const ARC_PATH = "M30.16 117.84 A62 62 0 1 1 117.84 117.84";
const MACROS = [
  { id: "protein", label: "Protein", color: "var(--mike-teal)" },
  { id: "totalFat", label: "Fat", color: "var(--mike-coral)" },
  { id: "carbohydrates", label: "Carbs", color: "var(--mike-amber)" },
] as const;

type Mode = "consumed" | "remaining";

function completeAmount(total: NutrientTotal, hasEntries: boolean): number | null {
  if (!hasEntries) return 0;
  return total.complete ? total.sum : null;
}

function ReadingCell({ reading }: { reading: DiaryPreviewReading }) {
  return (
    <div
      className="mike-daily-reading"
      data-nutrient={reading.id}
      data-status={reading.status}
      data-partial={reading.partial || undefined}
      title={reading.partial ? "Partial food data" : undefined}
    >
      <p className="mike-daily-reading-label">{reading.label}</p>
      <p className="mike-daily-reading-amount">{reading.text}</p>
      <span className="mike-daily-reading-track" aria-hidden="true">
        <span className={`mike-daily-reading-fill is-${reading.status}`} style={{ transform: `scaleX(${reading.fill})` }} />
      </span>
    </div>
  );
}

export function DiaryNutrientPreview({
  model, totals, targets, hasEntries, referenceLabel, usesDri, habits, selectedDate, onHabitSelect, onSeeAll,
}: DiaryNutrientPreviewProps) {
  const [slide, setSlide] = useState(0);
  const [direction, setDirection] = useState<"next" | "prev" | undefined>();
  const [mode, setMode] = useState<Mode>("consumed");
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const consumed = completeAmount(totals.energy, hasEntries);
  const remaining = consumed === null ? null : targets.energy - consumed;
  const remainingValue = remaining === null ? null : Math.abs(remaining);
  const isOver = remaining !== null && remaining < 0;
  const remainingLabel = isOver ? "Over target" : "Remaining";
  // The left stat reads the concise "{over} Over" so the over-target state
  // never shows a negative number or a wordy sign-off.
  const overLabel = "Over";
  const progress = consumed === null ? 0 : Math.min(100, consumed / targets.energy * 100);
  const arcColor = isOver ? "var(--mike-coral)" : "var(--mike-arc-accent, var(--mike-teal))";
  const isConsumed = mode === "consumed";

  const goToSlide = (next: number) => {
    if (next < 0 || next >= SLIDES.length || next === slide) return;
    setDirection(next > slide ? "next" : "prev");
    setSlide(next);
  };

  const onTouchStart = (event: TouchEvent<HTMLElement>) => {
    touchStart.current = null;
    const target = event.target instanceof Element ? event.target : null;
    const calendar = target?.closest(".mike-habits-scroll");
    if (event.touches.length !== 1 || target?.closest("button") ||
      (calendar && calendar.scrollWidth > calendar.clientWidth)) return;
    const touch = event.touches[0];
    touchStart.current = { x: touch.clientX, y: touch.clientY };
  };

  const onTouchEnd = (event: TouchEvent<HTMLElement>) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (!start || !event.changedTouches.length) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 36 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    goToSlide(dx < 0 ? slide + 1 : slide - 1);
  };

  return (
    <section
      className="mike-daily-card mike-dashboard-summary"
      aria-label="Daily nutrition summary"
      data-testid="diary-nutrient-preview"
      data-page-swipe-ignore
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => { touchStart.current = null; }}
    >
      <div className="mike-daily-card-head">
        <button type="button" className="mike-daily-card-targets-btn" onClick={onSeeAll}>
          <span className="mike-daily-card-kicker">Targets</span>
          <span className="mike-daily-card-chevron" aria-hidden="true">›</span>
        </button>
        <p
          className="mike-daily-card-kcal mike-daily-card-kcal--inline"
          data-testid="diary-total-logged-badge"
          aria-label={hasEntries && consumed === null ? "Total calories unavailable" : undefined}
        >
          {hasEntries ? `${formatGroupedInteger(consumed)} kcal` : "No calories logged"}
        </p>
      </div>
      <div className="mike-dnp-slide" key={slide} data-dir={direction}>
        <h2 className="mike-slide-heading">{SLIDES[slide]}</h2>
        {slide === 0 ? (
          <div data-testid="diary-slide-macros">
            <div className="mike-arc-row">
              <div className="mike-arc-stat">
                <span className={`mike-arc-num${isConsumed && isOver ? " is-over" : ""}`}>{formatGroupedInteger(isConsumed ? remainingValue : consumed)}</span>
                <span className={`mike-arc-label${isConsumed && isOver ? " is-over" : ""}`}>
                  {isConsumed ? (isOver ? overLabel : remainingLabel) : "Consumed"}
                </span>
              </div>
              <div className="mike-arc-center">
                <svg className="mike-arc-svg" viewBox="0 0 148 148" aria-hidden="true">
                  <path d={ARC_PATH} fill="none" stroke="var(--mike-quiet)" strokeWidth="10" strokeLinecap="round" />
                  {progress > 0 ? (
                    <path
                      d={ARC_PATH}
                      fill="none"
                      stroke={arcColor}
                      strokeWidth="10"
                      strokeLinecap="round"
                      pathLength="100"
                      strokeDasharray={`${progress} 100`}
                    />
                  ) : null}
                </svg>
                <div className="mike-arc-inner">
                  <span className={`mike-arc-inner-num${!isConsumed && isOver ? " is-over" : ""}`}>{formatGroupedInteger(isConsumed ? consumed : remainingValue)}</span>
                  <span className={`mike-arc-inner-label${!isConsumed && isOver ? " is-over" : ""}`}>{isConsumed ? "Consumed" : remainingLabel}</span>
                </div>
              </div>
              <div className="mike-arc-stat">
                <span className="mike-arc-num">{formatGroupedInteger(targets.energy)}</span>
                <span className="mike-arc-label">Target</span>
              </div>
            </div>
            <div className="mike-macro-bars">
              {MACROS.map(({ id, label, color }) => {
                const amount = completeAmount(totals[id], hasEntries);
                const goal = targets[id];
                const remaining = amount === null ? null : goal - amount;
                const text = isConsumed
                  ? `${formatAmountWithUnit(amount, "g").replace(/ g$/, "")} / ${formatAmountWithUnit(goal, "g")}`
                  : remaining === null
                    ? "—"
                    : `${formatAmountWithUnit(Math.abs(remaining), "g")} ${remaining < 0 ? "over" : "left"}`;
                return (
                  <div key={id} className="mike-macro-col" data-macro={id}>
                    <span className="mike-macro-label">{label}</span>
                    <span className="mike-macro-track" aria-hidden="true">
                      {amount !== null && goal > 0 ? (
                        <span className="mike-macro-fill" style={{ background: color, transform: `scaleX(${Math.min(1, amount / goal)})` }} />
                      ) : null}
                    </span>
                    <span className="mike-macro-readout">{text}</span>
                  </div>
                );
              })}
            </div>
            <div className="mike-mode-switcher" role="group" aria-label="Nutrition totals display">
              {(["consumed", "remaining"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  className="mike-mode-pill"
                  data-testid={`dashboard-mode-${option}`}
                  aria-pressed={mode === option}
                  onClick={() => setMode(option)}
                >
                  {option === "consumed" ? "Consumed" : "Remaining"}
                </button>
              ))}
            </div>
            {usesDri && !model.usesPersonalizedTargets ? (
              <p className="mike-daily-reference">
                DRI Carbs (130 g RDA) is an adult minimum. Protein (50 g) and Fat (78 g) reflect the 10% and 35% AMDR bounds of a 2,000 kcal reference.
              </p>
            ) : null}
          </div>
        ) : slide === 1 ? (
          <div data-testid="diary-slide-habits">
            <p className="mike-habit-range">{habits.rangeLabel}</p>
            <div className="mike-habits-scroll">
              <div className="mike-habits-grid">
                {habits.days.map((day) => (
                  <button
                    key={day.dateKey}
                    type="button"
                    className="mike-habit-cell"
                    disabled={day.status === "future"}
                    data-date={day.dateKey}
                    onClick={() => onHabitSelect(day.dateKey)}
                    aria-current={day.isToday ? "date" : undefined}
                    aria-pressed={selectedDate === day.dateKey}
                    aria-label={`${formatLong(day.dateKey)}, ${day.status === "logged" ? "food logged" : day.status === "future" ? "future" : "no food logged"}`}
                  >
                    <span className={`mike-habit-ring is-${day.status}`}>{day.dayNumber}</span>
                    {day.isToday ? <span className="mike-habit-today-dot" aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
              <div className="mike-habit-weekdays" aria-hidden="true">
                {WEEKDAYS.map((label, index) => <span key={index}>{label}</span>)}
              </div>
            </div>
            <div className="mike-habit-footer">
              <span><strong>{habits.thisWeek}/7</strong> this week · <strong>{habits.allTime}</strong> all time</span>
              <button type="button" className="mike-insight-chevron" aria-label="Open nutrients" onClick={onSeeAll}>›</button>
            </div>
          </div>
        ) : (
          <div className="mike-daily-micros-slide" data-testid="diary-slide-micros">
            <div className="mike-daily-card-readings mike-daily-card-readings--micro">
              {[...model.readings, ...model.extendedReadings].map((reading) => <ReadingCell key={reading.id} reading={reading} />)}
            </div>
            <div className="mike-daily-card-foot">
              <p className="mike-daily-reference">{referenceLabel}</p>
              {model.hasMissingAmounts || !hasEntries ? (
                <p className="mike-daily-reference">
                  {hasEntries ? "A dash means no foods reported an amount." : "Nothing logged for this day yet."}
                </p>
              ) : null}
            </div>
          </div>
        )}
      </div>
      <div className="mike-carousel-pager" role="group" aria-label="Daily summary pages">
        <button type="button" className="mike-carousel-arrow" aria-label="Previous summary view" disabled={slide === 0} onClick={() => goToSlide(slide - 1)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
        </button>
        <div className="mike-carousel-dots">
          {SLIDES.map((title, index) => (
            <button key={title} type="button" className="mike-carousel-dot" aria-label={title} aria-current={index === slide ? "true" : undefined} onClick={() => goToSlide(index)} />
          ))}
        </div>
        <button type="button" className="mike-carousel-arrow" aria-label="Next summary view" disabled={slide === SLIDES.length - 1} onClick={() => goToSlide(slide + 1)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
        </button>
      </div>
    </section>
  );
}
