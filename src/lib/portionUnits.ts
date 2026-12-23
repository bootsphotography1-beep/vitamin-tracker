import type { Serving } from "../data/foodTypes";
import { msg } from "../i18n";

/** Sentinel value for the base gram unit in PortionScreen's unit picker. */
export const GRAMS_UNIT_VALUE = "__grams__";

export interface UniversalUnit {
  /** Stable value stored in the Serving Size picker & drafts. */
  id: string;
  /** Dropdown label shown in the Serving Size selector. */
  label: string;
  /** Compact abbreviation used in Amount (<unit>) and portion readouts. */
  shortLabel: string;
  /** Grams per 1 unit (exact for mass; density-adjusted or water-equivalent for volume). */
  grams: number;
  /** Volume in US milliliters (set only for volume units). */
  ml?: number;
  /** Mass units are exact for every food; volume units scale by food density when known. */
  kind: "mass" | "volume";
  /** Optional subtitle shown on the right of the dropdown option. */
  detail: string;
  /** True when this volume unit uses a water-weight fallback (1 g/ml) rather
   *  than a density measured from the food's own volume serving. */
  estimatedDensity?: boolean;
}

/**
 * Standard weight and kitchen-volume units offered on EVERY food regardless
 * of whether the food's USDA/label record lists them. Mass conversions use
 * exact international avoirdupois constants; kitchen volumes derive their
 * density from the food's own volume servings whenever available (e.g. rolled
 * oats ½ cup = 40 g -> 1 cup = 80 g), falling back transparently to a water
 * baseline (1 g/ml) when no volume serving exists.
 */
export const UNIVERSAL_UNITS: readonly UniversalUnit[] = [
  {
    id: "__unit:oz__",
    label: msg("oz (ounces)"),
    shortLabel: "oz",
    grams: 28.3495,
    kind: "mass",
    detail: "28.3 g",
  },
  {
    id: "__unit:lb__",
    label: msg("lb (pounds)"),
    shortLabel: "lb",
    grams: 453.592,
    kind: "mass",
    detail: "453.6 g",
  },
  {
    id: "__unit:ml__",
    label: msg("ml (milliliters)"),
    shortLabel: "ml",
    grams: 1,
    ml: 1,
    kind: "volume",
    detail: "~1 g est.",
    estimatedDensity: true,
  },
  {
    id: "__unit:fl_oz__",
    label: msg("fl oz (fluid ounces)"),
    shortLabel: "fl oz",
    grams: 29.5735,
    ml: 29.5735,
    kind: "volume",
    detail: "~29.6 g est.",
    estimatedDensity: true,
  },
  {
    id: "__unit:tsp__",
    label: msg("tsp (teaspoon)"),
    shortLabel: "tsp",
    grams: 4.9289,
    ml: 4.9289,
    kind: "volume",
    detail: "~4.9 g est.",
    estimatedDensity: true,
  },
  {
    id: "__unit:tbsp__",
    label: msg("tbsp (tablespoon)"),
    shortLabel: "tbsp",
    grams: 14.7868,
    ml: 14.7868,
    kind: "volume",
    detail: "~14.8 g est.",
    estimatedDensity: true,
  },
  {
    id: "__unit:cup__",
    label: msg("cup (US cup)"),
    shortLabel: "cup",
    grams: 236.588,
    ml: 236.588,
    kind: "volume",
    detail: "~236.6 g est.",
    estimatedDensity: true,
  },
] as const;

const UNIVERSAL_BY_ID = new Map<string, UniversalUnit>(
  UNIVERSAL_UNITS.map((u) => [u.id, u]),
);
const UNIVERSAL_BY_LABEL = new Map<string, UniversalUnit>(
  UNIVERSAL_UNITS.map((u) => [u.label, u]),
);

const UNICODE_FRACTIONS: Record<string, number> = {
  "¼": 0.25,
  "½": 0.5,
  "¾": 0.75,
  "⅓": 1 / 3,
  "⅔": 2 / 3,
  "⅛": 0.125,
  "⅜": 0.375,
  "⅝": 0.625,
  "⅞": 0.875,
};

