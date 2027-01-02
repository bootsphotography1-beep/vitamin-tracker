import { t } from "../i18n";
import { loadCatalog, loadedCatalogFoods, preloadCatalogFor } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { estimateFoodGrams, matchAppleVisionLabelsToFoods } from "./foodEstimator";
import { nativeFoodVisionPlugin, type NativeFoodVisionAnalyzedResult } from "./nativeFoodVision";
import { parseAndResolveVoiceLog } from "./voiceFoodLog";
import type { CustomFood, DiaryEntry } from "./storage";
import { whenTimestamp, type LogWhen } from "./logWhen";
import { defaultLogMeal, isLogTarget, getMealConfig, type MealId } from "./diaryMeals";
import { getFoodResolver } from "./foods";
import { isDeletedFood } from "./deletedFoods";
import { GatewayError, gatewayAvailable, photoGatewayAvailable, photoLog, resizeForUpload, typeLog } from "./llmGateway";
import { cropToFrame, DEFAULT_VIEW, FRAME_SOURCE_EDGE, type FrameView } from "./plateFrame";
import { foodFromGateway, localFoodFor, photoReview, type HiddenPrompt, type ReviewRow } from "./gatewayFoods";
import { parsePhraseOnDevice } from "./nativeTier0";

/** True when the error signals a cancelled operation, whether it came from
 *  fetch (a DOMException) or from our own freshness guards (a plain Error). */
export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

/** Throw an AbortError when the caller has cancelled the operation. */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error("Aborted");
    err.name = "AbortError";
    throw err;
  }
}

/** A review row. Photo and cloud rows also carry their estimate and hints. */
export type Portion = ReviewRow;

export interface MealReview {
  items: Portion[];
  meal: MealId;
  photo?: boolean;
  preview?: string;
  /** Hidden ingredients to ask about (oils, butter, sauces, dressings). */
  hidden?: HiddenPrompt[];
  /** Shown above the rows, e.g. when Mike fell back to on-device matches. */
  notice?: string;
  /** The typed line this review came from, for the recent-foods cache. */
  typed?: string;
}

/* ------------------------------ Type to log ------------------------------ */

export const TYPE_LOG_RECENT_KEY = "mike:type-log-recent:v1";
const MAX_RECENT = 60;

type Recent = Record<string, { items: Array<{ foodId: string; grams: number }>; at: number }>;

