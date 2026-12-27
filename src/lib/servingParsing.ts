import { cupLabel, normalizeFractions, servingQuantity } from "./servingQuantity";
import type { Serving } from "../data/foodTypes";

/** Maximum plausible single serving weight in grams/ml (covers 1 US gallon ≈ 3,785 ml and large bottles). */
export const MAX_SERVING_GRAMS = 5000;

/** Unit conversion table to grams (mass) or ml (volume, treated as ≈1 g/ml for standard liquids). */
const UNIT_FACTORS: Readonly<Record<string, { factor: number; isVolume: boolean }>> = {
  g: { factor: 1, isVolume: false },
  gm: { factor: 1, isVolume: false },
  gms: { factor: 1, isVolume: false },
  grm: { factor: 1, isVolume: false },
  gram: { factor: 1, isVolume: false },
  grams: { factor: 1, isVolume: false },
  kg: { factor: 1000, isVolume: false },
  kilogram: { factor: 1000, isVolume: false },
  kilograms: { factor: 1000, isVolume: false },
  mg: { factor: 0.001, isVolume: false },
  oz: { factor: 28.3495, isVolume: false },
  onz: { factor: 28.3495, isVolume: false },
  ounce: { factor: 28.3495, isVolume: false },
  ounces: { factor: 28.3495, isVolume: false },
  lb: { factor: 453.592, isVolume: false },
  lbs: { factor: 453.592, isVolume: false },
  pound: { factor: 453.592, isVolume: false },
  pounds: { factor: 453.592, isVolume: false },
  ml: { factor: 1, isVolume: true },
  mlt: { factor: 1, isVolume: true },
  milliliter: { factor: 1, isVolume: true },
  milliliters: { factor: 1, isVolume: true },
  millilitre: { factor: 1, isVolume: true },
  millilitres: { factor: 1, isVolume: true },
  cl: { factor: 10, isVolume: true },
  dl: { factor: 100, isVolume: true },
  l: { factor: 1000, isVolume: true },
  lt: { factor: 1000, isVolume: true },
  ltr: { factor: 1000, isVolume: true },
  liter: { factor: 1000, isVolume: true },
  liters: { factor: 1000, isVolume: true },
  litre: { factor: 1000, isVolume: true },
  litres: { factor: 1000, isVolume: true },
  "fl oz": { factor: 29.5735, isVolume: true },
  "fl. oz": { factor: 29.5735, isVolume: true },
  "fl. oz.": { factor: 29.5735, isVolume: true },
  "fl oz.": { factor: 29.5735, isVolume: true },
  fl_oz: { factor: 29.5735, isVolume: true },
  floz: { factor: 29.5735, isVolume: true },
  foz: { factor: 29.5735, isVolume: true },
  oza: { factor: 29.5735, isVolume: true },
  "fluid ounce": { factor: 29.5735, isVolume: true },
  "fluid ounces": { factor: 29.5735, isVolume: true },
  cup: { factor: 236.588, isVolume: true },
  cups: { factor: 236.588, isVolume: true },
  pt: { factor: 473.176, isVolume: true },
  pint: { factor: 473.176, isVolume: true },
  pints: { factor: 473.176, isVolume: true },
  qt: { factor: 946.353, isVolume: true },
  quart: { factor: 946.353, isVolume: true },
  quarts: { factor: 946.353, isVolume: true },
  gal: { factor: 3785.41, isVolume: true },
  gallon: { factor: 3785.41, isVolume: true },
  gallons: { factor: 3785.41, isVolume: true },
  tbsp: { factor: 14.7868, isVolume: true },
  tbs: { factor: 14.7868, isVolume: true },
  tablespoon: { factor: 14.7868, isVolume: true },
  tablespoons: { factor: 14.7868, isVolume: true },
  tsp: { factor: 4.9289, isVolume: true },
  teaspoon: { factor: 4.9289, isVolume: true },
  teaspoons: { factor: 4.9289, isVolume: true },
};

const MEASURE_RE =
  /((?:\d+\s+)?\d+\/\d+|\d+(?:[.,]\d+)?)\s*(fl\.?\s*oz\.?|fl_oz|floz|fluid\s+ounces?|foz|oza|mlt|ml|milliliters?|millilitres?|cl|dl|liters?|litres?|ltr|lt|l|kg|kilograms?|grm|grams?|gms|gm|g|mg|onz|ounces?|oz|lbs?|pounds?|cups?|pints?|pt|quarts?|qt|gallons?|gal|tablespoons?|tbsp|tbs|teaspoons?|tsp)\b/gi;

const LIQUID_PRODUCT_RE =
  /\b(water|sparkling|seltzer|mineral|spring|alkaline|distilled|purified|hydration|electrolyte|juice|milk|drink|beverage|soda|cola|tea|coffee|latte|espresso|smoothie|kombucha|cider|broth|stock|lemonade|nectar|shake|kefir|coconut\s+water)\b/i;