function parseLeadingQuantity(raw: string): number | null {
  const s = raw.trim();
  if (!s) return 1;
  // Mixed unicode fraction e.g. "1 ½" or "1½"
  const mixedUni = /^(\d+)\s*([¼½¾⅓⅔⅛⅜⅝⅞])$/.exec(s);
  if (mixedUni) return Number(mixedUni[1]) + (UNICODE_FRACTIONS[mixedUni[2]] ?? 0);
  if (UNICODE_FRACTIONS[s] !== undefined) return UNICODE_FRACTIONS[s];
  // Mixed ASCII fraction e.g. "1 1/2"
  const mixedFrac = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (mixedFrac) {
    const den = Number(mixedFrac[3]);
    return den > 0 ? Number(mixedFrac[1]) + Number(mixedFrac[2]) / den : null;
  }
  // Simple ASCII fraction e.g. "1/2"
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac) {
    const den = Number(frac[2]);
    return den > 0 ? Number(frac[1]) / den : null;
  }
  const num = Number(s);
  return Number.isFinite(num) && num > 0 ? num : null;
}

const VOLUME_UNIT_ML: ReadonlyArray<[RegExp, number]> = [
  [/^((?:\d+\s+)?(?:\d+\s*\/\s*\d+|[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?))?\s*(?:cups?|c\.)\b/i, 236.588],
  [/^((?:\d+\s+)?(?:\d+\s*\/\s*\d+|[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?))?\s*(?:tbsp|tbs|tablespoons?)\b/i, 14.7868],
  [/^((?:\d+\s+)?(?:\d+\s*\/\s*\d+|[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?))?\s*(?:tsp|teaspoons?)\b/i, 4.9289],
  [/^((?:\d+\s+)?(?:\d+\s*\/\s*\d+|[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?))?\s*(?:fl\.?\s*oz|fluid\s*ounces?)\b/i, 29.5735],
  [/^((?:\d+\s+)?(?:\d+\s*\/\s*\d+|[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?))?\s*(?:ml|milliliters?|millilitres?)\b/i, 1],
  [/^((?:\d+\s+)?(?:\d+\s*\/\s*\d+|[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?))?\s*(?:l|liters?|litres?)\b/i, 1000],
];

/**
 * Derive a food's true gram-per-milliliter density from its own USDA/label
 * volume servings when present (for example, Quaker Rolled Oats lists
 * `1/2 cup (40 g)` -> 80 g/cup -> 0.338 g/ml, preventing a generic water-weight
 * cup from overstating nutrition by nearly 3x).
 */
export function inferFoodVolumeDensity(foodServings: readonly Serving[]): number | null {
  for (const serving of foodServings) {
    if (!Number.isFinite(serving.grams) || serving.grams <= 0) continue;
    // Skip any synthetic universal label that might live in a draft.
    if (UNIVERSAL_BY_LABEL.has(serving.label)) continue;
    const clean = serving.label.replace(/\([^)]*\)/g, " ").trim();
    for (const [pattern, mlPerUnit] of VOLUME_UNIT_ML) {
      const match = pattern.exec(clean);
      if (!match) continue;
      const qty = parseLeadingQuantity(match[1] ?? "");
      if (qty == null || qty <= 0) continue;
      const totalMl = qty * mlPerUnit;
      // Ignore corrupt tiny weights attached to large volume servings (e.g. 1 L -> 1 g).
      if (totalMl >= 50 && serving.grams <= 5) continue;
      const density = serving.grams / totalMl;
      if (Number.isFinite(density) && density >= 0.04 && density <= 2.5) {
        return density;
      }
    }
  }
  return null;
}

function formatDetailGrams(grams: number, estimated: boolean): string {
  const rounded = grams < 1 ? Math.round(grams * 100) / 100 : Math.round(grams * 10) / 10;
  return estimated ? `~${rounded} g est.` : `${rounded} g`;
}

/** Return universal units calibrated to a specific food's known volume density
 *  whenever the food carries a volume serving (cup, tbsp, tsp, fl oz, ml). */
export function universalUnitsForFood(foodServings: readonly Serving[]): UniversalUnit[] {
  const density = inferFoodVolumeDensity(foodServings);
  if (density == null) return [...UNIVERSAL_UNITS];
  return UNIVERSAL_UNITS.map((unit) => {
    if (unit.kind !== "volume" || unit.ml == null) return unit;
    const calibratedGrams = Math.round(unit.ml * density * 10000) / 10000;
    return {
      ...unit,
      grams: calibratedGrams,
      detail: formatDetailGrams(calibratedGrams, false),
      estimatedDensity: false,
    };
  });
}

/** Look up a universal unit by its stable id (`__unit:oz__`) or display label (`oz (ounces)`). */
export function findUniversalUnit(value: string): UniversalUnit | undefined {
  return UNIVERSAL_BY_ID.get(value) ?? UNIVERSAL_BY_LABEL.get(value);
}

/** Merge a food's specific USDA/label servings with the density-calibrated
 *  universal units list so every food supports g, oz, lb, ml, fl oz, tsp,
 *  tbsp, and cup accurately. */
export function resolveServingUnit(
  value: string,
  foodServings: readonly Serving[],
): {
  label: string;
  shortLabel?: string;
  grams: number;
  universal: boolean;
  estimatedDensity?: boolean;
} | undefined {
  const baseUniversal = findUniversalUnit(value);
  if (baseUniversal) {
    const calibrated = universalUnitsForFood(foodServings).find((u) => u.id === baseUniversal.id) ?? baseUniversal;
    return {
      label: calibrated.label,
      shortLabel: calibrated.shortLabel,
      grams: calibrated.grams,
      universal: true,
      estimatedDensity: calibrated.estimatedDensity,
    };
  }
  const matched = foodServings.find((s) => s.label === value);
  if (!matched) return undefined;
  return {
    label: matched.label,
    grams: matched.grams,
    universal: false,
    estimatedDensity: false,
  };
}

/** Format a converted quantity cleanly for an editable numeric field without
 *  ever rounding a small positive portion (e.g. `1 g -> lb`) down to `0`. */
export function formatConvertedAmount(raw: number, isUniversal: boolean): string {
  if (!Number.isFinite(raw) || raw <= 0) return "";
  if (isUniversal) {
    if (raw >= 100) return String(Math.round(raw * 10) / 10);
    if (raw >= 1) return String(Math.round(raw * 100) / 100);
    if (raw >= 0.01) return String(Math.round(raw * 1000) / 1000);
    return String(Number(raw.toPrecision(3)));
  }
  return String(Number(raw.toPrecision(10)));
}

/** Units supported when entering a custom nutrition label. */
export const CUSTOM_FOOD_UNITS: ReadonlyArray<{ id: string; label: string; shortLabel: string; gramsPerUnit: number; kind: "mass" | "volume" }> = [
  { id: "g", label: "g (grams)", shortLabel: "g", gramsPerUnit: 1, kind: "mass" },
  { id: "oz", label: "oz (ounces)", shortLabel: "oz", gramsPerUnit: 28.3495, kind: "mass" },
  { id: "lb", label: "lb (pounds)", shortLabel: "lb", gramsPerUnit: 453.592, kind: "mass" },
  { id: "ml", label: "ml (milliliters)", shortLabel: "ml", gramsPerUnit: 1, kind: "volume" },
  { id: "fl_oz", label: "fl oz (fluid ounces)", shortLabel: "fl oz", gramsPerUnit: 29.5735, kind: "volume" },
  { id: "tsp", label: "tsp (teaspoon)", shortLabel: "tsp", gramsPerUnit: 4.9289, kind: "volume" },
  { id: "tbsp", label: "tbsp (tablespoon)", shortLabel: "tbsp", gramsPerUnit: 14.7868, kind: "volume" },
  { id: "cup", label: "cup (US cup)", shortLabel: "cup", gramsPerUnit: 236.588, kind: "volume" },
];
