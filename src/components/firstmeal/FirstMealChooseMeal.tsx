import { useState } from "react";
import type { FirstMealApi } from "../../state/useFirstMeal";
import { MEALS, type MealSlot } from "../../lib/nutrition";
import { useMealContext } from "../../lib/useMealContext";
import { mealTitle, mealTitleLower } from "./firstMealFormat";

export interface FirstMealChooseMealProps {
  api: FirstMealApi;
  onBack: () => void;
  onChoose: (meal: MealSlot) => void;
  onExit: () => void;
}

/** Choose the meal (design: Choose a meal).
 *
 *  "Choose a meal you already had. Start with whatever fits best." The
 *  choice is explicit — nothing is inferred into a record.
 *
 *  This is an onboarding destination: it arrives with the same short
 *  forward entrance as every other step, and it leaves with the same one.
 *  The selected slot is announced with `aria-pressed`, so the choice is
 *  never a picture of a highlight. */
export function FirstMealChooseMeal({ api, onBack, onChoose, onExit }: FirstMealChooseMealProps) {
  const ctx = useMealContext();
  const [meal, setMeal] = useState<MealSlot | null>(null);

  return (
    <div className="fm-inner ms-choose-meal" data-testid="fm-choose-meal">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          Back
        </button>
        <p className="fm-wordmark">mike</p>
      </div>

      <h1 className="fm-title">What did you eat today?</h1>
      <p className="fm-body">Choose a meal you already had. Start with whatever fits best.</p>

      <div role="group" aria-label="Choose a meal">
        {MEALS.map((m) => {
          const selected = meal === m.id;
          const suggested = ctx.meal === m.id;
          return (
            <button
              key={m.id}
              type="button"
              className={`fm-option${selected ? " fm-option-selected" : ""}`}
              aria-pressed={selected}
              data-testid={`fm-meal-${m.id}`}
              onClick={() => setMeal(m.id)}
            >
              <span className="fm-option-text">
                <span className="fm-option-title">{m.label}</span>
                <span className="fm-option-sub">
                  {selected ? `Selected` : suggested ? "Suggested from local time" : `Choose ${mealTitleLower(m.id)}`}
                </span>
              </span>
              {selected ? <span className="fm-option-state">Selected</span> : null}
            </button>
          );
        })}
      </div>

      <div className="fm-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          disabled={meal == null}
          data-testid="fm-log-a-meal-confirm"
          onClick={() => {
              if (meal) onChoose(meal);
          }}
        >
          Log a meal
        </button>
        <button
          type="button"
          className="mike-button mike-button-full mike-button-quiet"
          data-testid="fm-not-eaten-yet"
          onClick={() => {
            api.defer();
            onExit();
          }}
        >
          I haven&rsquo;t eaten yet
        </button>
      </div>

      {meal ? (
        <p className="mike-note">
          Your {mealTitle(meal).toLowerCase()} will be saved to today.
        </p>
      ) : null}
    </div>
  );
}