export function typedKey(text: string): string {
  return text.toLowerCase().replace(/[.,;!?]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
}

function readRecent(): Recent {
  try {
    const parsed = JSON.parse(localStorage.getItem(TYPE_LOG_RECENT_KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Recent : {};
  } catch {
    return {};
  }
}

/** Remember a typed line the person logged, so typing it again is instant and offline. */
export function rememberTypedMeal(text: string, items: readonly Portion[], now = Date.now()): void {
  const key = typedKey(text);
  const chosen = items.filter(i => i.selected && validGrams(i.grams)).map(i => ({ foodId: i.food.id, grams: Number(i.grams) }));
  if (!key || !chosen.length) return;
  const recent = readRecent();
  recent[key] = { items: chosen, at: now };
  const kept = Object.entries(recent).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_RECENT);
  try {
    localStorage.setItem(TYPE_LOG_RECENT_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // The recent cache is optional.
  }
}

function recentMeal(text: string, customFoods: CustomFood[]): MealReview | null {
  const hit = readRecent()[typedKey(text)];
  if (!hit?.items?.length) return null;
  const resolve = getFoodResolver(customFoods);
  const items: Portion[] = [];
  for (const entry of hit.items) {
    const food = typeof entry?.foodId === "string" ? resolve(entry.foodId) : undefined;
    if (!food || isDeletedFood(food.id, customFoods) || !(entry.grams > 0 && entry.grams <= 5000)) return null;
    items.push({ food, grams: String(entry.grams), selected: true });
  }
  return { items, meal: defaultLogMeal(), typed: text };
}

async function offlineMeal(text: string, customFoods: CustomFood[]): Promise<MealReview> {
  // The starter catalog has boiled eggs only. Resolve the actual preparation
  // before the parser tries its generic "egg" fallback on a cold start.
  if (/\bscrambled\b/i.test(text)) await loadCatalog().catch(() => {});
  const plan = await parseAndResolveVoiceLog(text.replace(/[;\n]+/g, ", "), {
    customFoods: customFoods.filter(food => !food.archived),
    offlineOnly: true,
  });
  if (!plan.items.length) throw new Error(plan.intent === "unclear" ? plan.reply : t("Name a food and its amount, like 2 eggs."));
  if (plan.items.length >= 16) throw new Error(t("Review up to 15 foods at a time."));
  const items = plan.items.map(item => {
    if (!item.food || !item.checked) throw new Error(t("No match for “{spoken}”. Try a simpler food name.", { spoken: item.spoken }));
    return { food: item.food, grams: String(item.grams), selected: true };
  });
  return { items, meal: plan.mealSlot, typed: text };
}

/** Apple's on-device model splits the line; the catalog supplies the food. */
async function deviceMeal(text: string): Promise<MealReview | null> {
  const parsed = await parsePhraseOnDevice(text);
  if (!parsed) return null;
  const items: Portion[] = [];
  for (const item of parsed) {
    const food = await localFoodFor(item.name);
    if (!food) return null;
    items.push({ food, grams: String(Math.round(item.grams)), selected: true, estimated: Math.round(item.grams), historyKey: food.id });
  }
  return { items, meal: defaultLogMeal(), typed: text };
}

/** Mike's gateway splits the line; USDA or Open Food Facts supply the macros. */
async function cloudMeal(text: string, signal?: AbortSignal): Promise<MealReview | null> {
  if (!gatewayAvailable()) return null;
  const reply = await typeLog(text, signal);
  if (!reply?.foods.length) return null;
  throwIfAborted(signal);
  await preloadCatalogFor(reply.foods.map(entry => entry.food?.id ?? "")).catch(() => {});
  const items: Portion[] = [];
  for (const entry of reply.foods.slice(0, 15)) {
    const food: Food | null = entry.food ? foodFromGateway(entry.food, entry.name) : await localFoodFor(entry.usda_query || entry.name);
    if (!food) continue;
    const grams = Math.round(entry.estimated_grams);
    items.push({ food, grams: String(grams), selected: true, estimated: grams, historyKey: food.id });
  }
  return items.length ? { items, meal: defaultLogMeal(), typed: text } : null;
}

/**
 * Type to log, cheapest first:
 *   1. the person's recent lines (instant, offline),
 *   2. Mike's offline parser and catalog,
 *   3. Apple Foundation Models on the iPhone,
 *   4. Mike's gateway, with macros from USDA (only after cloud AI consent).
 */
export async function readMeal(text: string, customFoods: CustomFood[], localOnly = false, signal?: AbortSignal): Promise<MealReview> {
  const recent = recentMeal(text, customFoods);
  if (recent) return recent;
  let offlineError: unknown;
  try {
    return await offlineMeal(text, customFoods);
  } catch (err) {
    if (localOnly) throw err;
    offlineError = err;
  }
  throwIfAborted(signal);
  const device = await deviceMeal(text).catch(() => null);
  if (device) return device;
  throwIfAborted(signal);
  const cloud = await cloudMeal(text, signal);
  if (cloud) return cloud;
  throw offlineError;
}

/* --------------------------------- Photos -------------------------------- */

async function deviceReview(result: NativeFoodVisionAnalyzedResult): Promise<MealReview> {
  const catalog = loadedCatalogFoods() ?? await loadCatalog().catch(() => FOODS);
  const matches = matchAppleVisionLabelsToFoods(result.labels, catalog, 4, result.visualCues);
  const seen = new Set<string>();
  const items: Portion[] = [];
  for (const match of matches) {
    if (seen.has(match.label)) continue;
    seen.add(match.label);
    const grams = estimateFoodGrams(match.food, result.suggestedAnchorId, result.suggestedFineTunePercent);
    items.push({ food: match.food, grams: String(grams), selected: !items.length && match.confidence >= 0.4 });
  }
  if (!items.length) throw new Error(t("No food recognized. Try a closer photo in good light or type your meal."));
  const preview = result.previewDataUrl?.startsWith("data:image/jpeg;base64,") ? result.previewDataUrl : undefined;
  return { items, meal: defaultLogMeal(), photo: true, preview };
}

async function capture(source: "camera" | "library", upload: boolean): Promise<NativeFoodVisionAnalyzedResult | null> {
  const plugin = nativeFoodVisionPlugin();
  if (!plugin) throw new Error(t("Photo logging needs the Mike iPhone app. You can still type your meal."));
  // A larger copy leaves room to cut the plate frame and still send about 768 px.
  const result = await plugin.captureAndEstimate(upload ? { source, uploadMaxDimension: FRAME_SOURCE_EDGE } : { source }).catch(() => null);
  if (!result || result.status === "error") throw new Error(t("Couldn’t read that photo. Try another image or type your meal."));
  if (result.status === "cancelled") return null;
  if (result.status === "permission_denied") throw new Error(t("Allow camera access in Settings or choose a photo from your library."));
  if (result.status === "camera_unavailable") throw new Error(t("Camera unavailable. Choose a photo from your library."));
  return result;
}

/** On-device photo review (Apple Vision labels and the bundled catalog). */
export async function scanMeal(source: "camera" | "library", signal?: AbortSignal): Promise<MealReview | null> {
  const result = await capture(source, false);
  throwIfAborted(signal);
  return result ? deviceReview(result) : null;
}

export interface PhotoCapture {
  preview?: string;
  /** Upload copy (up to 1024 px), present only when the gateway is on. */
  upload?: string;
  /** True when the iPhone camera already cropped the shot to its plate frame. */
  framed?: boolean;
  result: NativeFoodVisionAnalyzedResult;
}

/** Take or choose a photo for the caption step. Null when cancelled. */
export async function capturePhoto(source: "camera" | "library", signal?: AbortSignal): Promise<PhotoCapture | null> {
  const result = await capture(source, photoGatewayAvailable());
  throwIfAborted(signal);
  if (!result) return null;
  const preview = result.previewDataUrl?.startsWith("data:image/jpeg;base64,") ? result.previewDataUrl : undefined;
  return { result, preview, ...(result.uploadDataUrl ? { upload: result.uploadDataUrl } : {}), ...(result.framed === true ? { framed: true } : {}) };
}

class FrameError extends Error {}

/** The square that goes to the gateway: the camera's own crop, or the person's framing of a
 *  library photo. Throws rather than send the whole photo when the frame can't be cut. */
export async function framedUpload(photo: PhotoCapture, view: FrameView = DEFAULT_VIEW): Promise<string> {
  const source = photo.upload ?? photo.preview;
  if (!source) throw new FrameError("No photo to check");
  // Already square: resizing only trims bytes, so the camera's copy can go as it is.
  if (photo.framed) return resizeForUpload(source).catch(() => source);
  try {
    return (await cropToFrame(source, view)).dataUrl;
  } catch (err) {
    throw new FrameError(err instanceof Error ? err.message : "Couldn’t frame the photo");
  }
}

/** Check a captured photo with Mike's gateway, falling back to on-device matches. */
export async function checkPhoto(photo: PhotoCapture, caption: string, view: FrameView = DEFAULT_VIEW, signal?: AbortSignal): Promise<MealReview> {
  const meal = defaultLogMeal();
  const source = photo.upload ?? photo.preview;
  if (source && photoGatewayAvailable()) {
    try {
      // Only what's inside the plate frame leaves the iPhone.
      const image = await framedUpload(photo, view);
      throwIfAborted(signal);
      const reply = await photoLog({ image, caption, mealSlot: meal, signal });
      if (reply) {
        // Exact catalog matches carry the fiber and micronutrients absent from gateway macros.
        await preloadCatalogFor([...reply.items, ...reply.captionItems, ...reply.hidden]
          .map(entry => entry.food?.id ?? "")).catch(() => {});
        throwIfAborted(signal);
        const { rows, prompts } = await photoReview(reply);
        if (rows.length) return { items: rows, meal, photo: true, preview: image, hidden: prompts };
      }
    } catch (err) {
      if (isAbortError(err)) throw err;
      throwIfAborted(signal);
      const fallback = await deviceReview(photo.result).catch(() => null);
      throwIfAborted(signal);
      if (!fallback) throw err;
      const limit = err instanceof GatewayError && err.status === 429;
      const notice = err instanceof FrameError ? t("Couldn’t prepare that photo for the check. Here are quick matches instead.")
        : limit ? t("{message} Here are quick matches instead.", { message: err.message }) : t("Couldn’t reach the photo check. Here are quick matches instead.");
      return { ...fallback, notice };
    }
  }
  throwIfAborted(signal);
  return deviceReview(photo.result);
}

export function validGrams(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value) && Number(value) > 0 && Number(value) <= 5000;
}

export function mealEntries(items: Portion[], when: LogWhen): DiaryEntry[] {
  const selected = items.filter(i => i.selected);
  if (!isLogTarget(getMealConfig(), when.meal) || !selected.length || selected.some(i => !validGrams(i.grams))) return [];
  const time = whenTimestamp(when.date, when.time);
  return selected.map(({ food, grams }, index) => ({
    id: crypto.randomUUID(), date: when.date, meal: when.meal, addedAt: time + index,
    foodId: food.id, name: food.name, qualifier: food.qualifier, grams: Number(grams), amount: Number(grams), unit: "g",
  }));
}
