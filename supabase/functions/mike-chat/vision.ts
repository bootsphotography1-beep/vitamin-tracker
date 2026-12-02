/** Photo scan: Gemini names each food on the plate and estimates its grams.
 *  Gemini never returns nutrition — the app looks every item up in USDA data
 *  and the person confirms each line before anything is logged. */

import { callGemini, type GeminiCall } from "./gemini.ts";

export const MAX_IMAGE_BASE64_CHARS = 1_400_000; // about 1 MB of JPEG
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_ITEMS = 8;

export interface VisionRequest {
  mimeType: string;
  data: string;
  mealSlot: string;
}

export interface VisionItem {
  name: string;
  grams: number;
  preparation: string;
  confidence: number;
}

export function normalizeVisionRequest(record: Record<string, unknown>): VisionRequest | { error: string } {
  const image = record.image as { mimeType?: unknown; data?: unknown } | undefined;
  const mimeType = typeof image?.mimeType === "string" ? image.mimeType.toLowerCase() : "";
  const data = typeof image?.data === "string" ? image.data.replace(/\s+/g, "") : "";
  if (!ALLOWED_MIME.has(mimeType)) return { error: "Send a JPEG, PNG or WebP photo." };
  if (!data || data.length > MAX_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
    return { error: "That photo couldn't be read or is too large." };
  }
  const mealSlot = typeof record.mealSlot === "string" ? record.mealSlot.slice(0, 20) : "";
  return { mimeType, data, mealSlot };
}

export const VISION_SYSTEM_PROMPT = [
  "You look at one photo of a meal and list every distinct food and drink in it.",
  "Rules:",
  "1. One item per food. A mixed plate is several items (for example: salmon, rice, spinach).",
  "2. Name each item the way a USDA food database would: the food, then its state, e.g. 'salmon, cooked', 'white rice, cooked', 'avocado, raw', 'olive oil'.",
  "3. Estimate the grams of the edible portion you can see. Use the plate, cutlery and hands for scale.",
  "4. List visible oils, butter, dressings and sauces as their own items with grams; they carry most hidden calories.",
  "5. confidence is 0 to 1: how sure you are of the food's identity.",
  "6. Never give calories or nutrients. If there is no food in the photo, return an empty list.",
].join("\n");

export const VISION_SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING" },
          grams: { type: "NUMBER" },
          preparation: { type: "STRING" },
          confidence: { type: "NUMBER" },
        },
        required: ["name", "grams", "confidence"],
      },
    },
  },
  required: ["items"],
};

export function parseVisionItems(text: string): VisionItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const items = (parsed as { items?: unknown })?.items;
  if (!Array.isArray(items)) return [];
  const out: VisionItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim().slice(0, 60) : "";
    const grams = Number(item.grams);
    const confidence = Number(item.confidence);
    if (!name || !Number.isFinite(grams) || grams <= 0) continue;
    out.push({
      name,
      grams: Math.min(1500, Math.max(1, Math.round(grams))),
      preparation: typeof item.preparation === "string" ? item.preparation.trim().slice(0, 30) : "",
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : 0.5,
    });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

export async function analyzeMealPhoto(call: GeminiCall, request: VisionRequest): Promise<VisionItem[]> {
  const hint = request.mealSlot ? ` The person is logging ${request.mealSlot}.` : "";
  const result = await callGemini(call, {
    system: VISION_SYSTEM_PROMPT,
    parts: [
      { text: `List the foods in this photo.${hint}` },
      { inline_data: { mime_type: request.mimeType, data: request.data } },
    ],
    schema: VISION_SCHEMA,
    temperature: 0.1,
    maxOutputTokens: 800,
  });
  return parseVisionItems(result.text);
}
