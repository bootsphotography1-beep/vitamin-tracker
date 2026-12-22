/** Pure logic for the usda-barcode Edge Function: no network, no Deno, no clock
 *  of its own. Everything here is unit-tested from vitest (tests/usda-barcode-*.test.ts).
 *
 *  A barcode is an identifier, not nutrition data. USDA FoodData Central (public domain, CC0)
 *  is the only source this module deals with. No user id, no diary or health data ever enters it. */

/* -------------------------------------------------------------------------- */
/* GTIN                                                                        */
/* -------------------------------------------------------------------------- */

import { foodEnergy } from "../_shared/foodEnergy.ts";

export { normalizeCode, isValidGtinDigits, searchSpellings, createRateLimiter, type NormalizedCode, type RateLimiter } from "../_shared/gtin.ts";

/** A USDA record belongs to this code only when its own GTIN is the same trade item (14-digit equality). */
export function sameGtin(gtin14: string, providerGtin: unknown): boolean {
  if (typeof providerGtin !== "string") return false;
  const digits = providerGtin.replace(/[\s-]/g, "");
  if (!/^[0-9]{8,14}$/.test(digits)) return false;
  return digits.padStart(14, "0") === gtin14;
}

/* -------------------------------------------------------------------------- */
/* USDA result shape                                                           */
/* -------------------------------------------------------------------------- */

export interface SlimNutrient {
  nutrientNumber: string;
  value: number;
  unitName?: string;
}

/** The subset of a FoodData Central search item the app's `mapFdcSearchItem` reads, and nothing more.
 *  The app keeps mapping this to its `Food` model, so a cached row never pins an old `Food` shape. */
export interface SlimFdcItem {
  fdcId: number;
  description: string;
  dataType?: string;
  brandName?: string;
  brandOwner?: string;
  ingredients?: string;
  gtinUpc?: string;
  publishedDate?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  foodNutrients: SlimNutrient[];
  foodMeasures: Array<{ disseminationText: string; gramWeight: number }>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown, max = 4000): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;

const positiveNumber = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

/** Trim one raw FDC search item to the fields the app reads. Returns null for a hollow record. */
export function slimFdcItem(raw: unknown): SlimFdcItem | null {
  if (!isRecord(raw)) return null;
  const fdcId = raw.fdcId;
  if (typeof fdcId !== "number" || !Number.isInteger(fdcId) || fdcId <= 0) return null;
  const description = text(raw.description);
  if (!description) return null;

  const foodNutrients: SlimNutrient[] = [];
  if (Array.isArray(raw.foodNutrients)) {
    for (const n of raw.foodNutrients) {
      if (!isRecord(n)) continue;
      const value = n.value;
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
      const number = typeof n.nutrientNumber === "string" ? n.nutrientNumber.trim()
        : typeof n.nutrientNumber === "number" ? String(n.nutrientNumber) : "";
      if (!number) continue;
      const unitName = text(n.unitName, 16);
      foodNutrients.push({ nutrientNumber: number, value, ...(unitName ? { unitName } : {}) });
    }
  }

  const foodMeasures: Array<{ disseminationText: string; gramWeight: number }> = [];
  if (Array.isArray(raw.foodMeasures)) {
    for (const m of raw.foodMeasures) {
      if (!isRecord(m)) continue;
      const gramWeight = positiveNumber(m.gramWeight);
      const disseminationText = text(m.disseminationText, 200);
      if (gramWeight === undefined || !disseminationText) continue;
      foodMeasures.push({ disseminationText, gramWeight });
      if (foodMeasures.length >= 6) break;
    }
  }

  const optional = {
    dataType: text(raw.dataType, 40),
    brandName: text(raw.brandName, 200),
    brandOwner: text(raw.brandOwner, 200),
    ingredients: text(raw.ingredients, 4000),
    gtinUpc: text(raw.gtinUpc, 32),
    publishedDate: text(raw.publishedDate, 32),
    servingSize: positiveNumber(raw.servingSize),
    servingSizeUnit: text(raw.servingSizeUnit, 16),
    householdServingFullText: text(raw.householdServingFullText, 200),
  };
  const item: SlimFdcItem = { fdcId, description, foodNutrients, foodMeasures };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) (item as unknown as Record<string, unknown>)[key] = value;
  }
  return item;
}

