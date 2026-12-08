import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { MEALS, type MealSlot } from "../../lib/nutrition";
import { mikeNow } from "../../lib/mikeMealMoment";
import { clockLabel, presetMealFor, quickFoodsFor, type QuickFood } from "../../lib/firstMealQuickFoods";
import { MikeMascot } from "../motion/MikeMascot";
import { MikeWordmark } from "../motion/MikeWordmark";
import { Icon } from "../ui/Icon";
import { mealTitle, mealTitleLower } from "./firstMealFormat";

export interface FirstMealChooseMealProps {
  onBack: () => void;
  /** Search for something else: the full food search for this meal. */
  onChoose: (meal: MealSlot) => void;
  /** One tap on a common food logs one USDA serving of it to this meal. */
  onQuickLog?: (meal: MealSlot, pick: QuickFood) => void;
  /** Present only where the meal photo scan can run. */
  onScanPhoto?: (meal: MealSlot) => void;
  onExit: () => void;
  /** The clock the meal is preset from (tests pin it). */
  now?: Date;
}

/** The first meal (onboarding v2, Figma 38:474).
 *
 *  The meal is preset from the time of day ("It's 8:12 am, so I picked
 *  breakfast") and the chip changes it. The person logs it with one tap on a
 *  common food, or searches for anything else. The photo scan card shows only
 *  where the scan can actually run.
 *
 *  The meal choice is still a real single-select: the chip reveals the four
 *  meals as a radiogroup, and the selected one is announced with
 *  `aria-checked`, never only drawn. */
export function FirstMealChooseMeal({ onBack, onChoose, onQuickLog, onScanPhoto, onExit, now }: FirstMealChooseMealProps) {
  const [clock] = useState(() => now ?? mikeNow());
  const [meal, setMeal] = useState<MealSlot>(() => presetMealFor(clock));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const chipRef = useRef<HTMLButtonElement>(null);
  const picks = useMemo(() => quickFoodsFor(meal), [meal]);
  const mealWord = mealTitleLower(meal);
  const preset = presetMealFor(clock);

  /** Arrow keys move focus and the selection together, matching the
   *  radiogroup semantics the buttons advertise. */
  const onOptionKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
    if (!forward && !back) return;
    event.preventDefault();
    const next = (index + (forward ? 1 : -1) + MEALS.length) % MEALS.length;
    setMeal(MEALS[next].id);
    optionRefs.current[next]?.focus();
  };

  const quickLog = (pick: QuickFood) => {
    if (busy || !onQuickLog) return;
    setBusy(true);
    onQuickLog(meal, pick);
    // The flow moves on after a successful write; a failed one shows its
    // error above and leaves the tiles usable again.
    window.setTimeout(() => setBusy(false), 600);
  };

  return (
    <div className="fm-inner ms-choose-meal fm-first-meal" data-testid="fm-choose-meal">
      <div className="fm-top">
        <button type="button" className="fm-back" onClick={onBack}>
          Back
        </button>
        <MikeWordmark className="fm-wordmark" size={28} />
      </div>

      <div className="fm-step-intro">
        <div>
          <p className="fm-preset-note" data-testid="fm-meal-preset">
            {meal === preset ? `It’s ${clockLabel(clock)}, so I picked ${mealTitleLower(preset)}.` : `Logging ${mealWord}.`}
          </p>
          <button
            ref={chipRef}
            type="button"
            className="fm-meal-chip"
            data-testid="fm-meal-chip"
            aria-expanded={picking}
            aria-controls="fm-meal-picker"
            onClick={() => setPicking((open) => !open)}
          >
            {mealTitle(meal)}
            <Icon name={picking ? "chevronUp" : "chevronDown"} size={16} />
          </button>
        </div>
        <div className="fm-step-mascot" aria-hidden="true">
          <MikeMascot size={56} pose="smile" variant="stage" attentive />
        </div>
      </div>

      {picking ? (
        <div id="fm-meal-picker" className="fm-meal-picker" role="radiogroup" aria-label="Choose a meal">
          {MEALS.map((m, index) => {
            const selected = meal === m.id;
            return (
              <button
                key={m.id}
                ref={(el) => { optionRefs.current[index] = el; }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={m.label}
                tabIndex={selected ? 0 : -1}
                className={`fm-meal-pill${selected ? " is-selected" : ""}`}
                data-testid={`fm-meal-${m.id}`}
                onClick={() => {
                  setMeal(m.id);
                  setPicking(false);
                  // The picker closes under the focused radio: focus returns to the chip.
                  window.requestAnimationFrame(() => chipRef.current?.focus());
                }}
                onKeyDown={(event) => onOptionKeyDown(event, index)}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      ) : null}

      <h1 className="fm-title" tabIndex={-1}>{`What did you have for ${mealWord}?`}</h1>

      {onScanPhoto ? (
        <button type="button" className="fm-scan-card" data-testid="fm-scan-photo" onClick={() => onScanPhoto(meal)}>
          <span className="fm-scan-icon" aria-hidden="true"><Icon name="camera" size={20} /></span>
          <span className="fm-scan-text">
            <span className="fm-scan-title">Snap your plate</span>
            <span className="fm-scan-sub">Mike reads the photo, you check it.</span>
          </span>
          <Icon name="chevronRight" size={20} />
        </button>
      ) : null}

      {picks.length > 0 && onQuickLog ? (
        <section className="fm-quick" aria-label={`Usual ${mealWord} foods`}>
          <p className="fm-quick-label">{onScanPhoto ? `Or tap a usual ${mealWord}` : `Tap a usual ${mealWord}`}</p>
          <div className="fm-quick-grid fm-reveal">
            {picks.map((pick) => (
              <button
                key={pick.food.id}
                type="button"
                className="fm-quick-tile"
                data-testid={`fm-quick-${pick.food.id}`}
                disabled={busy}
                onClick={() => quickLog(pick)}
              >
                {/* The visible text is the accessible name (WCAG 2.5.3). */}
                <span className="fm-quick-name">{pick.label}</span>{" "}
                <span className="fm-quick-detail">
                  {pick.kcal == null ? pick.portion : `${pick.portion} · ${pick.kcal} kcal`}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <button
        type="button"
        className="fm-search-entry"
        data-testid="fm-log-a-meal-confirm"
        onClick={() => onChoose(meal)}
      >
        <Icon name="search" size={16} />
        <span>Something else? Search 8,000+ foods</span>
      </button>

      <div className="fm-actions">
        {onQuickLog ? <p className="fm-optional-note">Tap a food to log it. You can fix the portion after.</p> : null}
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
