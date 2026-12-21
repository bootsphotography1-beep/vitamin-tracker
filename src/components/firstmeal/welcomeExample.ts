import { formatLoggedAmount } from "../../lib/loggedAmount";
import { msg, t } from "../../i18n";

/**
 * The illustrative breakfast on the first-launch welcome ("What's in your meal?"). It is an example, never anyone's diary.
 *
 * The numbers are the app's own catalog scaled to the amounts below (scaleFood in src/lib/nutrition.ts), stored here as results so
 * the first-launch screen does not have to load the 2.5 MB food catalog. tests/welcome-example.test.ts recomputes them from the
 * catalog and fails if they drift.
 *
 *  - 5.5 oz Greek yogurt, plain nonfat (Foundation, fdc 330137): 155.92 g
 *  - ½ cup rolled oats, dry (usda-173904): 40 g
 *  - 1 medium banana (usda-173944): 118 g
 */
export interface WelcomeExampleIngredient {
  /** What FoodTile's icon mapper reads (src/lib/foodIconMap.ts). */
  tileName: string;
  /** The amount as logged, in the unit it was logged in. */
  amount: number;
  unit: string;
  /** The word shown after the amount. */
  label: string;
  grams: number;
  foodId: string;
}

export const WELCOME_EXAMPLE_INGREDIENTS: readonly WelcomeExampleIngredient[] = [
  { tileName: "Yogurt, Greek, plain, nonfat", amount: 5.5, unit: "oz", label: msg("Greek yogurt"), grams: 155.92, foodId: "usda-330137" },
  { tileName: "Rolled oats, dry", amount: 0.5, unit: "cup", label: msg("oats"), grams: 40, foodId: "usda-173904" },
  { tileName: "Banana", amount: 1, unit: "banana", label: "", grams: 118, foodId: "usda-173944" },
];

/** "5.5 oz Greek yogurt · ½ cup oats · 1 banana" */
export function welcomeExampleSummary(): string {
  return WELCOME_EXAMPLE_INGREDIENTS.map((i) => {
    const amount = formatLoggedAmount({ amount: i.amount, unit: i.unit });
    return i.label ? `${amount} ${t(i.label)}` : amount;
  }).join(" · ");
}

/** Totals of the three foods (scaleFood, unrounded sums). */
export const WELCOME_EXAMPLE_TOTALS = {
  kcal: 351.73,
  protein: 22.61,
  carbs: 59.71,
  fat: 3.58,
  vitaminB12Mcg: 1.09,
} as const;

/** Energy share of each macro (4 / 4 / 9 kcal per gram): the proportions of the bar. */
export function welcomeExampleEnergyShares(): { protein: number; carbs: number; fat: number } {
  const protein = WELCOME_EXAMPLE_TOTALS.protein * 4;
  const carbs = WELCOME_EXAMPLE_TOTALS.carbs * 4;
  const fat = WELCOME_EXAMPLE_TOTALS.fat * 9;
  const sum = protein + carbs + fat;
  return { protein: protein / sum, carbs: carbs / sum, fat: fat / sum };
}
