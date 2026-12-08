/** Meal photo scan: "snap your plate, check what Mike sees, then log".
 *
 *  Free by design. The default recogniser is Apple Vision running on the
 *  iPhone (`MikeFoodVision` plugin): the photo is read on the device, never
 *  saved and never uploaded, and no per-scan cost exists. Apple Vision names
 *  foods but cannot weigh them, so every portion is a guess that the person
 *  checks. Nothing is written to the diary here: the caller logs only what the
 *  person confirmed.
 *
 *  An optional cloud step (Gemini through Mike's `mike-chat` function reads a
 *  whole plate better) is OFF. Turning it on sends the photo to Mike's server
 *  and costs one Gemini call per scan, so it needs the owner's decision, a
 *  privacy-label update and new permission wording. */

import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { estimateFoodGrams, matchAppleVisionLabelsToFoods } from "./foodEstimator";
import { analyzePhotoWithGemini, cloudVisionAvailable } from "./geminiVision";
import { nativeFoodVisionPlugin, type NativeFoodVisionAnalyzedResult } from "./nativeFoodVision";
import { scaleFood, type MealSlot } from "./nutrition";
import type { CustomFood } from "./storage";
import { resolveVoiceFoodItems, type VoiceLogParseItem, type VoiceLogResolvedItem } from "./voiceFoodLog";

export type MealPhotoSource = "camera" | "library";

/** One food the recogniser thinks it saw, before it is looked up. */
export interface PlateGuess {
  /** What was seen, in the recogniser's words, e.g. "banana". */
  seen: string;
  /** Food-database search words (the resolver does the matching). */
  query: string;
  /** A guess. Always shown to the person to edit. */
  grams: number;
  confidence: number;
  /** Starts ticked in the review. Never means "logged". */
  include: boolean;
}

export type RecogniseOutcome =
  | {
      status: "guesses";
      guesses: PlateGuess[];
      /** Kept in memory for the review thumbnail only. */
      previewDataUrl?: string;
      origin: "camera" | "library" | "gemini";
    }
  | { status: "nothing"; previewDataUrl?: string }
  | { status: "cancelled" }
  | { status: "permission_denied"; message?: string }
  | { status: "camera_unavailable"; message?: string }
  /** Web, desktop, or a device whose on-device vision model is missing. */
  | { status: "unsupported"; reason: "no_plugin" | "model_unavailable" }
  | { status: "error"; message?: string };

export interface MealPhotoRecogniser {
  recognise(source: MealPhotoSource, mealSlot: MealSlot): Promise<RecogniseOutcome>;
}

/* ------------------------------ product switches ------------------------------ */

let scanEnabled = true;
/** OFF: the free build never uploads a meal photo. See the file header. */
let cloudEstimateEnabled = false;

/** True only where the scan can really run: the iOS app with its Apple Vision
 *  plugin. False on the web and on desktop. */
export function mealPhotoScanReady(): boolean {
  return scanEnabled && nativeFoodVisionPlugin() != null;
}

/** Whether the optional (paid, uploading) cloud estimate is switched on. */
export function mealPhotoCloudEstimateEnabled(): boolean {
  return cloudEstimateEnabled;
}

/** Tests and previews only. */
export function setMealPhotoScanEnabled(enabled: boolean): void {
  scanEnabled = enabled;
}

/** Tests and previews only. */
export function setMealPhotoCloudEstimateEnabled(enabled: boolean): void {
  cloudEstimateEnabled = enabled;
}

/* --------------------------------- recognising --------------------------------- */

const LOW_CONFIDENCE = 0.4;
const MAX_GUESSES = 4;
const MIN_GRAMS = 5;
const MAX_GRAMS = 1500;

