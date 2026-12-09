import { NUTRIENT_MAP, type NutrientId } from "../../data/nutrients";
import {
  percentOfDri,
  percentOfFdaDv,
  type NutritionProfile,
} from "../../lib/nutrientReference";
import { ageBandForAge } from "../../lib/nutritionTargets";
import { RING_NUTRIENT_ORDER } from "../micronutrientRingGeometry";

/** A meal's share of a day, for each of the ring's 28 nutrients. */
export interface MealCoverage {
  /** Percent of a day's reference, in RING_NUTRIENT_ORDER; null = unknown. */
  percents: (number | null)[];
  /** How many nutrients reached LIT_PERCENT of a day from this meal alone. */
  lit: number;
  /** The nutrient this meal did the most for, when any is known. */
  top: { id: NutrientId; label: string; percent: number } | null;
  /** True when the percentages are the person's own DRI targets, false when
   *  they are the general FDA Daily Values (no age or sex yet). */
  personal: boolean;
}

/** A meal "lights" a nutrient when it brings at least a tenth of the day. */
export const LIT_PERCENT = 10;

/** The profile with its age band filled in from an exact age, so the DRI
 *  tables can answer for someone who has only typed their age. */
function withAgeBand(profile: NutritionProfile | undefined): NutritionProfile | undefined {
  if (!profile) return undefined;
  if (profile.ageBand || typeof profile.age !== "number") return profile;
  const ageBand = ageBandForAge(profile.age);
  return ageBand ? { ...profile, ageBand } : profile;
}

/** What one meal did for each ring nutrient. Uses the person's DRI targets
 *  when their profile can answer, otherwise the general FDA Daily Values. */
export function mealCoverage(
  totals: Partial<Record<NutrientId, { sum: number | null }>>,
  profile?: NutritionProfile,
): MealCoverage {
  const resolved = withAgeBand(profile);
  let personal = false;
  const percents = RING_NUTRIENT_ORDER.map((id) => {
    const amount = totals[id]?.sum ?? null;
    if (amount == null) return null;
    const dri = resolved ? percentOfDri(id, amount, resolved) : null;
    if (dri != null) {
      personal = true;
      return dri;
    }
    return percentOfFdaDv(id, amount);
  });
  let top: MealCoverage["top"] = null;
  let lit = 0;
  percents.forEach((percent, index) => {
    if (percent == null) return;
    if (percent >= LIT_PERCENT) lit += 1;
    if (!top || percent > top.percent) {
      const id = RING_NUTRIENT_ORDER[index];
      top = { id, label: NUTRIENT_MAP[id].label, percent };
    }
  });
  return { percents, lit, top, personal };
}
