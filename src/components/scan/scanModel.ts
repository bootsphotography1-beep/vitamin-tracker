import { getCatalogFood, preloadCatalogFor } from "../../data/catalogAccess";
import type { Food } from "../../data/foodTypes";
import { photoReview, type ReviewRow } from "../../lib/gatewayFoods";
import { photoLog } from "../../lib/llmGateway";
import { validGrams } from "../../lib/localMeal";
import { scaleFood } from "../../lib/nutrition";

export type ScanItem = ReviewRow & { title: string; check?: boolean };
export function itemFor(row: ReviewRow, title = row.food.name): ScanItem {
  return { ...row, title, check: row.portionUncertain === true || (row.confidence != null && row.confidence < 0.6) };
}

export function barcodeItem(food: Food): ScanItem {
  const grams = food.servings.find(s => validGrams(String(s.grams)))?.grams ?? 100;
  return itemFor({ food, grams: String(grams), selected: true });
}

// Sample estimates are deliberately unscored. Use the same catalog records as Today.
export async function sampleItems(): Promise<ScanItem[]> {
  const sample = [
    ["usda-175168", "Salmon", "160"],
    ["usda-168878", "White rice", "185"],
    ["usda-168462", "Spinach", "43"],
  ] as const;
  await preloadCatalogFor(sample.map(([id]) => id));
  return sample.map(([id, title, grams], i) => {
    const food = getCatalogFood(id);
    if (!food) throw new Error("Sample food unavailable");
    return { food, title, grams, selected: true, check: i === 1 };
  });
}

export async function readFrame(image: string, mealSlot: string, signal: AbortSignal): Promise<ScanItem[]> {
  const reply = await photoLog({ image, mealSlot, signal });
  if (!reply) return [];
  await preloadCatalogFor(reply.items.map(item => item.food?.id ?? ""));
  signal.throwIfAborted();
  const { rows } = await photoReview(reply);
  return rows.map(row => itemFor(row));
}

// The video fills the viewport with object-fit: cover. Only save the square inside the brackets.
export function takeFrame(video: HTMLVideoElement, frame: DOMRect): string {
  const rect = video.getBoundingClientRect();
  const scale = Math.max(rect.width / video.videoWidth, rect.height / video.videoHeight);
  const x = video.videoWidth / 2 + (frame.left - rect.left - rect.width / 2) / scale;
  const y = video.videoHeight / 2 + (frame.top - rect.top - rect.height / 2) / scale;
  const edge = frame.width / scale;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(1024, Math.round(edge));
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.width) throw new Error("Camera is not ready");
  ctx.drawImage(video, x, y, edge, edge, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.86);
}

export function amounts(row: ScanItem) {
  return validGrams(row.grams) ? scaleFood(row.food, Number(row.grams)) : null;
}

export const macros = [
  ["protein", "Protein", 4], ["carbohydrates", "Carbs", 4], ["totalFat", "Fat", 9],
] as const;

export function scanTotals(rows: ScanItem[]) {
  const values = rows.filter(r => r.selected).map(amounts);
  function sum(key: "energy" | typeof macros[number][0]) {
    return values.length && values.every(v => v?.[key] != null)
      ? values.reduce((n, v) => n + (v?.[key] ?? 0), 0) : null;
  }
  return { valid: values.length > 0 && values.every(Boolean), kcal: sum("energy"), grams: macros.map(([key]) => sum(key)) };
}

export function logLabel(day: string, remaining: number | null, kcal: number | null) {
  const label = "Add to " + day;
  if (remaining == null || kcal == null) return label;
  const left = Math.round(remaining - kcal);
  const n = Math.abs(left).toLocaleString("en-US");
  return label + (left >= 0 ? " · Leaves " + n + " kcal" : " · " + n + " kcal over");
}
