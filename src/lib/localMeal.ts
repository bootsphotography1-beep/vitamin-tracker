import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { estimateFoodGrams, matchAppleVisionLabelsToFoods } from "./foodEstimator";
import { nativeFoodVisionPlugin } from "./nativeFoodVision";
import { parseAndResolveVoiceLog } from "./voiceFoodLog";
import type { CustomFood, DiaryEntry } from "./storage";
import { whenTimestamp, type LogWhen } from "./logWhen";
import { defaultLogMeal, isLogTarget, getMealConfig, type MealId } from "./diaryMeals";

export interface Portion {
  food: Food;
  grams: string;
  selected: boolean;
}

export interface MealReview {
  items: Portion[];
  meal: MealId;
  photo?: boolean;
  preview?: string;
}

export async function readMeal(text: string, customFoods: CustomFood[]): Promise<MealReview> {
  const plan = await parseAndResolveVoiceLog(text.replace(/[;\n]+/g, ", "), {
    customFoods: customFoods.filter(food => !food.archived),
    offlineOnly: true,
  });
  if (!plan.items.length) throw new Error(plan.intent === "unclear" ? plan.reply : "Name a food and its amount, like 2 eggs.");
  if (plan.items.length >= 16) throw new Error("Review up to 15 foods at a time.");
  const items = plan.items.map(item => {
    if (!item.food || !item.checked) throw new Error("No match for “" + item.spoken + "”. Try a simpler food name.");
    return { food: item.food, grams: String(item.grams), selected: true };
  });
  return { items, meal: plan.mealSlot };
}

export async function scanMeal(source: "camera" | "library"): Promise<MealReview | null> {
  const plugin = nativeFoodVisionPlugin();
  if (!plugin) throw new Error("Photo logging needs the Mike iPhone app. You can still type your meal.");
  const result = await plugin.captureAndEstimate({ source }).catch(() => null);
  if (!result || result.status === "error") throw new Error("Couldn’t read that photo. Try another image or type your meal.");
  if (result.status === "cancelled") return null;
  if (result.status === "permission_denied") throw new Error("Allow camera access in Settings or choose a photo from your library.");
  if (result.status === "camera_unavailable") throw new Error("Camera unavailable. Choose a photo from your library.");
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
  if (!items.length) throw new Error("No food recognized. Try a closer photo in good light or type your meal.");
  const preview = result.previewDataUrl?.startsWith("data:image/jpeg;base64,") ? result.previewDataUrl : undefined;
  return { items, meal: defaultLogMeal(), photo: true, preview };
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
