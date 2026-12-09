import { useState } from "react";
import { loadProfile } from "../../lib/nutrientReference";
import type { FirstMealResult } from "../../lib/firstMeal";
import { mealTitle } from "./firstMealFormat";
import { mealCoverage } from "./mealCoverage";
import { MealNutrientRing } from "./MealNutrientRing";

/** The account step's reminder of what the account keeps: the person's own
 *  first meal, drawn as its lit ring, with what it added up to. */
export function FirstMealKeepCard({ result, withTargets }: { result: FirstMealResult; withTargets: boolean }) {
  const [profile] = useState(() => loadProfile().profile);
  const coverage = mealCoverage(result.totals, profile);
  const energy = result.totals.energy.sum;
  const foods = `${result.savedCount} food${result.savedCount === 1 ? "" : "s"}`;
  return (
    <div className="fm-keep-card" data-testid="fm-keep-card">
      <MealNutrientRing
        percents={coverage.percents}
        size={56}
        animate={false}
        label={`${mealTitle(result.meal)}: lit ${coverage.lit} of 28 vitamins and minerals`}
      />
      <div>
        <p className="fm-keep-title">{`${mealTitle(result.meal)} · ${foods} saved for today.`}</p>
        <p className="fm-keep-body">
          {`${energy == null ? "" : `${Math.round(energy)} kcal · `}lit ${coverage.lit} of 28${withTargets ? " · your targets" : ""}`}
        </p>
      </div>
    </div>
  );
}
