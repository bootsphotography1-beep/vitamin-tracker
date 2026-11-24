import type { FirstMealApi } from "../../state/useFirstMeal";
import { MEALS, type MealSlot } from "../../lib/nutrition";
import { formatShort } from "../../lib/dates";
import { MikeWordmark } from "../motion/MikeWordmark";
import { mealTitle } from "./firstMealFormat";

export interface FirstMealConfirmProps {
  api: FirstMealApi;
  /** Back to the food list / the review. */
  onBack: () => void;
}

/** "Discard this meal draft" (design: Discard this meal draft).
 *
 *  Discarding is always explicit and always confirmed: the draft's foods
 *  are removed only when the person says so. */
export function FirstMealDiscard({ onBack, onExit }: { onBack: () => void; onExit: () => void }) {
  return (
    <div className="fm-inner" data-testid="fm-discard">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          Back
        </button>
        <MikeWordmark className="fm-wordmark" size={28} />
      </div>
      <h1 className="fm-title">Discard this meal draft?</h1>
      <p className="fm-body">Your draft foods will be removed.</p>
      <div className="fm-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-keep-editing"
          onClick={onBack}
        >
          Keep editing
        </button>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="fm-discard-confirm"
          onClick={onExit}
        >
          Discard draft
        </button>
      </div>
    </div>
  );
}

/** "Change this meal" (design: Change this meal).
 *
 *  The whole batch moves to the chosen slot. */
export function FirstMealChangeMeal({ api, onBack }: FirstMealConfirmProps) {
  const current = api.draft?.meal ?? null;
  return (
    <div className="fm-inner" data-testid="fm-change-meal">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          Back
        </button>
        <MikeWordmark className="fm-wordmark" size={28} />
      </div>
      <h1 className="fm-title">Change this meal</h1>
      <p className="fm-body">This moves all of the foods you chose to a different meal.</p>
      <div role="radiogroup" aria-label="Choose a meal">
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
              {selected ? <span className="fm-option-state">Selected</span> : null}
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
  const draft = api.draft;
  const today = new Date();
  const todayLabel = formatShort(todayKeyFrom(today));
  return (
    <div className="fm-inner" data-testid="fm-stale">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          Back
        </button>
        <MikeWordmark className="fm-wordmark" size={28} />
      </div>
      <h1 className="fm-title">Choose a date for this {draft ? mealTitle(draft.meal).toLowerCase() : "meal"}</h1>
      <p className="fm-body">
        Your food is from {draft ? formatShort(draft.date) : "an earlier day"}. Keep that day, or move it to today.
      </p>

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
          <span className="fm-option-title">Keep original date</span>
          <span className="fm-option-sub">{draft ? formatShort(draft.date) : ""}</span>
        </span>
        <span className="fm-option-state">Keep</span>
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
          <span className="fm-option-title">Move to today</span>
          <span className="fm-option-sub">{todayLabel}</span>
        </span>
        <span className="fm-option-state">Move</span>
      </button>

      <p className="mike-note">Edit or save the meal after choosing its date.</p>
    </div>
  );
}

function todayKeyFrom(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
