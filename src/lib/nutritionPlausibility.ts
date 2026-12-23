import { t } from "../i18n";
import { groupThousands } from "./format";
import type { EnergyProblem } from "../../supabase/functions/_shared/energyPlausibility";
export * from "../../supabase/functions/_shared/energyPlausibility";

/** Plain-words message for the create-a-food form. Sentence case. `basis` is "ml" when the serving was entered as a
 *  volume, so the number is stated per 100 ml (the app counts 1 ml as 1 g). */
export function energyProblemMessage(problem: EnergyProblem, kcalPer100g: number, basis: "g" | "ml" = "g"): string {
  const rounded = groupThousands(Math.round(kcalPer100g));
  if (basis === "ml") {
    return problem === "over-900-per-100g"
      ? t("That works out to {rounded} kcal per 100 ml, which is not possible. Check the serving amount and unit, and the calories.", { rounded })
      : t("The calories do not match the protein, carbs and fat ({rounded} kcal per 100 ml). Check the serving amount and the numbers.", { rounded });
  }
  return problem === "over-900-per-100g"
    ? t("That works out to {rounded} kcal per 100 g, which is not possible. Check the serving amount and unit, and the calories.", { rounded })
    : t("The calories do not match the protein, carbs and fat ({rounded} kcal per 100 g). Check the serving amount and the numbers.", { rounded });
}
