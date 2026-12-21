import { t } from "../i18n";
import { groupThousands } from "./format";
import type { Food } from "../data/foodTypes";

/**
 * A food's energy per 100 g is bounded: pure fat is about 900 kcal, so anything over that is a data or unit error
 * (kJ typed as kcal, a per-serving value stored as per-100 g, a serving of "1 g" scaling a label up 100x).
 * Energy also has to roughly agree with its macros (4 kcal per gram of protein and carbohydrate, 9 of fat).
 * These checks run before a result is shown, so a bad number is blocked instead of logged.
 */
export const MAX_KCAL_PER_100G = 900;

/** Online records only: real products reach about 930 kcal per 100 g through label rounding (shortening, oil
 *  sprays), but a value over 1,000 is always an error (kJ typed as kcal is the usual cause). In the USDA Branded
 *  data that is under 0.2% of records. Blocking at 900 would remove real foods. */
export const MAX_KCAL_PER_100G_ONLINE = 1000;

export type EnergyProblem = "over-900-per-100g" | "does-not-match-macros";

const ALCOHOLIC_NAME_RE =
  /\b(vodka|whiskey|whisky|gin|rum|tequila|brandy|bourbon|scotch|liqueur|wine|beer|lager|ale|ipa|stout|cider|sake|soju|spirit|alcohol|mezcal|cognac|absinthe|prosecco|champagne|hard\s+seltzer|vermouth|amaro|bitters|schnapps|grappa|ouzo|pisco|cachaca|cachaça)\b/i;

/** Why this per-100 g energy cannot be right, or null when it is plausible or not enough is known to say. */
export function energyProblem(
  per100g: Food["per100g"],
  options: { maxKcal?: number; checkMacros?: boolean; name?: string } = {},
): EnergyProblem | null {
  const energy = per100g.energy;
  if (typeof energy !== "number" || !Number.isFinite(energy)) return null;
  if (energy > (options.maxKcal ?? MAX_KCAL_PER_100G)) return "over-900-per-100g";
  if (options.checkMacros === false) return null;
  const { protein, carbohydrates, totalFat } = per100g;
  // Only compare when all three macros are known: a missing one is unknown, never zero.
  if (typeof protein === "number" && typeof carbohydrates === "number" && typeof totalFat === "number") {
    const fromMacros = 4 * protein + 4 * carbohydrates + 9 * totalFat;
    // Alcohol, fibre and sugar alcohols make real products differ a little: allow a wide band, catch the gross ones.
    if (fromMacros >= 20) {
      if (energy > fromMacros * 1.6 + 60 || energy < fromMacros * 0.4 - 60) return "does-not-match-macros";
    } else {
      // Zero / very-low macro foods (such as water or diet drinks) cannot have hundreds of kcal per 100 g.
      // Alcoholic spirits are the only real low-macro exception (~230-420 kcal/100g from ethanol).
      const allowAlcohol = Boolean(options.name && ALCOHOLIC_NAME_RE.test(options.name));
      const ceiling = allowAlcohol ? 450 : fromMacros * 1.6 + 60;
      if (energy > ceiling) return "does-not-match-macros";
    }
  }
  return null;
}

/** Plain-words message for the create-a-food form. Sentence case. */
export function energyProblemMessage(problem: EnergyProblem, kcalPer100g: number): string {
  const rounded = groupThousands(Math.round(kcalPer100g));
  return problem === "over-900-per-100g"
    ? t("That works out to {rounded} kcal per 100 g, which is not possible. Check the serving amount and unit, and the calories.", { rounded })
    : t("The calories do not match the protein, carbs and fat ({rounded} kcal per 100 g). Check the serving amount and the numbers.", { rounded });
}