const CONTAINER_OR_LIQUID_SERVING_RE =
  /\b(bottle|can|glass|cup|carton|pouch|jug|pitcher|fl\.?\s*oz|ml|mlt|liter|litre|ltr|\d\s*l)\b/i;

function roundServing(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function normalizeUnitKey(unit?: string | null): string {
  if (!unit) return "";
  return unit.trim().toLowerCase().replace(/\s+/g, " ");
}

export function unitToGramsFactor(unit?: string | null): { factor: number; isVolume: boolean } | null {
  const key = normalizeUnitKey(unit);
  if (!key) return null;
  return UNIT_FACTORS[key] ?? null;
}

export function isLikelyLiquid(productName?: string, servingText?: string): boolean {
  if (productName && LIQUID_PRODUCT_RE.test(productName)) return true;
  if (servingText && CONTAINER_OR_LIQUID_SERVING_RE.test(servingText)) return true;
  return false;
}

function parseFirstMeasureIn(text: string): { grams: number; isVolume: boolean; unit: string } | null {
  MEASURE_RE.lastIndex = 0;
  let best: { grams: number; isVolume: boolean; unit: string } | null = null;
  let match: RegExpExecArray | null;
  while ((match = MEASURE_RE.exec(text)) !== null) {
    const rawNum = servingQuantity(match[1]);
    const unitInfo = unitToGramsFactor(match[2]);
    if (!Number.isFinite(rawNum) || rawNum <= 0 || !unitInfo) continue;
    const grams = roundServing(rawNum * unitInfo.factor);
    if (!Number.isFinite(grams) || grams <= 0 || grams > MAX_SERVING_GRAMS) continue;
    // Prefer an explicit g/ml/l/fl oz reading over smaller secondary units when multiple appear.
    if (!best || (grams >= 5 && best.grams < 5) || (/^cups?$/.test(best.unit) && !unitInfo.isVolume)) {
      best = { grams, isVolume: unitInfo.isVolume, unit: normalizeUnitKey(match[2]) };
    }
  }
  return best;
}

/** Extract a serving weight (g or ml-equivalent) from text such as "1 bottle (500 ml)", "1 L", or "16.9 fl oz". */
export function parseMeasureFromText(text?: string | null): { grams: number; isVolume: boolean } | null {
  if (!text || !text.trim()) return null;
  const trimmed = normalizeFractions(text.trim());
  // A printed weight wins over the water-equivalent volume, in either order.
  if (/cups?\b/i.test(trimmed)) {
    const mass = parseFirstMeasureIn(trimmed);
    if (mass && !mass.isVolume) return { grams: mass.grams, isVolume: false };
  }
  // Prefer parenthesized explicit measures first, e.g. "1 bottle (1 L)" or "1 portion (8 fl oz)".
  const parenMatches = trimmed.match(/\(([^)]+)\)/g);
  if (parenMatches) {
    for (const group of parenMatches) {
      const parsed = parseFirstMeasureIn(group.slice(1, -1));
      if (parsed) return { grams: parsed.grams, isVolume: parsed.isVolume };
    }
  }
  const direct = parseFirstMeasureIn(trimmed);
  return direct ? { grams: direct.grams, isVolume: direct.isVolume } : null;
}

// OFF 0850054726827 has "2 | (85 g)". The package photo shows 2/3 cup:
// https://images.openfoodfacts.org/images/products/085/005/472/6827/2.jpg
export function repairOffServing(text: string, gtin?: string): string {
  return gtin?.replace(/^0+/, "") === "850054726827" && /^2\s*\|\s*\(85\s*g\)$/i.test(text)
    ? "2/3 cup (85 g)" : text;
}

export interface OnlineServingInput {
  gtin?: string;
  quantity?: number | string | null;
  unit?: string | null;
  servingText?: string | null;
  productQuantity?: number | string | null;
  productQuantityUnit?: string | null;
  productName?: string;
  /** When true (USDA), append `(N g)` / `(N ml)` to household text if not already present. */
  appendWeightToLabel?: boolean;
}