/* -------------------------------------------------------------------------- */
/* Cached row shapes                                                           */
/* -------------------------------------------------------------------------- */

/** USDA nutrient numbers that make a record usable in the app: energy (208, Atwater 957 and 958), protein,
 *  fat and carbohydrate. The app's mapper drops a record with none of them, so a cached item without one
 *  would be a "hit" that shows nothing. */
const MACRO_NUMBERS: ReadonlySet<string> = new Set(["208", "957", "958", "268", "203", "204", "205"]);

/** Does this item carry at least one macronutrient value the app can show? */
export function hasUsableNutrients(item: SlimFdcItem): boolean {
  return item.foodNutrients.some((n) => MACRO_NUMBERS.has(n.nutrientNumber) && Number.isFinite(n.value));
}

/** The kcal key: its unit is always kcal in the bulk data; the bulk import never writes a kJ row. */
const ENERGY_NUMBERS: ReadonlySet<string> = new Set(["208", "957", "958"]);

/**
 * Read one item of a cached `foods` array. Two shapes exist:
 *  - legacy ("shape A"): `foodNutrients: [{ nutrientNumber, value, unitName? }]`, written by this function;
 *  - compact ("shape B"): `n: { "<USDA number>": value }`, written by the bulk import. Values are already in
 *    the app's units (kcal, vitamin D in mcg), so no unit travels with them.
 * Either way the result is a `SlimFdcItem`, or null when it is unreadable or has no nutrient the app can
 * show. A row that is not readable is a cache miss (USDA is asked again), never a hit with empty nutrition.
 */
export function readCachedItem(raw: unknown): SlimFdcItem | null {
  if (!isRecord(raw)) return null;
  let source: unknown = raw;
  if (isRecord(raw.n) && !Array.isArray(raw.foodNutrients)) {
    const foodNutrients: SlimNutrient[] = [];
    for (const [number, value] of Object.entries(raw.n)) {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
      foodNutrients.push({ nutrientNumber: number, value, ...(ENERGY_NUMBERS.has(number) ? { unitName: "KCAL" } : {}) });
    }
    source = { ...raw, foodNutrients, foodMeasures: [] };
  }
  const item = slimFdcItem(source);
  return item && hasUsableNutrients(item) ? item : null;
}

/** From a raw FDC search payload keep only exact-GTIN branded records, slimmed, one per fdcId. */
export function exactMatches(gtin14: string, payload: unknown): SlimFdcItem[] {
  if (!isRecord(payload) || !Array.isArray(payload.foods)) return [];
  const seen = new Set<number>();
  const out: SlimFdcItem[] = [];
  for (const raw of payload.foods) {
    const item = slimFdcItem(raw);
    // Defence in depth: a keyword hit that merely mentions the digits is never a barcode match.
    if (!item || seen.has(item.fdcId) || !sameGtin(gtin14, item.gtinUpc)) continue;
    // An item with no nutrient the app can show is no use to anyone, and must never be cached as a hit.
    if (!hasUsableNutrients(item)) continue;
    seen.add(item.fdcId);
    out.push(item);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Cache decision and TTL                                                      */
/* -------------------------------------------------------------------------- */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Branded records change slowly (FoodData Central publishes about monthly). */
export const FOUND_TTL_MS = 30 * DAY_MS;
/** A "not found" is kept for much less: a product can be added to FoodData Central any month. */
export const NOT_FOUND_TTL_MS = 1 * DAY_MS;

export interface CacheRow {
  gtin: string;
  foods: unknown;
  not_found: boolean;
  fetched_at: string;
  expires_at: string;
}

export type CacheDecision =
  | { kind: "hit"; foods: SlimFdcItem[] }
  | { kind: "negative-hit" }
  | { kind: "miss"; reason: "no-row" | "expired" | "unreadable" };

/** Decide what a cache row is worth right now. Expired and unreadable rows are misses, never errors. */
export function decideCache(row: CacheRow | null | undefined, nowMs: number): CacheDecision {
  if (!row) return { kind: "miss", reason: "no-row" };
  const expiresMs = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresMs)) return { kind: "miss", reason: "unreadable" };
  if (expiresMs <= nowMs) return { kind: "miss", reason: "expired" };
  if (row.not_found === true) return { kind: "negative-hit" };
  if (!Array.isArray(row.foods) || row.foods.length === 0) return { kind: "miss", reason: "unreadable" };
  const foods = row.foods.map(readCachedItem).filter((f): f is SlimFdcItem => f !== null);
  if (foods.length === 0) return { kind: "miss", reason: "unreadable" };
  return { kind: "hit", foods };
}

