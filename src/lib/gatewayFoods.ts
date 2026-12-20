/**
 * Turns gateway results (USDA / Open Food Facts grounded macros) into Mike
 * foods and review rows, and keeps the person's own portion history on the
 * iPhone. Macros always come from USDA or Open Food Facts, never from a model.
 */
import type { Food, FoodDataset } from "../data/foodTypes";
import { getCatalogFood, loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import { rememberBarcodeFood, getRememberedFood } from "./barcodeLookup";
import { filterFoods } from "./search";
import type { GatewayFood, PhotoAddition, PhotoItem, PhotoLogReply } from "./llmGateway";

const DATASETS: Record<string, FoodDataset> = {
  Foundation: "foundation",
  "SR Legacy": "sr-legacy",
  "Survey (FNDDS)": "fndds",
  Branded: "branded",
};

function sentenceCase(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 60);
  return clean ? clean[0].toUpperCase() + clean.slice(1).toLowerCase() : clean;
}

/** A Mike food for a grounded gateway food. The bundled catalog wins when it
 *  already holds the same USDA record (it carries micronutrients too). */
export function foodFromGateway(grounded: GatewayFood, displayName: string): Food {
  const known = getCatalogFood(grounded.id) ?? getRememberedFood(grounded.id);
  if (known) return known;
  const usda = grounded.source === "usda";
  return {
    id: grounded.id,
    name: sentenceCase(displayName) || sentenceCase(grounded.description),
    source: usda ? "usda" : "label",
    ...(grounded.fdcId ? { fdcId: grounded.fdcId } : {}),
    dataset: usda ? DATASETS[grounded.dataType ?? ""] ?? "sr-legacy" : "openfoodfacts",
    description: grounded.description.slice(0, 200),
    ...(grounded.brand ? { brand: grounded.brand.slice(0, 60) } : {}),
    ...(grounded.barcode ? { gtinUpc: grounded.barcode } : {}),
    per100g: {
      energy: grounded.per100g.kcal,
      protein: grounded.per100g.protein_g,
      carbohydrates: grounded.per100g.carbs_g,
      totalFat: grounded.per100g.fat_g,
    },
    servings: [],
    sharedSource: usda ? "usda" : "openfoodfacts",
  };
}

/** Keep foods that the bundled catalog doesn't own, so the diary still
 *  resolves them after a relaunch. Returns false when storage failed. */
export function persistFoods(foods: readonly Food[]): boolean {
  let ok = true;
  for (const food of foods) {
    if (getCatalogFood(food.id) || food.custom) continue;
    if (!rememberBarcodeFood(food)) ok = false;
  }
  return ok;
}

/** Best local catalog match for a name, for items USDA couldn't ground. */
export async function localFoodFor(name: string): Promise<Food | null> {
  const catalog = loadedCatalogFoods() ?? await loadCatalog().catch(() => FOODS);
  return filterFoods(catalog, name, "all")[0] ?? null;
}

/* ---------------------------- Portion history ---------------------------- */

export const PORTION_HISTORY_KEY = "mike:portion-history:v1";
const MAX_HISTORY = 300;

type History = Record<string, { grams: number; at: number }>;

function readHistory(): History {
  try {
    const parsed = JSON.parse(localStorage.getItem(PORTION_HISTORY_KEY) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: History = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as { grams?: unknown; at?: unknown };
      if (typeof v?.grams === "number" && v.grams > 0 && v.grams <= 5000 && typeof v.at === "number") out[key] = { grams: v.grams, at: v.at };
    }
    return out;
  } catch {
    return {};
  }
}

/** The grams the person usually corrects this food to, if any. */
export function usualGrams(key: string): number | null {
  return readHistory()[key]?.grams ?? null;
}

/** Save portions the person changed. A change of at least 5 g and 10 % counts
 *  as a correction; matching the estimate keeps an earlier correction. */
export function rememberPortions(rows: ReadonlyArray<{ key: string; estimated: number; grams: number }>, now = Date.now()): void {
  const history = readHistory();
  let changed = false;
  for (const row of rows) {
    if (!(row.grams > 0 && row.grams <= 5000)) continue;
    const delta = Math.abs(row.grams - row.estimated);
    if (delta < 5 || delta < row.estimated * 0.1) continue;
    history[row.key] = { grams: Math.round(row.grams), at: now };
    changed = true;
  }
  if (!changed) return;
  const kept = Object.entries(history).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(PORTION_HISTORY_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // History is a nicety; logging still works without it.
  }
}

/* ----------------------------- Review rows ------------------------------- */

export interface ReviewRow {
  food: Food;
  grams: string;
  selected: boolean;
  /** What the photo estimate said, for portion corrections. */
  estimated?: number;
  /** Portion-history key (a food id or "hidden:<key>"). */
  historyKey?: string;
  /** Where the row came from. */
  origin?: "photo" | "note" | "hidden";
  /** Low-confidence or usual-portion hint shown under the name. */
  hint?: string;
}

export interface HiddenPrompt {
  key: string;
  label: string;
  portion: string;
  reason: string;
  row: ReviewRow;
}

function rowFor(food: Food, estimated: number, origin: ReviewRow["origin"], historyKey: string, selected: boolean): ReviewRow {
  const usual = usualGrams(historyKey);
  const grams = usual ?? Math.round(estimated);
  return {
    food, grams: String(grams), selected, estimated: Math.round(estimated), historyKey, origin,
    ...(usual != null ? { hint: "Your usual portion" } : {}),
  };
}

async function photoRow(item: PhotoItem): Promise<ReviewRow | null> {
  const food = item.food ? foodFromGateway(item.food, item.name) : await localFoodFor(item.usda_query || item.name);
  if (!food) return null;
  const row = rowFor(food, item.estimated_grams, item.fromCaption ? "note" : "photo", food.id, true);
  if (!row.hint && item.confidence < 0.6) row.hint = "Not sure about this one. Check it.";
  return row;
}

function additionRow(addition: PhotoAddition, origin: "note" | "hidden"): ReviewRow | null {
  if (!addition.food) return null;
  const food = foodFromGateway(addition.food, addition.label);
  return rowFor(food, addition.grams, origin, "hidden:" + addition.key, origin === "note");
}

/** Review rows plus hidden-ingredient prompts for a gateway photo reply. */
export async function photoReview(reply: PhotoLogReply): Promise<{ rows: ReviewRow[]; prompts: HiddenPrompt[] }> {
  const rows: ReviewRow[] = [];
  for (const item of reply.items) {
    const row = await photoRow(item);
    if (row) rows.push(row);
  }
  for (const addition of reply.captionItems) {
    const row = additionRow(addition, "note");
    if (row) rows.push(row);
  }
  const prompts: HiddenPrompt[] = [];
  for (const suggestion of reply.hidden) {
    const row = additionRow(suggestion, "hidden");
    if (row) prompts.push({ key: suggestion.key, label: suggestion.label, portion: suggestion.portion, reason: suggestion.reason ?? "Anything added?", row });
  }
  return { rows, prompts };
}
