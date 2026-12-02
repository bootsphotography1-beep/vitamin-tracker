import { useRef, useState, type KeyboardEvent } from "react";
import { MEALS, type MealSlot } from "../../lib/nutrition";
import { MikeMascot } from "../motion/MikeMascot";
import { MikeWordmark } from "../motion/MikeWordmark";
import { FieldIcon } from "../ui/FieldIcon";
import { MealIcon } from "../ui/MealIcon";
import { mealTitleLower } from "./firstMealFormat";

export interface FirstMealChooseMealProps {
  onBack: () => void;
  onChoose: (meal: MealSlot) => void;
  onExit: () => void;
}

/** Choose the meal (design: Choose a meal).
 *
 *  Pre-selects Breakfast to invite logging breakfast as part of setup while
 *  keeping every meal slot one tap away.
 *
 *  This is an onboarding destination: it arrives with the same short
 *  forward entrance as every other step, and it leaves with the same one.
 *  The selected slot is announced with `aria-checked`, so the choice is
 *  never a picture of a highlight. */
export function FirstMealChooseMeal({ onBack, onChoose, onExit }: FirstMealChooseMealProps) {
  const [meal, setMeal] = useState<MealSlot>("breakfast");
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

      <div className="fm-step-intro">
        <div>
          <h1 className="fm-title" tabIndex={-1}>Let’s log your first meal</h1>
          <p className="fm-body">Start with breakfast as part of setup, or pick another meal below.</p>
        </div>
        <div className="fm-step-mascot" aria-hidden="true">
          <MikeMascot size={56} pose="smile" variant="stage" attentive />
        </div>
      </div>

      <div className="fm-meal-options fm-reveal" role="radiogroup" aria-label="Choose a meal">
        {MEALS.map((m, index) => {
          const selected = meal === m.id;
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
              tabIndex={selected ? 0 : -1}
              className={`fm-option${selected ? " fm-option-selected" : ""}`}
              data-testid={`fm-meal-${m.id}`}
              onClick={() => setMeal(m.id)}
              onKeyDown={(event) => onOptionKeyDown(event, index)}
            >
              <MealIcon meal={m.id} size={28} />
              <span className="fm-option-text">
                <span className="fm-option-title">{m.label}</span>
                {selected ? (
                  <span className="fm-option-sub">Selected</span>
                ) : null}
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
          data-testid="fm-log-a-meal-confirm"
          onClick={() => onChoose(meal)}
        >
          {`Log ${mealTitleLower(meal)}`}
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


    </div>
  );
}