/** The 36 USDA nutrient numbers the app maps (FDC_NUTRIENT_NUMBER_MAP in src/lib/onlineFoodSearch.ts). Only these
 *  are written to the cache: the rest (an API answer can carry 80+) is never read by the app. */
const MAPPED_NUMBERS: ReadonlySet<string> = new Set([
  "208", "957", "958", "203", "204", "205", "291", "320", "401", "328", "323", "430", "404", "405", "406", "415",
  "435", "418", "410", "416", "301", "305", "304", "303", "309", "306", "307", "312", "315", "317", "314", "313",
  "302", "316", "310", "421",
]);

/**
 * Shape B: the compact item the bulk import also writes (`n`: USDA number -> value, ingredients and household
 * serving text kept). Use kJ or macros only if kcal is missing. Vitamin D in IU becomes mcg, and the last value for a repeated number wins. Null when the item has
 * no nutrient the app can show. `foodMeasures` are not kept (the bulk import has none either).
 */
export function compactItem(item: SlimFdcItem): Record<string, unknown> | null {
  const n: Record<string, number> = {};
  let energyKj: number | undefined;
  for (const nut of item.foodNutrients) {
    if (!Number.isFinite(nut.value) || nut.value < 0) continue;
    const unit = (nut.unitName ?? "").toUpperCase();
    if (nut.nutrientNumber === "268" || (ENERGY_NUMBERS.has(nut.nutrientNumber) && unit === "KJ")) {
      energyKj = nut.value;
      continue;
    }
    if (!MAPPED_NUMBERS.has(nut.nutrientNumber)) continue;
    n[nut.nutrientNumber] = nut.nutrientNumber === "328" && unit === "IU" ? nut.value / 40 : nut.value;
  }
  if (![...ENERGY_NUMBERS].some(key => n[key] !== undefined)) {
    const kcal = foodEnergy({ energyKj, protein: n["203"], carbohydrates: n["205"], totalFat: n["204"], fiber: n["291"] },
      item.description, item.ingredients);
    if (kcal !== undefined) n["208"] = kcal;
  }
  if (!Object.keys(n).some((k) => MACRO_NUMBERS.has(k))) return null;
  const { foodNutrients: _drop, foodMeasures: _drop2, ...rest } = item;
  return { ...rest, n };
}

/** The row to write after a clean answer from USDA. Only called for 2xx answers; failures are never cached.
 *  Found rows are written compact. Throws when `foods` is not empty but nothing in it is usable, so a row
 *  without usable nutrients can never be written. */
export function cacheRowFor(gtin14: string, foods: SlimFdcItem[], nowMs: number): CacheRow {
  const notFound = foods.length === 0;
  const compact = foods.map(compactItem).filter((f): f is Record<string, unknown> => f !== null);
  if (!notFound && compact.length === 0) throw new RangeError("no item with usable nutrients to cache");
  const ttl = notFound ? NOT_FOUND_TTL_MS : FOUND_TTL_MS;
  return {
    gtin: gtin14,
    foods: notFound ? null : compact,
    not_found: notFound,
    fetched_at: new Date(nowMs).toISOString(),
    expires_at: new Date(nowMs + ttl).toISOString(),
  };
}
