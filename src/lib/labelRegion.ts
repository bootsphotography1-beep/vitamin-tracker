/** Regional nutrition-label formats. Each region renders the same underlying
 *  per-100 g records with local units and column headings. */

export type LabelRegion = "US" | "CA" | "EU" | "AU";

/** The label format the device's locale implies. Used as the default when a
 *  food does not carry an explicit `labelRegion`. */
export function deviceLabelRegion(locale = typeof navigator === "undefined" ? "en-US" : navigator.language): LabelRegion {
  const country = locale?.match(/[-_]([a-z]{2})(?:$|[-_])/i)?.[1].toUpperCase();
  if (country === "CA") return "CA";
  if (country === "AU" || country === "NZ") return "AU";
  if (country && "GB IE AT BE BG HR CY CZ DK EE FI FR DE GR HU IT LV LT LU MT NL PL PT RO SK SI ES SE CH NO IS".split(" ").includes(country)) return "EU";
  return "US";
}

export function isLabelRegion(value: unknown): value is LabelRegion {
  return value === "US" || value === "CA" || value === "EU" || value === "AU";
}

/** kcal → kJ (1 kcal = 4.184 kJ exactly). */
export function kcalToKj(kcal: number): number {
  return kcal * 4.184;
}

/** Sodium (mg) → salt (g). 1 g salt ≈ 400 mg sodium (NaCl: 393.4 mg Na per g,
 *  rounded to 400 for label declarations per EU FIC No 1169/2011). */
export function sodiumMgToSaltG(sodiumMg: number): number {
  return sodiumMg / 400;
}

/** Available carbohydrate = total carbohydrate − fibre. Internal records
 *  always store total; EU/AU labels declare available. */
export function availableCarbsG(totalG: number | null | undefined, fiberG: number | null | undefined): number | null {
  if (totalG == null) return null;
  return Math.max(0, totalG - (fiberG ?? 0));
}
