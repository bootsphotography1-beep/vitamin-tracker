import type { NutrientId, Unit } from "../data/nutrients";

/**
 * Tolerable upper intake levels for adults (19 and over), in the registry's own units.
 * Source: the National Academies' DRI reports (UL tables), the same family as the app's DRI references.
 * Used only to PAUSE a celebration and to show a neutral heads-up ("is above its upper limit today").
 * It never gives dosing advice and never recommends an amount.
 *
 * Left out on purpose, because the UL covers only one chemical form and the app sums every form:
 * vitamin A (preformed only), vitamin E, niacin and folate (supplement and fortified forms only), magnesium
 * (supplement forms only). Nutrients with no UL (vitamin K, B12, potassium and others) are not listed.
 * PROPOSED values for Fin and a reviewer to confirm.
 */
export const UPPER_LIMITS: Partial<Record<NutrientId, { value: number; unit: Unit }>> = {
  vitaminC: { value: 2000, unit: "mg" },
  vitaminD: { value: 100, unit: "mcg" },
  vitaminB6: { value: 100, unit: "mg" },
  calcium: { value: 2500, unit: "mg" },
  phosphorus: { value: 4000, unit: "mg" },
  iron: { value: 45, unit: "mg" },
  zinc: { value: 40, unit: "mg" },
  copper: { value: 10, unit: "mg" },
  manganese: { value: 11, unit: "mg" },
  selenium: { value: 400, unit: "mcg" },
  iodine: { value: 1100, unit: "mcg" },
  molybdenum: { value: 2000, unit: "mcg" },
  fluoride: { value: 10000, unit: "mcg" },
  choline: { value: 3500, unit: "mg" },
};

/** Which of today's totals are above their upper limit. A nutrient with an unknown amount is never reported. */
export function nutrientsAboveLimit(totals: Partial<Record<NutrientId, { sum: number | null; unit: Unit }>>): NutrientId[] {
  const out: NutrientId[] = [];
  (Object.keys(UPPER_LIMITS) as NutrientId[]).forEach((id) => {
    const limit = UPPER_LIMITS[id];
    const total = totals[id];
    if (!limit || !total || total.sum == null || !Number.isFinite(total.sum)) return;
    if (total.unit !== limit.unit) return;
    if (total.sum > limit.value) out.push(id);
  });
  return out;
}
