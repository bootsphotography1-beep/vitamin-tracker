import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import "../../styles/v7/v7.css";
import "../../styles/v7/when-control.css";
import { Icon } from "../ui/Icon";
import { Num } from "./Num";
import { haptic } from "../../lib/haptics";
import { addDays, isFuture } from "../../lib/dates";
import { clockLabel, dayName, timeInputOf, whenLabel, type LogWhen } from "../../lib/logWhen";
import { mealIconSpec, mealTag, type MealId } from "../../lib/diaryMeals";
import { useDiaryMeals } from "../../state/useDiaryMeals";
import "../../styles/meal-picker.css";
import { useExitGhost } from "../motion/exitGhost";
import { useT } from "../../i18n";
import { displayMealName } from "../../lib/mealDisplay";

/** Up to four visible meals whose names all fit keep the segmented control; anything else is the vertical radio list. */
const SEGMENT_MAX_MEALS = 4;
const SEGMENT_MAX_LABEL = 10;

/** The When control: the meal and the time a food is logged at, as two pills that open one sheet.
 *  The same control sits under the close button in every log flow (Log food, the amount screen,
 *  Quick add, copying a meal), so the meal and the time can always be changed before Log Foods.
 *  An empty `time` means "now" and keeps following the clock. */
export function WhenControl({
  value,
  onChange,
  dateLocked = false,
  testId = "when",
  variant = "pills",
  lowerMeridiem = false,
}: {
  value: LogWhen;
  onChange: (next: Partial<LogWhen>) => void;
  /** Hide the day stepper (an already-logged entry stays on its day). */
  dateLocked?: boolean;
  testId?: string;
  /** "pills" is the two capsules under the close button; "dock" is the food detail's bottom bar: the meal opens its own
   *  short menu, the time opens the sheet. */
  variant?: "pills" | "dock" | "summary";
  /** Show the visible time as "9:41 am" (the Inspicado food detail) instead of "9:41 AM". */
  lowerMeridiem?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const mealPill = useRef<HTMLButtonElement>(null);
  const timePill = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  // React removes this overlay in one commit; a copy plays the exit (motion/exitGhost.ts).
  const exitRef = useExitGhost<HTMLDivElement>("sheet", { panel: ".v7-when-sheet", easing: "cubic-bezier(0.65, 0, 0.35, 1)" });
  const titleId = useId();
  const diaryMeals = useDiaryMeals();
  const options = diaryMeals.visible.map((meal) => ({ id: meal.id, label: displayMealName(diaryMeals.nameOf(meal.id)) }));
  const mealLabel = displayMealName(diaryMeals.nameOf(value.meal));
  const currentVisible = options.some((option) => option.id === value.meal);
  // An entry sitting in a hidden or removed meal shows as one extra, tagged row at the end (only the list can hold it).
  const extraTag = currentVisible ? null : mealTag(diaryMeals.statusOf(value.meal)) ?? t("Removed");
  const useList = !currentVisible || options.length > SEGMENT_MAX_MEALS || options.some((option) => option.label.length > SEGMENT_MAX_LABEL);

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

  const pickMeal = (next: MealId) => {
    if (next === value.meal) return;
    haptic("selection");
    onChange({ meal: next });
  };
  const onMealKey = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    // From the extra (archived) row the arrows enter the visible meals at the near end; it is never an arrow target.
    const at = index < 0 ? (step > 0 ? -1 : options.length) : index;
    const next = options[(at + step + options.length) % options.length];
    pickMeal(next.id);
    window.requestAnimationFrame(() => sheetRef.current?.querySelector<HTMLElement>(`[data-meal="${next.id}"]`)?.focus());
  };

  const timeValue = value.time || timeInputOf(Date.now());
  const host = typeof document === "undefined" ? null : (rowRef.current?.closest<HTMLElement>(".mike-add-sheet, dialog") ?? document.body);

  return (
    <div className="v7 v7-when" ref={rowRef} data-testid={testId}>
      {variant === "summary" ? (
        <button ref={mealPill} type="button" aria-haspopup="dialog" aria-expanded={open}
          aria-label={t("Meal: {meal}. Change meal and time", { meal: mealLabel })} onClick={() => show(mealPill.current)}>
          <span>{diaryMeals.nameOf(value.meal) === "Snacks" ? t("Snack") : mealLabel}</span><Icon name="chevronDown" size={16} />
        </button>
      ) : variant === "dock" ? <div className="ins-dock-when">
      <MealMenu value={value.meal} label={mealLabel} options={options} extraTag={extraTag} testId={testId} onPick={pickMeal} />
      <button
        ref={timePill}
        type="button"
        className="ins-dock-link"
        data-testid="ql-time"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Time: {time}. Change meal and time", { time: whenLabel(value.date, value.time) })}
        onClick={() => show(timePill.current)}
      >
        <span><Num>{lowerMeridiem ? whenLabel(value.date, value.time).replace(/\s(AM|PM)$/, (m) => m.toLowerCase()) : whenLabel(value.date, value.time)}</Num></span>
        <Icon name="chevronDown" size={16} />
      </button>
      </div> : <>
      <button
        ref={mealPill}
        type="button"
        className="v7-when-pill"
        data-testid="ql-context-pill"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Meal: {meal}. Change meal and time", { meal: mealLabel })}
        onClick={() => show(mealPill.current)}
      >
        <Icon name={mealIconSpec(value.meal).icon} size={16} />
        <span className="v7-when-pill-label">{mealLabel}</span>
        <Icon name="chevronDown" size={16} className="v7-when-chev" />
      </button>
      <button
        ref={timePill}
        type="button"
        className="v7-when-pill"
        data-testid="ql-time"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Time: {time}. Change meal and time", { time: whenLabel(value.date, value.time) })}
        onClick={() => show(timePill.current)}
      >
        <Icon name="timing" size={16} />
        <Num>{whenLabel(value.date, value.time)}</Num>
        <Icon name="chevronDown" size={16} className="v7-when-chev" />
      </button>
      </>}
      {open && host
        ? createPortal(
            <div ref={exitRef} className="v7 v7-when-layer" data-testid={`${testId}-sheet`}>
              <div className="v7-scrim v7-when-scrim" data-open="true" onClick={close} aria-hidden="true" />
              <div ref={sheetRef} className="v7-when-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId}>
                <span className="v7-when-grab" aria-hidden="true" />
                <h2 id={titleId} className="v7-when-title">{t("Meal and time")}</h2>

                <p className="v7-label">{t("Meal")}</p>
                {useList ? (
                  <>
                    <div className="v7-when-list" role="radiogroup" aria-label={t("Meal")} data-testid={`${testId}-meal-list`} data-count={options.length + (extraTag ? 1 : 0)}>
                      {options.map((m, index) => {
                        const spec = mealIconSpec(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            role="radio"
                            className="v7-when-row"
                            data-meal={m.id}
                            aria-checked={value.meal === m.id}
                            tabIndex={value.meal === m.id ? 0 : -1}
                            onClick={() => pickMeal(m.id)}
                            onKeyDown={(event) => onMealKey(event, index)}
                          >
                            <span className="meal-icon v7-when-row-icon" data-slot={spec.slot} aria-hidden="true"><Icon name={spec.icon} size={16} /></span>
                            <span className="v7-when-row-name">{m.label}</span>
                            <span className="v7-when-radio" aria-hidden="true" />
                          </button>
                        );
                      })}
                      {extraTag ? (
                        <button
                          type="button"
                          role="radio"
                          className="v7-when-row v7-when-row-extra"
                          data-meal={value.meal}
                          data-extra="true"
                          aria-checked="true"
                          tabIndex={0}
                          onKeyDown={(event) => onMealKey(event, -1)}
                        >
                          <span className="meal-icon v7-when-row-icon" data-slot={mealIconSpec(value.meal).slot} aria-hidden="true"><Icon name={mealIconSpec(value.meal).icon} size={16} /></span>
                          <span className="v7-when-row-name">{mealLabel}</span>
                          <span className="v7-when-row-tag">{extraTag}</span>
                          <span className="v7-when-radio" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    {extraTag ? (
                      <p className="v7-when-note" data-testid={`${testId}-removed-note`}>
                        {t("{meal} is {status}. Pick another meal to move this entry.", { meal: mealLabel, status: extraTag.toLowerCase() })}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <div className="v7-when-seg" role="radiogroup" aria-label={t("Meal")}>
                    {options.map((m, index) => (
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
                )}

                {dateLocked ? null : (
                  <>
                    <p className="v7-label">{t("Day")}</p>
                    <div className="v7-when-day" role="group" aria-label={t("Day")}>
                      <button type="button" className="v7-when-arrow" aria-label={t("Previous day")} onClick={() => { haptic("selection"); onChange({ date: addDays(value.date, -1) }); }}>
                        <Icon name="chevronLeft" size={20} />
                      </button>
                      <p className="v7-when-day-label" aria-live="polite">{dayName(value.date)}</p>
                      <button type="button" className="v7-when-arrow" aria-label={t("Next day")} disabled={isFuture(addDays(value.date, 1))} onClick={() => { haptic("selection"); onChange({ date: addDays(value.date, 1) }); }}>
                        <Icon name="chevronRight" size={20} />
                      </button>
                    </div>
                  </>
                )}

                <p className="v7-label">{t("Time")}</p>
                <div className="v7-when-time">
                  <label className="v7-when-time-field">
                    <span className="sr-only">{t("Time of day")}</span>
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
                    {t("Now")}
                  </button>
                </div>

                <button type="button" className="v7-primary v7-when-done" onClick={close}>{t("Done")}</button>
              </div>
            </div>,
            host,
          )
        : null}
    </div>
  );
}

/** The food detail's meal: the name in the bar, and the person's meals in a menu that opens upward from it. */
function MealMenu({
  value,
  label,
  options,
  extraTag,
  testId,
  onPick,
}: {
  value: MealId;
  label: string;
  options: ReadonlyArray<{ id: MealId; label: string }>;
  /** Set when the entry sits in a hidden or removed meal: it shows as one extra, tagged row. */
  extraTag: string | null;
  testId: string;
  onPick: (next: MealId) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    menu.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The menu owns Escape: only it closes, not the whole sheet.
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, close]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const rows = [...(menu.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    rows[(rows.indexOf(document.activeElement as HTMLElement) + step + rows.length) % rows.length]?.focus();
  };

  const rows = extraTag ? [...options, { id: value, label: `${label} (${extraTag})` }] : options;
  return (
    <div className="ins-dock-meal">
      <button
        ref={button}
        type="button"
        className="ins-dock-link"
        data-testid="ql-context-pill"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={t("Meal: {meal}", { meal: label })}
        onClick={() => { haptic("light"); setOpen((o) => !o); }}
      >
        <span>{label}</span>
        <Icon name="chevronDown" size={16} />
      </button>
      <div
        ref={menu}
        id={menuId}
        role="listbox"
        aria-label={t("Meal")}
        className="v7-dropdown"
        data-testid={`${testId}-meal-menu`}
        data-open={open}
        aria-hidden={!open}
        // @ts-expect-error `inert` is valid HTML but not yet in React 18's typings.
        inert={open ? undefined : ""}
        onKeyDown={onKeyDown}
      >
        <div className="v7-dd-group" aria-hidden="true"><p className="v7-label">{t("Meal")}</p></div>
        {rows.map((m) => (
          <button
            key={m.id}
            type="button"
            role="option"
            className="v7-dd-row"
            data-meal={m.id}
            aria-selected={m.id === value}
            onClick={() => { onPick(m.id); close(); }}
          >
            <span>{m.label}</span>
            {m.id === value ? <span className="v7-dd-check"><Icon name="check" size={16} /></span> : null}
          </button>
        ))}
      </div>
      <div className="v7-scrim ins-dock-scrim" data-open={open} onClick={close} aria-hidden="true" />
    </div>
  );
}
