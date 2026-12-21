import { useState } from "react";
import { useT } from "../../i18n";
import { loadProfile } from "../../lib/nutrientReference";
import type { FirstMealResult } from "../../lib/firstMeal";
import { mealTitle } from "./firstMealFormat";
import { mealCoverage } from "./mealCoverage";
import { MealNutrientRing } from "./MealNutrientRing";

/** The account step's reminder of what the account keeps: the person's own
 *  first meal, drawn as its lit ring, with what it added up to. */
export function FirstMealKeepCard({ result }: { result: FirstMealResult }) {
  const t = useT();
  const [profile] = useState(() => loadProfile().profile);
  const title = result.meal === "snacks" ? t("Snack") : mealTitle(result.meal);
  const coverage = mealCoverage(result.totals, profile);
  const energy = result.totals.energy.sum;
  return (
    <div className="fm-keep-card" data-testid="fm-keep-card">
      <MealNutrientRing
        shared
        percents={coverage.percents}
        size={54}
        animate={false}
        label={t("{title}: lit {lit} of 28 vitamins and minerals", { title, lit: coverage.lit })}
      />
      <div>
        <p className="fm-keep-title">{t("{title} · {count, plural, one {# food} other {# foods}} saved", { title, count: result.savedCount })}</p>
        <p className="fm-keep-body">
          {energy == null
            ? t("lit {lit} of 28 · your targets", { lit: coverage.lit })
            : t("{kcal} kcal · lit {lit} of 28 · your targets", { kcal: Math.round(energy), lit: coverage.lit })}
        </p>
      </div>
    </div>
  );
}
