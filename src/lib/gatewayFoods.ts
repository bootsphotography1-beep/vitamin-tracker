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
import { t } from "../i18n";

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
  /** A photo match score, only when supplied by the recognizer. */
  confidence?: number;
  portionUncertain?: boolean;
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
  /** Grams in one step of the amount stepper: one piece, or the whole
   *  photo estimate when the food isn't counted in pieces. */
  unitGrams?: number;
  /** The photo counted pieces, so the stepper steps whole pieces. */
  countable?: boolean;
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
    ...(usual != null ? { hint: t("Your usual portion") } : {}),
  };
}

// SR Legacy's closest result for "salad caesar" is often pure dressing.
// These USDA Survey records are per 100 g of salad. Keep the fallback narrow
// so a chicken salad or an explicit request for dressing cannot become leaves.
function saladFallback(query: string): Food | null {
  const name = query.toLowerCase().trim().replace(/[,\s]+/g, " ");
  const caesar = /^(?:caesar salad|salad caesar)$/.test(name);
  if (!caesar && !/^(?:(?:mixed )?greens? salad|salad (?:mixed )?greens|mixed greens)(?: raw)?$/.test(name)) return null;
  const fdcId = caesar ? 2709591 : 2709792;
  const description = caesar ? "Caesar salad, with romaine, no dressing" : "Mixed salad greens, raw";
  return foodFromGateway({
    source: "usda", id: `usda-${fdcId}`, fdcId, description, dataType: "Survey (FNDDS)",
    per100g: caesar ? { kcal: 77, protein_g: 4, carbs_g: 7.49, fat_g: 3.41 }
      : { kcal: 21, protein_g: 1.31, carbs_g: 3.43, fat_g: 0.21 },
  }, description);
}

async function photoRow(item: PhotoItem): Promise<ReviewRow | null> {
  const query = item.usda_query || item.name;
  const food = item.food ? foodFromGateway(item.food, item.name) : saladFallback(query) ?? await localFoodFor(query);
  if (!food) return null;
  const row = photoItemRow(item, food);
  if (item.portion_uncertain && !item.fromCaption && row.grams === String(row.estimated)) row.portionUncertain = true;
  if (Number.isFinite(item.confidence) && item.confidence >= 0 && item.confidence <= 1) row.confidence = item.confidence;
  // Food beside the main plate starts unticked: one tap adds it if the person ate it too.
  if (item.main === false) return { ...row, selected: false, hint: t("Beside your plate. Tick it if you ate it.") };
  return row;
}

function photoItemRow(item: PhotoItem, food: Food): ReviewRow {
  const count = Math.round(item.count ?? 0);
  if (count >= 1 && item.estimated_grams > 0) {
    // Counted pieces start from the photo's count; a remembered gram weight
    // would be for a different number of pieces.
    const unitGrams = item.estimated_grams / count;
    const row: ReviewRow = { food, grams: String(Math.round(item.estimated_grams)), selected: true, estimated: Math.round(item.estimated_grams),
      origin: item.fromCaption ? "note" : "photo", unitGrams, countable: true };
    if (item.confidence < 0.6) row.hint = t("Not sure about this one. Check it.");
    return row;
  }
  const row = rowFor(food, item.estimated_grams, item.fromCaption ? "note" : "photo", food.id, true);
  if (item.estimated_grams > 0) row.unitGrams = item.estimated_grams;
  if (!row.hint && item.confidence < 0.6) row.hint = t("Not sure about this one. Check it.");
  return row;
}

function additionRow(addition: PhotoAddition, origin: "note" | "hidden"): ReviewRow | null {
  if (!addition.food) return null;
  const food = foodFromGateway(addition.food, addition.label);
  return rowFor(food, addition.grams, origin, "hidden:" + addition.key, origin === "note");
}

/* ------------------------------ Amount stepper ---------------------------- */

const MAX_PIECES = 60;
const PORTION_STEP = 0.25;
const MAX_PORTIONS = 4;

/** What the stepper shows for a row: whole pieces, or quarters of the photo's
 *  portion. Null when the row has no stepper. */
export function rowAmount(row: ReviewRow): number | null {
  if (!row.unitGrams || !(row.unitGrams > 0)) return null;
  const grams = Number(row.grams);
  const base = grams > 0 ? grams : row.estimated ?? row.unitGrams;
  const raw = base / row.unitGrams;
  return row.countable ? Math.min(MAX_PIECES, Math.max(1, Math.round(raw)))
    : Math.min(MAX_PORTIONS, Math.max(PORTION_STEP, Math.round(raw / PORTION_STEP) * PORTION_STEP));
}

/** Grams after one step of the stepper, or null when it can't go further. */
export function stepGrams(row: ReviewRow, direction: 1 | -1): string | null {
  const amount = rowAmount(row);
  if (amount == null) return null;
  const step = row.countable ? 1 : PORTION_STEP;
  const next = amount + direction * step;
  if (next < step - 1e-9 || next > (row.countable ? MAX_PIECES : MAX_PORTIONS) + 1e-9) return null;
  return String(Math.max(1, Math.round(next * row.unitGrams!)));
}

const FRACTIONS: Record<number, string> = { 0: "", 0.25: "¼", 0.5: "½", 0.75: "¾" };

/** "6 pieces", "1 piece", "½ portion", "1½ portions". */
export function amountLabel(row: ReviewRow): string {
  const amount = rowAmount(row);
  if (amount == null) return "";
  if (row.countable) return t("{amount, plural, one {# piece} other {# pieces}}", { amount });
  const whole = Math.floor(amount);
  const text = (whole ? String(whole) : "") + FRACTIONS[amount - whole];
  // Fractions (¼ ½ ¾) read singular up to 1, so exact-value cases cover them; ICU "one" alone
  // would pluralise ½ in English.
  return t("{amount, plural, =0.25 {{text} portion} =0.5 {{text} portion} =0.75 {{text} portion} =1 {{text} portion} other {{text} portions}}", { amount, text });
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
    if (row) prompts.push({ key: suggestion.key, label: suggestion.label, portion: suggestion.portion, reason: suggestion.reason ?? t("Anything added?"), row });
  }
  return { rows, prompts };
}