function parsePositiveNum(v: number | string | null | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = servingQuantity(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

/**
 * Resolve an online food serving (OFF or USDA) into a sane gram weight.
 * - Properly converts liquid and imperial units (L, ml, fl oz, oz, cup, cl, dl, gal, etc.).
 * - Parses serving_size / householdServingFullText when unit is omitted or inconsistent
 *   (e.g. OFF `serving_quantity: 1` with `serving_size: "1 L"` -> 1000 g instead of 1 g).
 * - Rejects bogus <= 5 g servings on liquids/containers instead of creating a `1 serving = 1 g` entry.
 */
export function resolveOnlineServing(input: OnlineServingInput): Serving | null {
  const rawQty = parsePositiveNum(input.quantity);
  const unitInfo = unitToGramsFactor(input.unit);
  const cupUnit = /^cups?$/.test(normalizeUnitKey(input.unit));
  const text = repairOffServing(input.servingText?.trim() ?? "", input.gtin)
    || (cupUnit && rawQty ? cupLabel(String(input.quantity)) : "");
  const textMeasure = parseMeasureFromText(text);
  const liquid = isLikelyLiquid(input.productName, text);

  let grams: number | null = null;
  let isVolume = unitInfo?.isVolume ?? textMeasure?.isVolume ?? false;

  const cupText = /cups?\b/i.test(text);
  if (cupText && textMeasure && (!textMeasure.isVolume || cupUnit)) {
    grams = textMeasure.grams;
    isVolume = textMeasure.isVolume;
  } else if (rawQty !== null && !input.unit?.trim() && cupText && rawQty > 5) {
    // OFF's unitless quantity is normally the metric serving weight.
    grams = rawQty;
    isVolume = false;
  } else if (rawQty !== null && unitInfo) {
    const converted = roundServing(rawQty * unitInfo.factor);
    if (converted > 0 && converted <= MAX_SERVING_GRAMS) {
      grams = converted;
    }
  } else if (rawQty !== null && !input.unit?.trim()) {
    // OFF frequently sends `serving_quantity: 1` with no `serving_quantity_unit` while
    // `serving_size` says "1 L" or "16.9 fl oz". If the text names a unit and matches or
    // explains the quantity, trust the parsed measure over treating `rawQty` as grams.
    if (textMeasure) {
      grams = textMeasure.grams;
      isVolume = textMeasure.isVolume;
    } else if (rawQty <= MAX_SERVING_GRAMS) {
      grams = roundServing(rawQty);
    }
  } else if (textMeasure) {
    grams = textMeasure.grams;
    isVolume = textMeasure.isVolume;
  }

  // If the numeric field gave a suspiciously tiny value (<= 5 g, e.g. "1" entered for "1 bottle" or "1 L"
  // with unit wrongly tagged as "g" or "ml"), prefer a larger explicit measure parsed from serving text.
  if (grams !== null && grams <= 5 && textMeasure && textMeasure.grams >= 10) {
    grams = textMeasure.grams;
    isVolume = textMeasure.isVolume;
  }

  // Guard liquids & container servings against bogus <= 5 g weights (such as water with 1 serving = 1 g).
  if (grams !== null && grams <= 5 && liquid) {
    const prodQty = parsePositiveNum(input.productQuantity);
    const prodUnit = unitToGramsFactor(input.productQuantityUnit);
    if (prodQty !== null && prodUnit) {
      const prodGrams = roundServing(prodQty * prodUnit.factor);
      if (prodGrams >= 50 && prodGrams <= MAX_SERVING_GRAMS) {
        grams = prodGrams;
        isVolume = prodUnit.isVolume;
      } else {
        return null;
      }
    } else {
      return null;
    }
  }

  if (grams === null || !Number.isFinite(grams) || grams <= 0 || grams > MAX_SERVING_GRAMS) {
    return null;
  }

  const unitSuffix = isVolume ? "ml" : "g";
  let label: string;
  if (text) {
    if (input.appendWeightToLabel && !/\(\s*\d/.test(text)) {
      label = `${text} (${Math.round(grams)} ${unitSuffix})`;
    } else {
      label = text;
    }
  } else {
    label = `1 serving (${Math.round(grams)} ${unitSuffix})`;
  }

  return { label, grams };
}

/**
 * Repair or drop corrupt tiny liquid servings on cached/verified barcode foods
 * (for example `{ label: "1 L", grams: 1 }` -> `{ label: "1 L", grams: 1000 }`,
 * or `{ label: "1 bottle", grams: 1 }` on water -> dropped).
 */
export function sanitizeServingsForFood(servings: readonly Serving[], productName?: string, gtin?: string): Serving[] {
  const out: Serving[] = [];
  for (const original of servings) {
    const label = repairOffServing(original.label, gtin);
    const serving = label === original.label ? original : { ...original, label };
    if (!Number.isFinite(serving.grams) || serving.grams <= 0 || serving.grams > MAX_SERVING_GRAMS) continue;
    const textMeasure = parseMeasureFromText(serving.label);
    const liquid = isLikelyLiquid(productName, serving.label);
    if (serving.grams <= 5 && textMeasure && textMeasure.grams >= 10) {
      out.push({ label: serving.label, grams: textMeasure.grams });
      continue;
    }
    if (serving.grams <= 5 && liquid) {
      continue;
    }
    out.push(serving);
  }
  return out;
}
