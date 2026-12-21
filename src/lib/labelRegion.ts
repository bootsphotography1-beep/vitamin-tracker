/** Regional nutrition-label formats. Each region renders the same underlying
 *  per-100 g records with local units and column headings. */

export type LabelRegion = "US" | "CA" | "EU" | "AU";

/** The label format the device's locale implies. Used as the default when a
 *  food does not carry an explicit `labelRegion`. */
export function deviceLabelRegion(
  locale = typeof navigator === "undefined" ? "" : navigator.language,
  timeZone?: string,
): LabelRegion {
  const country = locale?.match(/^[a-z]{2,3}(?:[-_][a-z]{4})?[-_]([a-z]{2})(?:$|[-_])/i)?.[1].toUpperCase();
  if (country === "US") return "US";
  if (country === "CA") return "CA";
  if (country === "AU" || country === "NZ") return "AU";
  if (country && "GB IE AT BE BG HR CY CZ DK EE FI FR DE GR HU IT LV LT LU MT NL PL PT RO SK SI ES SE CH NO IS".split(" ").includes(country)) return "EU";
  // A language-only device setting is common. No location access or network lookup.
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  if (/^(Canada\/|America\/(Toronto|Vancouver|Montreal|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Moncton|Whitehorse|Iqaluit|Dawson|Dawson_Creek|Fort_Nelson|Glace_Bay|Goose_Bay|Inuvik|Rankin_Inlet|Resolute|Swift_Current|Yellowknife)$)/.test(zone)) return "CA";
  if (/^(Australia\/|Pacific\/(Auckland|Chatham)$)/.test(zone)) return "AU";
  if (zone.startsWith("Europe/")) return "EU";
  return "US";
}

export function isLabelRegion(value: unknown): value is LabelRegion {
  return value === "US" || value === "CA" || value === "EU" || value === "AU";
}

const LABEL_PREFERENCE = "mike:food-label-region:v1";

/** This is a preference for new entries. A region printed on a scanned label wins. */
export function preferredLabelRegion(): LabelRegion {
  try {
    const stored = window.localStorage.getItem(LABEL_PREFERENCE);
    if (isLabelRegion(stored)) return stored;
  } catch { /* Storage can be unavailable in private browsing. */ }
  return deviceLabelRegion();
}

export function rememberLabelRegion(region: LabelRegion | null) {
  try {
    if (region) window.localStorage.setItem(LABEL_PREFERENCE, region);
    else window.localStorage.removeItem(LABEL_PREFERENCE);
  } catch { /* The current draft still retains the choice. */ }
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
