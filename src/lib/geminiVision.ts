/** Mike's Gemini photo scan (client side).
 *
 *  The photo is downsized on the device, sent to Mike's cloud function
 *  (`kind: "vision"`), and comes back as a list of foods with estimated grams.
 *  Gemini never supplies nutrition: each item is matched to a USDA food here
 *  and the person confirms every line before it is logged. */

import type { Food } from "../data/foodTypes";
import { scaleFood } from "./nutrition";
import { filterFoods } from "./search";
import { aiRoute, consentedAiRoute, fetchJson } from "./mikeRecipeAssistant";
import { t } from "../i18n";

export interface VisionItem {
  name: string;
  grams: number;
  preparation: string;
  confidence: number;
}

export interface PhotoMealLine {
  /** What Gemini saw, e.g. "salmon, cooked". */
  seen: string;
  /** The USDA food it matched, or null when nothing matched. */
  food: Food | null;
  grams: number;
  confidence: number;
  /** Lines start included unless Gemini was unsure or nothing matched. */
  include: boolean;
}

const MAX_EDGE = 1024;
const JPEG_QUALITY = 0.8;
const LOW_CONFIDENCE = 0.4;

export function cloudVisionAvailable(): boolean {
  return aiRoute() != null;
}

/** A data URL or blob → a JPEG no larger than 1024px on its long edge. */
export async function downscalePhoto(source: string | Blob): Promise<{ mimeType: "image/jpeg"; data: string }> {
  const url = typeof source === "string" ? source : URL.createObjectURL(source);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(t("Could not read that photo.")));
      img.src = url;
    });
    const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error(t("Could not read that photo."));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    return { mimeType: "image/jpeg", data: dataUrl.slice(dataUrl.indexOf(",") + 1) };
  } finally {
    if (typeof source !== "string") URL.revokeObjectURL(url);
  }
}

export async function analyzePhotoWithGemini(
  image: { mimeType: string; data: string },
  mealSlot: string,
  signal?: AbortSignal,
): Promise<VisionItem[]> {
  const route = await consentedAiRoute("mealPhoto");
  if (!route) throw new Error("not_configured");
  const payload = await fetchJson<{ items?: unknown }>(route.url, {
    method: "POST",
    body: { kind: "vision", image, mealSlot },
    ...(route.headers ? { headers: route.headers } : {}),
    redirect: "error",
    timeoutMs: 30_000,
    ...(signal ? { signal } : {}),
  });
  return Array.isArray(payload.items) ? (payload.items as VisionItem[]) : [];
}

/** Match each item to the best USDA food the search can find. */
export function matchPhotoItems(items: readonly VisionItem[], foods: Food[]): PhotoMealLine[] {
  return items.map((item) => {
    const matches = filterFoods(foods, item.name, "all");
    // Prefer a match whose calories are on record, so every line has a number.
    const food = matches.find((candidate) => candidate.per100g.energy != null) ?? matches[0] ?? null;
    return {
      seen: item.name,
      food,
      grams: item.grams,
      confidence: item.confidence,
      include: food != null && item.confidence >= LOW_CONFIDENCE,
    };
  });
}

export function lineCalories(line: Pick<PhotoMealLine, "food" | "grams">): number | null {
  if (!line.food) return null;
  return scaleFood(line.food, line.grams).energy ?? null;
}
