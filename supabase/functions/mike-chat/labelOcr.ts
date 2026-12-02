/** Gemini Vision Nutrition Facts label OCR + verified barcode submission validation.
 *  Null vs zero rule: unlisted nutrients stay `null`; `0` is emitted ONLY when
 *  literally printed as `0` on the label. */

import { callGemini, firstJsonObject, type GeminiCall } from "./gemini.ts";
import { MAX_IMAGE_BASE64_CHARS } from "./vision.ts";

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_SERVING_UNITS = new Set([
  "g",
  "ml",
  "oz",
  "cup",
  "tbsp",
  "tsp",
  "piece",
  "bar",
  "scoop",
  "slice",
  "serving",
]);

export const LABEL_NUTRIENT_KEYS = [
  "energy",
  "protein",
  "carbohydrates",
  "totalFat",
  "fiber",
  "calcium",
  "iron",
  "magnesium",
  "potassium",
  "sodium",
  "vitaminA",
  "vitaminC",
  "vitaminD",
  "vitaminB12",
  "folateDfe",
] as const;

export type LabelNutrientKey = (typeof LABEL_NUTRIENT_KEYS)[number];

export interface LabelOcrRequest {
  mimeType: string;
  data: string;
  gtinUpc: string;
}

export interface LabelOcrResult {
  name: string | null;
  brand: string | null;
  servingAmount: number | null;
  servingUnit: string | null;
  servingGrams: number | null;
  perServing: Record<LabelNutrientKey, number | null>;
  convertedFromDv: string[];
  confidence: number;
  warnings: string[];
}

function nullableNumberSchema(): Record<string, unknown> {
  return { type: "number", nullable: true };
}

export const LABEL_OCR_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    name: { type: "string", nullable: true },
    brand: { type: "string", nullable: true },
    servingAmount: nullableNumberSchema(),
    servingUnit: { type: "string", nullable: true },
    servingGrams: nullableNumberSchema(),
    perServing: {
      type: "object",
      properties: {
        energy: nullableNumberSchema(),
        protein: nullableNumberSchema(),
        carbohydrates: nullableNumberSchema(),
        totalFat: nullableNumberSchema(),
        fiber: nullableNumberSchema(),
        calcium: nullableNumberSchema(),
        iron: nullableNumberSchema(),
        magnesium: nullableNumberSchema(),
        potassium: nullableNumberSchema(),
        sodium: nullableNumberSchema(),
        vitaminA: nullableNumberSchema(),
        vitaminC: nullableNumberSchema(),
        vitaminD: nullableNumberSchema(),
        vitaminB12: nullableNumberSchema(),
        folateDfe: nullableNumberSchema(),
      },
      required: [...LABEL_NUTRIENT_KEYS],
    },
    convertedFromDv: { type: "array", items: { type: "string" } },
    confidence: { type: "number" },
    warnings: { type: "array", items: { type: "string" } },
  },
  required: [
    "name",
    "brand",
    "servingAmount",
    "servingUnit",
    "servingGrams",
    "perServing",
    "convertedFromDv",
    "confidence",
    "warnings",
  ],
};

export const LABEL_OCR_SYSTEM_PROMPT = [
  "You extract structured Nutrition Facts data from one photograph of a packaged food label.",
  "Strict honesty rules:",
  "1. Return null for ANY nutrient that is not explicitly printed on the label. Never guess or invent numbers.",
  "2. Return 0 ONLY when the label explicitly prints 0 (or 0g / 0mg / 0mcg / 0% DV).",
  "3. Units: energy in kcal, macros & fiber in grams (g), minerals & vitaminC in mg (sodium, calcium, iron, magnesium, potassium, vitaminC), vitaminA in mcg RAE, vitaminD in mcg (if only IU is shown, 1 mcg = 40 IU), vitaminB12 in mcg, folateDfe in mcg DFE.",
  "4. If a vitamin or mineral shows ONLY % Daily Value with no absolute unit printed, convert using standard FDA adult DV (Vit D 20mcg, Calcium 1300mg, Iron 18mg, Potassium 4700mg, Vit C 90mg, Vit A 900mcg, Vit B12 2.4mcg, Folate 400mcg DFE, Magnesium 420mg) and add that field key to convertedFromDv.",
  "5. servingGrams must be the explicit gram or ml weight printed in parentheses for one serving (for example '(55g)' -> 55). If no gram/ml weight is visible, set servingGrams to null.",
  "6. servingUnit must be one of: g, ml, oz, cup, tbsp, tsp, piece, bar, scoop, slice, serving (or null if unclear).",
  "7. Add concise warnings (e.g. blurry text, cropped label, missing serving weight in grams) when applicable.",
].join("\n");

export function normalizeLabelOcrRequest(record: Record<string, unknown>): LabelOcrRequest | { error: string } {
  const image = record.image as { mimeType?: unknown; data?: unknown } | undefined;
  const mimeType = typeof image?.mimeType === "string" ? image.mimeType.toLowerCase() : "";
  const data = typeof image?.data === "string" ? image.data.replace(/\s+/g, "") : "";
  if (!ALLOWED_MIME.has(mimeType)) return { error: "Send a JPEG, PNG or WebP label photo." };
  if (!data || data.length > MAX_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    return { error: "That label photo couldn't be read or is too large." };
  }
  const rawCode = typeof record.gtinUpc === "string" ? record.gtinUpc.replace(/\D/g, "") : "";
  const gtinUpc = rawCode.length >= 8 && rawCode.length <= 14 ? rawCode : "";
  return { mimeType, data, gtinUpc };
}