function cleanLabel(identifier: string): string {
  return identifier.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

/** Apple Vision labels → guesses. Only the best match starts ticked: the other
 *  labels may be the same food under another name, so the person opts in. */
export function guessesFromVision(analyzed: NativeFoodVisionAnalyzedResult, foods: readonly Food[]): PlateGuess[] {
  const matches = matchAppleVisionLabelsToFoods(analyzed.labels, foods, MAX_GUESSES, analyzed.visualCues);
  const seenLabels = new Set<string>();
  const guesses: PlateGuess[] = [];
  for (const match of matches) {
    const label = cleanLabel(match.label);
    if (!label || seenLabels.has(label)) continue;
    seenLabels.add(label);
    const grams = estimateFoodGrams({
      food: match.food,
      anchorId: analyzed.suggestedAnchorId,
      prepId: "fresh",
      fineTunePercent: analyzed.suggestedFineTunePercent,
      visionContext: {
        model: analyzed.model,
        subjectAreaRatio: analyzed.subjectAreaRatio,
        segmentationMethod: analyzed.segmentationMethod,
      },
    }).grams;
    guesses.push({
      seen: label,
      query: label,
      grams,
      confidence: match.confidence,
      include: guesses.length === 0 && match.confidence >= LOW_CONFIDENCE,
    });
  }
  return guesses;
}

function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** The optional cloud read of a whole plate. Returns null on any failure so the
 *  on-device guesses are used instead. Off unless the owner enables it. */
async function cloudGuesses(previewDataUrl: string, mealSlot: MealSlot): Promise<PlateGuess[] | null> {
  if (!cloudEstimateEnabled || isOffline() || !cloudVisionAvailable()) return null;
  try {
    const comma = previewDataUrl.indexOf(",");
    const data = comma >= 0 ? previewDataUrl.slice(comma + 1) : previewDataUrl;
    const mimeType = previewDataUrl.startsWith("data:image/png") ? "image/png" : "image/jpeg";
    const items = await analyzePhotoWithGemini({ mimeType, data }, mealSlot);
    const guesses = items.slice(0, 8).map<PlateGuess>((item) => ({
      seen: item.name,
      query: item.name,
      grams: Math.min(MAX_GRAMS, Math.max(MIN_GRAMS, Math.round(item.grams))),
      confidence: item.confidence,
      include: item.confidence >= LOW_CONFIDENCE,
    }));
    return guesses.length > 0 ? guesses : null;
  } catch {
    return null;
  }
}

/** The free recogniser: Apple Vision on the iPhone. `foods` is the catalog the
 *  labels are matched against (default: everything loaded). */
export function onDeviceRecogniser(options: { foods?: readonly Food[] } = {}): MealPhotoRecogniser {
  return {
    async recognise(source, mealSlot) {
      const plugin = nativeFoodVisionPlugin();
      if (!plugin) return { status: "unsupported", reason: "no_plugin" };
      try {
        const permissions = await plugin.checkPermissions();
        if (!permissions.visionOnDeviceAvailable) return { status: "unsupported", reason: "model_unavailable" };
        const outcome = await plugin.captureAndEstimate({ source });
        switch (outcome.status) {
          case "cancelled":
            return { status: "cancelled" };
          case "permission_denied":
            return { status: "permission_denied", ...(outcome.message ? { message: outcome.message } : {}) };
          case "camera_unavailable":
            return { status: "camera_unavailable", ...(outcome.message ? { message: outcome.message } : {}) };
          case "error":
            return { status: "error", ...(outcome.message ? { message: outcome.message } : {}) };
          case "analyzed": {
            const preview = outcome.previewDataUrl;
            const cloud = preview ? await cloudGuesses(preview, mealSlot) : null;
            if (cloud) {
              return { status: "guesses", guesses: cloud, origin: "gemini", ...(preview ? { previewDataUrl: preview } : {}) };
            }
            const foods = options.foods ?? loadedCatalogFoods() ?? (await loadCatalog().catch(() => FOODS));
            const guesses = guessesFromVision(outcome, foods);
            if (guesses.length === 0) return { status: "nothing", ...(preview ? { previewDataUrl: preview } : {}) };
            return {
              status: "guesses",
              guesses,
              origin: outcome.source,
              ...(preview ? { previewDataUrl: preview } : {}),
            };
          }
          default:
            return { status: "error" };
        }
      } catch {
        return { status: "error" };
      }
    },
  };
}

/* ---------------------------------- resolving ---------------------------------- */

export interface ResolvedPlate {
  item: VoiceLogResolvedItem;
  confidence: number;
  include: boolean;
}

/** Look every guess up through the app's food resolver. A guess with no match
 *  stays visible as unmatched (never invented, never loggable). Offline, only
 *  the foods already on the phone are searched. */
export async function resolvePlateGuesses(
  guesses: readonly PlateGuess[],
  options: { customFoods?: CustomFood[]; catalogFoods?: readonly Food[]; offlineOnly?: boolean; signal?: AbortSignal } = {},
): Promise<ResolvedPlate[]> {
  const parsed: VoiceLogParseItem[] = guesses.map((guess) => ({
    spoken: guess.seen,
    query: guess.query,
    quantity: guess.grams,
    unit: "g",
    estimatedGrams: guess.grams,
    confidence: guess.confidence,
  }));
  const resolved = await resolveVoiceFoodItems(parsed, {
    ...(options.customFoods ? { customFoods: options.customFoods } : {}),
    ...(options.catalogFoods ? { catalogFoods: options.catalogFoods } : {}),
    offlineOnly: options.offlineOnly ?? isOffline(),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  return resolved.map((item, index) => {
    const guess = guesses[index]!;
    const include = guess.include && item.food != null;
    return { item: { ...item, checked: include }, confidence: guess.confidence, include };
  });
}

/** The person's edited grams applied to a resolved item. Used when they confirm. */
export function confirmedItem(item: VoiceLogResolvedItem, grams: number): VoiceLogResolvedItem {
  const safe = Math.min(MAX_GRAMS * 2, Math.max(1, Math.round(grams)));
  const scaled = item.food ? scaleFood(item.food, safe) : null;
  return {
    ...item,
    quantity: safe,
    unit: "g",
    unitGrams: 1,
    grams: safe,
    checked: true,
    calories: scaled?.energy ?? null,
    protein: scaled?.protein ?? null,
    carbohydrates: scaled?.carbohydrates ?? null,
    totalFat: scaled?.totalFat ?? null,
  };
}
