import { useRef, useState, type KeyboardEvent } from "react";
import { MEALS, type MealSlot } from "../../lib/nutrition";
import { MikeStage } from "../motion/MikeStage";
import { MikeWordmark } from "../motion/MikeWordmark";
import { useMealContext } from "../../lib/useMealContext";
import { mealTitle, mealTitleLower } from "./firstMealFormat";
import { FieldIcon } from "../ui/FieldIcon";
import { MealIcon } from "../ui/MealIcon";
import "../../styles/mike-nutrition-setup.css";

export interface FirstMealChooseMealProps {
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
export function FirstMealChooseMeal({ onBack, onChoose, onExit }: FirstMealChooseMealProps) {
  const ctx = useMealContext();
  const [meal, setMeal] = useState<MealSlot | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  /** A real single-select: arrow keys move focus and the selection together,
   *  matching the radiogroup semantics the buttons advertise. */
  const onOptionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
    if (!forward && !back) return;
    event.preventDefault();
    const next = (index + (forward ? 1 : -1) + MEALS.length) % MEALS.length;
    setMeal(MEALS[next].id);
    optionRefs.current[next]?.focus();
  };

  return (
    <div className="fm-inner ms-choose-meal" data-testid="fm-choose-meal">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          Back
        </button>
        <MikeWordmark className="fm-wordmark" size={28} />
      </div>

      <div className="fm-lead-stage" aria-hidden="true">
        <MikeStage size="welcome" pose="smile" />
      </div>
      <h1 className="fm-title">Let’s log your first meal</h1>
      <p className="fm-body">Pick one meal you had today — you can search, scan, or snap a photo next.</p>

      <div role="radiogroup" aria-label="Choose a meal">
        {MEALS.map((m, index) => {
          const selected = meal === m.id;
          const suggested = ctx.meal === m.id;
          return (
            <button
              key={m.id}
              ref={(el) => { optionRefs.current[index] = el; }}
              type="button"
              role="radio"
              aria-checked={selected}
              // An explicit name keeps the status/hint text below from being
              // concatenated into the accessible name ("Lunch Selected…").
              aria-label={m.label}
              tabIndex={selected || (meal == null && index === 0) ? 0 : -1}
              className={`fm-option${selected ? " fm-option-selected" : ""}`}
              data-testid={`fm-meal-${m.id}`}
              onClick={() => setMeal(m.id)}
              onKeyDown={(event) => onOptionKeyDown(event, index)}
            >
              <MealIcon meal={m.id} />
              <span className="fm-option-text">
                <span className="fm-option-title">{m.label}</span>
                <span className="fm-option-sub">
                  {selected ? `Selected` : suggested ? "Suggested from local time" : `Choose ${mealTitleLower(m.id)}`}
                </span>
              </span>
              <FieldIcon name={selected ? "check" : "arrow"} />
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
          onClick={onExit}
        >
          Skip meal for now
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