function cleanNonNeg(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 1000) / 1000;
}

export function parseLabelOcrResult(text: string): LabelOcrResult {
  const parsed = firstJsonObject(text) as Record<string, unknown> | null;
  const emptyPerServing = Object.fromEntries(LABEL_NUTRIENT_KEYS.map((k) => [k, null])) as Record<
    LabelNutrientKey,
    number | null
  >;
  if (!parsed || typeof parsed !== "object") {
    return {
      name: null,
      brand: null,
      servingAmount: null,
      servingUnit: null,
      servingGrams: null,
      perServing: emptyPerServing,
      convertedFromDv: [],
      confidence: 0,
      warnings: ["Couldn't read numbers from that photo. Enter the label manually or retake in brighter light."],
    };
  }

  const rawPerServing =
    parsed.perServing && typeof parsed.perServing === "object"
      ? (parsed.perServing as Record<string, unknown>)
      : {};
  const perServing = { ...emptyPerServing };
  for (const key of LABEL_NUTRIENT_KEYS) {
    perServing[key] = cleanNonNeg(rawPerServing[key]);
  }

  const rawUnit = typeof parsed.servingUnit === "string" ? parsed.servingUnit.trim().toLowerCase() : "";
  const servingUnit = ALLOWED_SERVING_UNITS.has(rawUnit) ? rawUnit : null;
  const servingAmount = cleanNonNeg(parsed.servingAmount);
  const servingGramsRaw = cleanNonNeg(parsed.servingGrams);
  const servingGrams = servingGramsRaw != null && servingGramsRaw > 0 ? servingGramsRaw : null;

  const convertedFromDv = Array.isArray(parsed.convertedFromDv)
    ? parsed.convertedFromDv.filter((k): k is string => typeof k === "string" && (LABEL_NUTRIENT_KEYS as readonly string[]).includes(k))
    : [];
  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings
        .filter((w): w is string => typeof w === "string" && w.trim().length > 0)
        .map((w) => w.trim().slice(0, 180))
    : [];
  const rawConfidence = typeof parsed.confidence === "number" && Number.isFinite(parsed.confidence) ? parsed.confidence : 0.5;
  const confidence = Math.min(1, Math.max(0, rawConfidence));

  return {
    name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim().slice(0, 120) : null,
    brand: typeof parsed.brand === "string" && parsed.brand.trim() ? parsed.brand.trim().slice(0, 80) : null,
    servingAmount: servingAmount != null && servingAmount > 0 ? servingAmount : null,
    servingUnit,
    servingGrams,
    perServing,
    convertedFromDv,
    confidence,
    warnings,
  };
}

export async function extractNutritionLabel(call: GeminiCall, request: LabelOcrRequest): Promise<LabelOcrResult> {
  const codeHint = request.gtinUpc ? ` Barcode digits: ${request.gtinUpc}.` : "";
  const result = await callGemini(call, {
    system: LABEL_OCR_SYSTEM_PROMPT,
    parts: [
      { text: `Extract the Nutrition Facts label.${codeHint}` },
      { inline_data: { mime_type: request.mimeType, data: request.data } },
    ],
    schema: LABEL_OCR_SCHEMA,
    temperature: 0.05,
    maxOutputTokens: 900,
  });
  return parseLabelOcrResult(result.text);
}

export interface BarcodeSubmissionNormalized {
  gtinUpc: string;
  name: string;
  brand: string | null;
  servingGrams: number;
  servingLabel: string;
  perServing: Record<string, number>;
  ocrMetadata: Record<string, unknown> | null;
}

export function normalizeBarcodeSubmitPayload(
  record: Record<string, unknown>,
): BarcodeSubmissionNormalized | { error: string } {
  const gtinRaw = typeof record.gtinUpc === "string" ? record.gtinUpc.replace(/\D/g, "") : "";
  if (!/^[0-9]{8,14}$/.test(gtinRaw)) {
    return { error: "A valid 8 to 14 digit barcode is required." };
  }
  const name = typeof record.name === "string" ? record.name.trim().slice(0, 140) : "";
  if (!name) return { error: "Product name is required." };
  const servingGrams = typeof record.servingGrams === "number" ? record.servingGrams : Number(record.servingGrams);
  if (!Number.isFinite(servingGrams) || servingGrams <= 0 || servingGrams > 100_000) {
    return { error: "A valid serving weight in grams is required." };
  }
  const servingLabel =
    typeof record.servingLabel === "string" && record.servingLabel.trim()
      ? record.servingLabel.trim().slice(0, 60)
      : "1 serving";
  const brand = typeof record.brand === "string" && record.brand.trim() ? record.brand.trim().slice(0, 100) : null;

  const rawPer =
    record.perServing && typeof record.perServing === "object"
      ? (record.perServing as Record<string, unknown>)
      : {};
  const perServing: Record<string, number> = {};
  for (const key of LABEL_NUTRIENT_KEYS) {
    const val = rawPer[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      perServing[key] = Math.round(val * 1000) / 1000;
    }
  }

  const ocrMetadata =
    record.ocrMetadata && typeof record.ocrMetadata === "object" && !Array.isArray(record.ocrMetadata)
      ? (record.ocrMetadata as Record<string, unknown>)
      : null;

  return {
    gtinUpc: gtinRaw,
    name,
    brand,
    servingGrams: Math.round(servingGrams * 100) / 100,
    servingLabel,
    perServing,
    ocrMetadata,
  };
}
