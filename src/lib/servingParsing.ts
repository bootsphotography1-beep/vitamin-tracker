import { cupLabel, servingQuantity } from "./servingQuantity";
import { readServing, unitSize } from "./servingReader";
import type { Serving } from "../data/foodTypes";

/** Maximum plausible single serving weight in grams/ml (covers 1 US gallon ≈ 3,785 ml and large bottles). */
export const MAX_SERVING_GRAMS = 5000;

const LIQUID_PRODUCT_RE =
  /\b(water|sparkling|seltzer|mineral|spring|alkaline|distilled|purified|hydration|electrolyte|juice|milk|drink|beverage|soda|cola|tea|coffee|latte|espresso|smoothie|kombucha|cider|broth|stock|lemonade|nectar|shake|kefir|coconut\s+water)\b/i;

const CONTAINER_OR_LIQUID_SERVING_RE =
  /\b(bottle|can|glass|cup|carton|pouch|jug|pitcher|fl\.?\s*oz|ml|mlt|liter|litre|ltr|\d\s*l)\b/i;

function roundServing(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function isLikelyLiquid(productName?: string, servingText?: string): boolean {
  if (productName && LIQUID_PRODUCT_RE.test(productName)) return true;
  if (servingText && CONTAINER_OR_LIQUID_SERVING_RE.test(servingText)) return true;
  return false;
}

/** Extract a serving weight (g or ml-equivalent) from text such as "1 bottle (500 ml)", "1 L", or "16.9 fl oz". */
export function parseMeasureFromText(text?: string | null, stated?: number): { grams: number; isVolume: boolean } | null {
  const weight = text?.trim() ? readServing(text, stated).weight : null;
  const grams = weight ? roundServing(weight.amount) : 0;
  return grams > 0 && grams <= MAX_SERVING_GRAMS ? { grams, isVolume: weight!.volume } : null;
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

/** Does the label itself give this weight, printed or as "1 tsp"? A lone "1" is what a missing weight looks like, so it does not count. */
function printsWeight(text: string, grams: number): boolean {
  const weight = readServing(text, grams).weight;
  return !!weight && grams !== 1 && Math.abs(weight.amount - grams) <= grams * 0.02;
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
  const unitInfo = unitSize(input.unit);
  const cupUnit = /^cups?$/i.test(input.unit?.trim() ?? "");
  const text = repairOffServing(input.servingText?.trim() ?? "", input.gtin)
    || (cupUnit && rawQty ? cupLabel(String(input.quantity)) : "");
  const stated = rawQty !== null && unitInfo ? rawQty * unitInfo.factor : 0;
  // Of two printed weights ("1/4 cup (60 ml) (80.1 g)") the one the database counts with is the serving's,
  // unless it is a nutrient's ("1 mg (85 g)").
  const textMeasure = parseMeasureFromText(text, stated > 5 ? stated : undefined);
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
      // The weight the label prints wins over a converted "2 oz", and over a quantity the text does not contain
      // ("3.5 l?minas (55 g)" read as 3.5 litres).
      const printed = readServing(text, converted).weight;
      if (printed?.printed && textMeasure && (unitInfo.factor !== 1 || Math.abs(printed.amount - converted) > converted * 0.02)) {
        grams = textMeasure.grams;
        isVolume = textMeasure.isVolume;
      }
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

  if (grams === null && textMeasure) {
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
  // A small weight the label itself prints is real: "1 tsp (5 ml)", "1 tea bag (2 g)".
  if (grams !== null && grams <= 5 && liquid && !printsWeight(text, grams)) {
    const prodQty = parsePositiveNum(input.productQuantity);
    const prodUnit = unitSize(input.productQuantityUnit);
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
    if (serving.grams <= 5 && liquid && !printsWeight(serving.label, serving.grams)) {
      continue;
    }
    out.push(serving);
  }
  return out;
}
