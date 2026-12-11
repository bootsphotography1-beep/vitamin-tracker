import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import "../../styles/v7/v7.css";
import "../../styles/v7/when-control.css";
import { Icon } from "../ui/Icon";
import { Num } from "./Num";
import { haptic } from "../../lib/haptics";
import { addDays, isFuture } from "../../lib/dates";
import { MEALS, type MealSlot } from "../../lib/nutrition";
import { clockLabel, dayName, timeInputOf, whenLabel, type LogWhen } from "../../lib/logWhen";

const MEAL_LABEL: Record<MealSlot, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snacks: "Snacks" };

/** The When control: the meal and the time a food is logged at, as two pills that open one sheet.
 *  The same control sits under the close button in every log flow (Log food, the amount screen,
 *  Quick add, copying a meal), so the meal and the time can always be changed before Log Foods.
 *  An empty `time` means "now" and keeps following the clock. */
export function WhenControl({
  value,
  onChange,
  dateLocked = false,
  testId = "when",
}: {
  value: LogWhen;
  onChange: (next: Partial<LogWhen>) => void;
  /** Hide the day stepper (an already-logged entry stays on its day). */
  dateLocked?: boolean;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const mealPill = useRef<HTMLButtonElement>(null);
  const timePill = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const show = (from: HTMLButtonElement | null) => {
    haptic("light");
    opener.current = from;
    setOpen(true);
  };
  const close = useCallback(() => {
    setOpen(false);
    opener.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    sheetRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The sheet owns Escape: only it closes, not the whole Log sheet.
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, close]);

  const pickMeal = (next: MealSlot) => {
    if (next === value.meal) return;
    haptic("selection");
    onChange({ meal: next });
  };
  const onMealKey = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = MEALS[(index + step + MEALS.length) % MEALS.length];
    pickMeal(next.id);
    window.requestAnimationFrame(() => sheetRef.current?.querySelector<HTMLElement>(`[data-meal="${next.id}"]`)?.focus());
  };

  const timeValue = value.time || timeInputOf(Date.now());
  const host = typeof document === "undefined" ? null : (rowRef.current?.closest<HTMLElement>(".mike-add-sheet, dialog") ?? document.body);

  return (
    <div className="v7 v7-when" ref={rowRef} data-testid={testId}>
      <button
        ref={mealPill}
        type="button"
        className="v7-when-pill"
        data-testid="ql-context-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Meal: ${MEAL_LABEL[value.meal]}. Change meal and time`}
        onClick={() => show(mealPill.current)}
      >
        <Icon name={value.meal} size={16} />
        <span>{MEAL_LABEL[value.meal]}</span>
        <Icon name="chevronDown" size={16} className="v7-when-chev" />
      </button>
      <button
        ref={timePill}
        type="button"
        className="v7-when-pill"
        data-testid="ql-time"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Time: ${whenLabel(value.date, value.time)}. Change meal and time`}
        onClick={() => show(timePill.current)}
      >
        <Icon name="timing" size={16} />
        <Num>{whenLabel(value.date, value.time)}</Num>
        <Icon name="chevronDown" size={16} className="v7-when-chev" />
      </button>
      {open && host
        ? createPortal(
            <div className="v7 v7-when-layer" data-testid={`${testId}-sheet`}>
              <div className="v7-scrim v7-when-scrim" data-open="true" onClick={close} aria-hidden="true" />
              <div ref={sheetRef} className="v7-when-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
                <span className="v7-when-grab" aria-hidden="true" />
                <h2 id={titleId} className="v7-when-title">Meal and time</h2>

                <p className="v7-label">Meal</p>
                <div className="v7-when-seg" role="radiogroup" aria-label="Meal">
                  {MEALS.map((m, index) => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      className="v7-when-opt"
                      data-meal={m.id}
                      aria-checked={value.meal === m.id}
                      tabIndex={value.meal === m.id ? 0 : -1}
                      onClick={() => pickMeal(m.id)}
                      onKeyDown={(event) => onMealKey(event, index)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {dateLocked ? null : (
                  <>
                    <p className="v7-label">Day</p>
                    <div className="v7-when-day" role="group" aria-label="Day">
                      <button type="button" className="v7-when-arrow" aria-label="Previous day" onClick={() => { haptic("selection"); onChange({ date: addDays(value.date, -1) }); }}>
                        <Icon name="chevronLeft" size={20} />
                      </button>
                      <p className="v7-when-day-label" aria-live="polite">{dayName(value.date)}</p>
                      <button type="button" className="v7-when-arrow" aria-label="Next day" disabled={isFuture(addDays(value.date, 1))} onClick={() => { haptic("selection"); onChange({ date: addDays(value.date, 1) }); }}>
                        <Icon name="chevronRight" size={20} />
                      </button>
                    </div>
                  </>
                )}

                <p className="v7-label">Time</p>
                <div className="v7-when-time">
                  <label className="v7-when-time-field">
                    <span className="sr-only">Time of day</span>
                    <input
                      type="time"
                      className="v7-when-time-input"
                      data-testid={`${testId}-time-input`}
                      value={timeValue}
                      onChange={(event) => onChange({ time: event.target.value })}
                    />
                    <span className="v7-when-time-shown" aria-hidden="true"><Num>{clockLabel(timeValue)}</Num></span>
                  </label>
                  <button type="button" className="v7-when-now" data-testid={`${testId}-now`} onClick={() => { haptic("selection"); onChange({ time: "" }); }}>
                    Now
                  </button>
                </div>

                <button type="button" className="v7-primary v7-when-done" onClick={close}>Done</button>
              </div>
            </div>,
            host,
          )
        : null}
    </div>
  );
}
