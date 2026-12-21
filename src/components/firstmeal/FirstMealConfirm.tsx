import { useT } from "../../i18n";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { MEALS, type MealSlot } from "../../lib/nutrition";
import { formatShort } from "../../lib/dates";
import { mealTitleLower } from "./firstMealFormat";

export interface FirstMealConfirmProps {
  api: FirstMealApi;
  /** Back to the food list / the review. */
  onBack: () => void;
}

/** "Change this meal" (design: Change this meal).
 *
 *  The whole batch moves to the chosen slot. */
export function FirstMealChangeMeal({ api, onBack }: FirstMealConfirmProps) {
  const t = useT();
  const current = api.draft?.meal ?? null;
  return (
    <div className="fm-inner" data-testid="fm-change-meal">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          {t("Back")}
        </button>
      </div>
      <h1 className="fm-title">{t("Change this meal")}</h1>
      <div role="radiogroup" aria-label={t("Choose a meal")}>
        {MEALS.map((m) => {
          const selected = current === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={m.label}
              className={`fm-option${selected ? " fm-option-selected" : ""}`}
              data-testid={`fm-change-meal-${m.id}`}
              onClick={() => {
                api.setMeal(m.id as MealSlot);
                onBack();
              }}
            >
              <span className="fm-option-text">
                <span className="fm-option-title">{m.label}</span>
                <span className="fm-option-sub">{formatShort(api.draft?.date ?? "")}</span>
              </span>
              {selected ? <span className="fm-option-state">{t("Selected")}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** "Choose a date for this lunch" (design: Stale date).
 *
 *  A draft that was started on an earlier day NEVER shifts silently: the
 *  person keeps the original date or moves it to today. */
export function FirstMealStale({ api, onBack }: FirstMealConfirmProps) {
  const t = useT();
  const draft = api.draft;
  const today = new Date();
  const todayLabel = formatShort(todayKeyFrom(today));
  return (
    <div className="fm-inner" data-testid="fm-stale">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          {t("Back")}
        </button>
      </div>
      <h1 className="fm-title">{draft ? t("Choose a date for this {meal}", { meal: mealTitleLower(draft.meal) }) : t("Choose a date for this meal")}</h1>

      <button
        type="button"
        className="fm-option"
        data-testid="fm-keep-original-date"
        onClick={() => {
          api.resolveStale("keep-original");
          onBack();
        }}
      >
        <span className="fm-option-text">
          <span className="fm-option-title">{t("Keep original date")}</span>
          <span className="fm-option-sub">{draft ? formatShort(draft.date) : ""}</span>
        </span>
      </button>

      <button
        type="button"
        className="fm-option"
        data-testid="fm-move-to-today"
        onClick={() => {
          api.resolveStale("move-to-today");
          onBack();
        }}
      >
        <span className="fm-option-text">
          <span className="fm-option-title">{t("Move to today")}</span>
          <span className="fm-option-sub">{todayLabel}</span>
        </span>
      </button>

    </div>
  );
}

function todayKeyFrom(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
