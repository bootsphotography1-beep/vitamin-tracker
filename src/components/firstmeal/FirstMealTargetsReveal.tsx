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
import { TargetOdometer } from "./TargetOdometer";

export interface FirstMealTargetsRevealProps {
  /** The first meal, so the reveal can show how much of the new day it covers. */
  result: FirstMealResult | null;
  onContinue: () => void;
  /** Label of the one button: "Keep it all" before an account, else "Open Today". */
  continueLabel: string;
}

const ROLL_MS = 520;
const COUNT_MS = 1100;
const REVEAL_DELAY_MS = 200;
const CALORIE_ARC = "M 22.72 74.28 A 40 40 0 1 1 79.28 74.28";
const COUNT_TICKS = Array.from({ length: 8 }, (_, index) => COUNT_MS * (1 - Math.cbrt(1 - (index + 1) / 9)));

/**
 * The end of the targets steps: the person's own day, in numbers. The daily
 * calories settle with a success buzz, the macro split sits under them, and the first meal's ring is
 * scored again, now against their own vitamin and mineral targets.
 */
export function FirstMealTargetsReveal({ result, onContinue, continueLabel }: FirstMealTargetsRevealProps) {
  const [profile] = useState(() => loadProfile().profile);
  const targets = estimateNutritionTargets(profile);
  const reduced = useReducedMotion();
  const boneMono = typeof document !== "undefined" && document.documentElement.dataset.skin === "bone-mono";
  const energy = useCountUp(boneMono ? null : targets?.energy ?? null, COUNT_MS, REVEAL_DELAY_MS);
  const coverage = result ? mealCoverage(result.totals, profile) : null;
  const caloriesLogged = result?.totals.energy.sum ?? 0;
  const calorieProgress = targets ? Math.min(caloriesLogged / targets.energy, 1) : 0;

  // Ticks as the reels move, then a success when they land.
  useEffect(() => {
    if (reduced || !targets) {
      cue("success");
      return;
    }
    const timers: number[] = [];
    for (const offset of boneMono ? [65, 145, 250] : COUNT_TICKS) {
      timers.push(window.setTimeout(() => haptic("selection"), REVEAL_DELAY_MS + offset));
    }
    timers.push(window.setTimeout(() => cue("success"), REVEAL_DELAY_MS + (boneMono ? ROLL_MS : COUNT_MS)));
    return () => timers.forEach((id) => window.clearTimeout(id));
    // Once, when the reveal arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meal = result ? mealTitleLower(result.meal) : "meal";

  return (
    <div className="fm-inner fm-targets" data-testid="fm-targets-reveal">
      <p className="fm-food-kicker">Your targets</p>
      <h1 className="fm-targets-title bm-reveal" tabIndex={-1}>
        Your day, set.
      </h1>

      {targets ? (
        <div className="fm-targets-hero" data-testid="fm-targets-hero">
          {boneMono ? (
            <div className="fm-targets-calorie-copy" aria-hidden="true">
              <p className="fm-targets-kcal"><TargetOdometer value={targets.energy} still={reduced} /></p>
              <p className="fm-targets-kcal-label">kcal a day</p>
            </div>
          ) : (
            <p className="fm-targets-kcal" aria-hidden="true">
              {energy == null ? "—" : Math.round(energy).toLocaleString("en-US")}
            </p>
          )}
          <p className="ms-sr-only">{`${targets.energy.toLocaleString("en-US")} calories a day`}</p>
          {boneMono ? (
            <svg className="fm-targets-arc" viewBox="0 0 102 92" aria-hidden="true" fill="none" strokeWidth="10" strokeLinecap="round">
              <path d={CALORIE_ARC} />
              {calorieProgress > 0 ? <path d={CALORIE_ARC} pathLength="1" strokeDasharray={`${calorieProgress} 1`} /> : null}
            </svg>
          ) : <p className="fm-targets-kcal-label">calories a day</p>}
          <p className="fm-targets-macros">
            {`${Math.round(targets.protein)} g protein · ${Math.round(targets.carbohydrates)} g carbs · ${Math.round(targets.totalFat)} g fat`}
          </p>
        </div>
      ) : null}

      <p className="fm-targets-note bm-reveal">
        {targets
          ? targets.manual
            ? "Your own calorie goal, with a target for every vitamin and mineral."
            : "Worked out from your body and activity. Change it anytime in My Goals."
          : "Your vitamin and mineral targets now match your age and sex."}
      </p>

      {coverage ? (
        <div className="fm-targets-micros bm-reveal" data-testid="fm-targets-micros">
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
