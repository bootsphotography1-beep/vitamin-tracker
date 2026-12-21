import type { NutrientId } from "../data/nutrients";
import type { MealSlot } from "./nutrition";
import { RING_NUTRIENT_ORDER } from "../components/micronutrientRingGeometry";

/**
 * Onboarding v3's colour idea: each family of nutrients owns one colour on
 * Mike's 28-segment ring, in ring order. The colours live as CSS tokens in
 * src/styles/nutrient-families.css (`--fam-<family>` and `--fam-<family>-soft`).
 */
export type NutrientFamily = "sun" | "leaf" | "sky" | "berry" | "coral";

export const NUTRIENT_FAMILIES: readonly NutrientFamily[] = ["sun", "leaf", "sky", "berry", "coral"];

/** Ring segments 0–4 sun, 5–13 leaf, 14–16 sky, 17–22 berry, 23–27 coral. */
export function familyOfRingIndex(index: number): NutrientFamily {
  if (index < 5) return "sun";
  if (index < 14) return "leaf";
  if (index < 17) return "sky";
  if (index < 23) return "berry";
  return "coral";
}

export function familyOf(id: NutrientId): NutrientFamily {
  const index = RING_NUTRIENT_ORDER.indexOf(id);
  return familyOfRingIndex(index < 0 ? 0 : index);
}

/** The vivid colour, as a CSS value. */
export function familyColor(family: NutrientFamily): string {
  return `var(--fam-${family})`;
}

/** The soft wash used for screen tints and tiles, as a CSS value. */
export function familySoft(family: NutrientFamily): string {
  return `var(--fam-${family}-soft)`;
}

/** Each meal wears one family: breakfast sun, lunch leaf, snack coral, dinner berry. */
export const MEAL_FAMILY: Record<MealSlot, NutrientFamily> = {
  breakfast: "sun",
  lunch: "leaf",
  snacks: "coral",
  dinner: "berry",
};

/** Keep each question's colour when the Health choice changes its position. */
export const TARGETS_STEP_FAMILIES: Readonly<Partial<Record<string, NutrientFamily>>> = {
  profile: "sky", height: "leaf", health: "coral", activity: "coral", goal: "berry",
};
