/** Gemini structured parser for voice/text food logging in Talk to Mike.
 *  Strictly separates spoken food items + household quantities + gram weight
 *  estimates from nutrition facts — the model NEVER outputs calories or
 *  nutrient numbers (all nutrition comes client-side from USDA / custom foods). */

import { callGemini, firstJsonObject, type GeminiCall } from "./gemini.ts";

export type VoiceLogIntent = "log_food" | "question" | "recipe_request";
export type VoiceLogMealSlot = "breakfast" | "lunch" | "dinner" | "snacks";

export interface VoiceLogRequest {
  prompt: string;
  currentHour?: number;
}

export interface VoiceLogParsedItem {
  spoken: string;
  query: string;
  quantity: number;
  unit: string;
  estimatedGrams: number;
  confidence: number;
}

export interface VoiceLogResult {
  intent: VoiceLogIntent;
  mealSlot: VoiceLogMealSlot | null;
  items: VoiceLogParsedItem[];
  reply: string;
}

const MEAL_SLOTS = new Set<VoiceLogMealSlot>(["breakfast", "lunch", "dinner", "snacks"]);
const INTENTS = new Set<VoiceLogIntent>(["log_food", "question", "recipe_request"]);

export const VOICE_LOG_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    intent: {
      type: "string",
      enum: ["log_food", "question", "recipe_request"],
    },
    mealSlot: {
      type: "string",
      enum: ["breakfast", "lunch", "dinner", "snacks"],
      nullable: true,
    },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          spoken: { type: "string" },
          query: { type: "string" },
          quantity: { type: "number" },
          unit: { type: "string" },
          estimatedGrams: { type: "number" },
          confidence: { type: "number" },
        },
        required: ["spoken", "query", "quantity", "unit", "estimatedGrams", "confidence"],
      },
    },
    reply: { type: "string" },
  },
  required: ["intent", "mealSlot", "items", "reply"],
};

export const VOICE_LOG_SYSTEM_PROMPT = [
  "You classify whether a user's message to Mike is logging foods they ate/drank, asking a nutrition question, or asking for meal/recipe ideas.",
  "If the user is describing food or drink they consumed (or saying 'log ...', 'I had ...', 'I ate ...', 'for breakfast ...', or listing foods with quantities), set intent to 'log_food'. Spoken questions always use intent 'question', even when they mention foods or quantities.",
  "If they are asking a question about nutrition, nutrients, diary totals, weight, sleep, or how they feel, set intent to 'question' with an empty items array.",
  "If they are asking what to eat, cook, or make, set intent to 'recipe_request' with an empty items array.",
  "",
  "RULES FOR log_food:",
  "1. Keep EVERY consumed item in compound meals, including drinks, sides, toast plus butter, and coffee plus milk/cream. Example: 'two eggs, toast with butter, coffee with milk' -> eggs, toast, butter, coffee, milk (milk splash is about 30 g / 2 tbsp, not a cup).",
  "2. Set 'query' to a clean searchable food name (remove query-internal commas and avoid dropping any item).",
  "3. Set 'quantity' (positive number) and 'unit' (concise household unit like 'large egg', 'slice', 'tbsp', 'cup', 'oz', 'g', 'serving').",
  "4. Set 'estimatedGrams' to the realistic total edible weight in grams for that quantity (positive number, max 5000).",
  "5. Set 'mealSlot' only if the user explicitly mentions breakfast, lunch, dinner/supper, or snack(s); otherwise null.",
  "6. STRICT HONESTY RULE: NEVER write or estimate calories, macros, or vitamin/mineral numbers in 'reply' or anywhere else.",
  "7. Keep 'reply' short and warm (one sentence), e.g. 'Got it — check these portions for Breakfast and tap Log.'",
].join("\n");

export function normalizeVoiceLogRequest(record: Record<string, unknown>): VoiceLogRequest | { error: string } {
  const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, 800) : "";
  if (!prompt) {
    return { error: "Speak or type what you ate first." };
  }
  const rawHour = record.currentHour;
  const currentHour =
    typeof rawHour === "number" && Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23
      ? rawHour
      : undefined;
  return { prompt, currentHour };
}

function cleanPositive(value: unknown, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(max, Math.round(value * 100) / 100);
}

const FORBIDDEN_NUTRITION_CLAIM = /\b\d+(?:\.\d+)?\s*(?:kcals?|calories|cals?|g|grams?|mg|mcg|ug|iu)\b/i;

export function parseVoiceLogResult(text: string): VoiceLogResult {
  const parsed = firstJsonObject(text) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object") {
    return {
      intent: "question",
      mealSlot: null,
      items: [],
      reply: "",
    };
  }

  const intent: VoiceLogIntent =
    typeof parsed.intent === "string" && INTENTS.has(parsed.intent as VoiceLogIntent)
      ? (parsed.intent as VoiceLogIntent)
      : "question";

  const mealSlot: VoiceLogMealSlot | null =
    typeof parsed.mealSlot === "string" && MEAL_SLOTS.has(parsed.mealSlot as VoiceLogMealSlot)
      ? (parsed.mealSlot as VoiceLogMealSlot)
      : null;

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items: VoiceLogParsedItem[] = [];
  for (const candidate of rawItems) {
    if (!candidate || typeof candidate !== "object") continue;
    const rec = candidate as Record<string, unknown>;
    const query = typeof rec.query === "string" ? rec.query.trim().slice(0, 120) : "";
    const spoken = typeof rec.spoken === "string" && rec.spoken.trim() ? rec.spoken.trim().slice(0, 140) : query;
    if (!query || !spoken) continue;
    const quantity = cleanPositive(rec.quantity, 200) ?? 1;
    const estimatedGrams = cleanPositive(rec.estimatedGrams, 5000);
    if (estimatedGrams == null) continue;
    const unit = typeof rec.unit === "string" && rec.unit.trim() ? rec.unit.trim().slice(0, 40) : "serving";
    const rawConf = typeof rec.confidence === "number" && Number.isFinite(rec.confidence) ? rec.confidence : 0.7;
    items.push({
      spoken,
      query,
      quantity,
      unit,
      estimatedGrams,
      confidence: Math.min(1, Math.max(0, rawConf)),
    });
    if (items.length >= 15) break;
  }

  let reply = typeof parsed.reply === "string" ? parsed.reply.trim().slice(0, 280) : "";
  if (intent === "log_food" && (!reply || FORBIDDEN_NUTRITION_CLAIM.test(reply))) {
    const slotTitle = mealSlot ? mealSlot[0].toUpperCase() + mealSlot.slice(1) : "your diary";
    reply = `Got it — check these portions for ${slotTitle} and tap Log.`;
  }

  return { intent, mealSlot, items, reply };
}

export async function parseVoiceLogUtterance(call: GeminiCall, request: VoiceLogRequest): Promise<VoiceLogResult> {
  const timeHint = request.currentHour != null ? ` Local hour (0-23): ${request.currentHour}.` : "";
  const result = await callGemini(call, {
    system: VOICE_LOG_SYSTEM_PROMPT,
    parts: [{ text: `${request.prompt}${timeHint}` }],
    schema: VOICE_LOG_SCHEMA,
    temperature: 0.1,
    maxOutputTokens: 900,
  });
  return parseVoiceLogResult(result.text);
}
