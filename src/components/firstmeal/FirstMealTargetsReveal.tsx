import { useEffect, useState } from "react";
import { cue } from "../../lib/sfx";
import { haptic } from "../../lib/haptics";
import { loadProfile } from "../../lib/nutrientReference";
import { estimateNutritionTargets } from "../../lib/nutritionTargets";
import type { FirstMealResult } from "../../lib/firstMeal";
import { useReducedMotion } from "../motion/useReducedMotion";
import { mealTitleLower } from "./firstMealFormat";
import { mealCoverage } from "./mealCoverage";
import { MealNutrientRing, useCountUp } from "./MealNutrientRing";

export interface FirstMealTargetsRevealProps {
  /** The first meal, so the reveal can show how much of the new day it covers. */
  result: FirstMealResult | null;
  onContinue: () => void;
  /** Label of the one button: "Keep it all" before an account, else "Open Today". */
  continueLabel: string;
}

const COUNT_MS = 1100;
const COUNT_DELAY_MS = 200;

/**
 * The end of the targets steps: the person's own day, in numbers. The daily
 * calories count up with a soft run of ticks under the thumb and land on a
 * success buzz; the macro split sits under them; and the first meal's ring is
 * scored again, now against their own vitamin and mineral targets.
 */
export function FirstMealTargetsReveal({ result, onContinue, continueLabel }: FirstMealTargetsRevealProps) {
  const [profile] = useState(() => loadProfile().profile);
  const targets = estimateNutritionTargets(profile);
  const reduced = useReducedMotion();
  const energy = useCountUp(targets ? targets.energy : null, COUNT_MS, COUNT_DELAY_MS);
  const coverage = result ? mealCoverage(result.totals, profile) : null;

  // Ticks while the number climbs (every 110 ms, easing out like the count),
  // then a success as it lands.
  useEffect(() => {
    if (reduced || !targets) {
      cue("success");
      return;
    }
    const timers: number[] = [];
    for (let i = 1; i <= 8; i += 1) {
      const t = 1 - Math.cbrt(1 - i / 9);
      timers.push(window.setTimeout(() => haptic("selection"), COUNT_DELAY_MS + t * COUNT_MS));
    }
    timers.push(window.setTimeout(() => cue("success"), COUNT_DELAY_MS + COUNT_MS));
    return () => timers.forEach((id) => window.clearTimeout(id));
    // Once, when the reveal arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meal = result ? mealTitleLower(result.meal) : "meal";

  return (
    <div className="fm-inner fm-targets" data-testid="fm-targets-reveal">
      <p className="fm-food-kicker">Your targets</p>
      <h1 className="fm-targets-title" tabIndex={-1}>
        Your day, set.
      </h1>

      {targets ? (
        <div className="fm-targets-hero">
          <p className="fm-targets-kcal" aria-hidden="true">
            {energy == null ? "—" : Math.round(energy).toLocaleString("en-US")}
          </p>
          <p className="ms-sr-only">{`${targets.energy.toLocaleString("en-US")} calories a day`}</p>
          <p className="fm-targets-kcal-label">calories a day</p>
          <p className="fm-targets-macros">
            {`${Math.round(targets.protein)} g protein · ${Math.round(targets.carbohydrates)} g carbs · ${Math.round(targets.totalFat)} g fat`}
          </p>
        </div>
      ) : null}

      <p className="fm-targets-note">
        {targets
          ? targets.manual
            ? "Your own calorie goal, with a target for every vitamin and mineral."
            : "Worked out from your body and activity. Change it anytime in My Goals."
          : "Your vitamin and mineral targets now match your age and sex."}
      </p>

      {coverage ? (
        <div className="fm-targets-micros" data-testid="fm-targets-micros">
          <MealNutrientRing
            percents={coverage.percents}
            size={56}
            animate={false}
            label={`Your ${meal} lit ${coverage.lit} of 28`}
          />
          <p>{`Your ${meal} already lit ${coverage.lit} of your 28 vitamins and minerals.`}</p>
        </div>
      ) : null}

      <div className="fm-actions fm-targets-actions">
        <button
          type="button"
          className="mike-button mike-button-full"
          data-testid="fm-targets-continue"
          data-sfx="advance"
          onClick={onContinue}
        >
          {continueLabel}
        </button>
      </div>
    </div>
  );
}
