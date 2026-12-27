// Mobile resolves personal and remembered foods, then verified submissions and
// Open Food Facts. Desktop keeps the existing catalogue and proxy paths.
// UPC-E is expanded before lookup. Every database must return the exact GTIN.

import { foodEnergy } from "../../supabase/functions/_shared/foodEnergy";
import { isLabelRegion } from "./labelRegion";
import { webRoutingAvailable } from "./webRoutes";
import type { Food } from "../data/foodTypes";
import { BRANDED_FOODS } from "../data/brandedFoods";
import { NUTRIENT_MAP } from "../data/nutrients";
import { energyProblem, MAX_KCAL_PER_100G_ONLINE } from "./nutritionPlausibility";
import { sanitizeServingsForFood } from "./servingParsing";
import {
  canonicalizeProductBarcode,
  matchesProductBarcode,
  type BarcodeFormat,
  type ProductBarcode,
} from "../../backend/food-data/gtin";
import { customToFood } from "./foods";
import { mergeBarcodeFoods } from "./barcodeMerge";
import { lookupBarcodeOnline, warmOnlineFoodSources } from "./onlineFoodSearch";
import { scanMark } from "./scanPerf";
import type { CustomFood } from "./storage";
import { msg, t } from "../i18n";

export type { BarcodeFormat };

export type BarcodeResult =
  | { status: "match"; foods: Food[]; /** Other hits for the same barcode, kept as fallbacks. */ fallbacks?: Food[] }
  | { status: "invalid"; reason: string; message: string }
  | { status: "not-found"; message: string }
  | { status: "unavailable"; message: string };

// ── Durable on-device food cache ─────────────────────────────────────────────
// Kept under its OWN key so a barcode scan can never corrupt `bloom:v1` (the
// diary/custom-food payload). Every read and write is defensive: a malformed
// cache, a partial nutrient table or a storage failure degrades to "empty",
// never to a crash or a fabricated value.

const BARCODE_FOODS_KEY = "bloom:barcode-foods:v1";
let rememberedCache: Record<string, Food> | null = null;
/** Ids kept only so logged history and saved items still resolve: their custom food or barcode was deleted, so
 *  barcode lookup and name search skip them. Stored as `hidden: true` on the record. */
let hiddenIds = new Set<string>();
const VALID_NUTRIENT_KEYS = new Set<string>(Object.keys(NUTRIENT_MAP));

function hasStorage(): boolean {
  try {
    return typeof localStorage !== "undefined";
  } catch {
    return false;
  }
}

/** Validate/normalise an untrusted value into a Food, or null if unusable. */
export function sanitizeBarcodeFood(value: unknown): Food | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.name !== "string" || !raw.name) return null;
  if (raw.source !== "usda" && raw.source !== "label") return null;

  // Guard partial / malformed nutrient units. Only a KNOWN nutrient key with a
  // FINITE, NONNEGATIVE amount (including a reported 0) is kept; anything else
  // is dropped = unknown, never 0 or a fabricated/negative value.
  const per100g: Food["per100g"] = {};
  if (raw.per100g && typeof raw.per100g === "object" && !Array.isArray(raw.per100g)) {
    for (const [key, amount] of Object.entries(raw.per100g as Record<string, unknown>)) {
      if (!VALID_NUTRIENT_KEYS.has(key) && key !== "polyols" && key !== "sugarAlcohols" && key !== "sugarAlcohol") continue;
      if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0) {
        if (key === "sugarAlcohols" || key === "sugarAlcohol") per100g.polyols = amount;
        else per100g[key as keyof Food["per100g"]] = amount;
      }
    }
    if (per100g.energy == null || raw.dataset === "openfoodfacts") {
      const energy = foodEnergy(raw.per100g as Record<string, unknown>, raw.name,
        typeof raw.ingredients === "string" ? raw.ingredients : undefined);
      if (energy !== undefined) per100g.energy = energy;
    }
  }

  // Reject impossible energy values (e.g. kJ read as kcal, 1 g serving scaling a label 100x,
  // or zero-macro water carrying hundreds of kcal per 100 g) even from cached or verified rows.
  if (energyProblem(per100g, { maxKcal: MAX_KCAL_PER_100G_ONLINE, checkMacros: true, name: raw.name })) {
    return null;
  }

  // Only servings with a KNOWN gram weight survive. A serving without grams is
  // not a usable portion and is never guessed.
  const rawServings: Food["servings"] = [];
  if (Array.isArray(raw.servings)) {
    for (const entry of raw.servings) {
      if (!entry || typeof entry !== "object") continue;
      const serving = entry as Record<string, unknown>;
      if (typeof serving.label !== "string" || typeof serving.grams !== "number") continue;
      if (!Number.isFinite(serving.grams) || serving.grams <= 0) continue;
      rawServings.push({ label: serving.label, grams: serving.grams });
    }
  }
  const servings = sanitizeServingsForFood(rawServings, raw.name, typeof raw.gtinUpc === "string" ? raw.gtinUpc : raw.id.replace(/^off-/, ""));

  const food: Food = {
    id: raw.id,
    name: raw.name,
    source: raw.source,
    ...(isLabelRegion(raw.labelRegion) ? { labelRegion: raw.labelRegion } : {}),
    ...(raw.supplement === true ? { supplement: true } : {}),
    per100g,
    servings,
  };
  const optionalString: Array<keyof Food> = ["brand", "brandOwner", "description", "ingredients", "gtinUpc", "publicationDate", "qualifier", "dataset"];
  for (const key of optionalString) {
    const v = raw[key as string];
    if (typeof v === "string") (food as unknown as Record<string, unknown>)[key as string] = v;
  }
  if (typeof raw.fdcId === "number" && Number.isInteger(raw.fdcId)) food.fdcId = raw.fdcId;
  if (Array.isArray(raw.tags)) {
    food.tags = raw.tags.filter((t): t is NonNullable<Food["tags"]>[number] => typeof t === "string");
  }
  return food;
}

function loadRemembered(): Record<string, Food> {
  if (rememberedCache) return rememberedCache;
  hiddenIds = new Set();
  const empty: Record<string, Food> = {};
  if (!hasStorage()) {
    rememberedCache = empty;
    return rememberedCache;
  }
  try {
    const raw = localStorage.getItem(BARCODE_FOODS_KEY);
    if (!raw) {
      rememberedCache = empty;
      return rememberedCache;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      rememberedCache = empty;
      return rememberedCache;
    }
    const result: Record<string, Food> = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const food = sanitizeBarcodeFood(value);
      // A malformed entry is dropped; it never blocks the other entries.
      if (food && food.id === id) {
        result[id] = food;
        if ((value as { hidden?: unknown }).hidden === true) hiddenIds.add(id);
      }
    }
    rememberedCache = result;
  } catch {
    rememberedCache = empty;
  }
  return rememberedCache;
}

/**
 * Store a food in the durable, on-device barcode cache. Safe to call with an
 * untrusted value. Returns true only when the write actually succeeded; a
 * malformed record or a failing storage backend returns false and never
 * throws. Re-reading after a reload is handled by `loadRemembered`.
 */
export function rememberBarcodeFood(food: Food): boolean {
  // A custom food resolves from the person's own records; a second copy here would outlive its deletion.
  if (food.custom) return true;
  const clean = sanitizeBarcodeFood(food);
  if (!clean) return false;
  // Bundled branded foods already resolve from the catalogue after reload, so
  // writing a duplicate entry is unnecessary (and contrary to the documented
  // "need no write" rule). Report success without a write: the caller still
  // accepts the selection, but the durable cache stays free of bundled ids.
  if (BRANDED_FOODS.some((bundled) => bundled.id === clean.id)) return true;
  if (!hasStorage()) return false;
  const current = { ...loadRemembered() };
  current[clean.id] = clean;
  // Picking or saving a product again makes it visible again.
  const hidden = new Set(hiddenIds);
  const unhid = hidden.delete(clean.id);
  if (!writeRemembered(current, hidden)) return false;
  if (unhid) emitChange();
  return true;
}

function writeRemembered(foods: Record<string, Food>, hidden: Set<string>): boolean {
  try {
    const stored = Object.fromEntries(Object.entries(foods).map(([id, food]) => [id, hidden.has(id) ? { ...food, hidden: true } : food]));
    localStorage.setItem(BARCODE_FOODS_KEY, JSON.stringify(stored));
  } catch {
    // Roll the in-memory view back to what is actually on disk.
    rememberedCache = null;
    return false;
  }
  rememberedCache = foods;
  hiddenIds = hidden;
  return true;
}

// ── Deletion ─────────────────────────────────────────────────────────────────

let revision = 0;
const listeners = new Set<() => void>();
function emitChange(): void {
  revision += 1;
  for (const listener of [...listeners]) listener();
}
/** Changes whenever a food is hidden, removed or brought back, so memoised lists can re-read. */
export function rememberedFoodsRevision(): number {
  return revision;
}
export function subscribeRememberedFoods(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isHiddenBarcodeFood(id: string): boolean {
  loadRemembered();
  return hiddenIds.has(id);
}

/** The same product, whatever the spelling (UPC-A, EAN-13, leading zeros). */
function sameBarcode(a: string, b: string): boolean {
  const key = (code: string) => {
    const scan = canonicalizeProductBarcode(code);
    return scan.ok ? scan.canonicalGtin14 : code.replace(/\D/g, "").padStart(14, "0");
  };
  return key(a) === key(b);
}

/** What each deletion took out, for Undo (this session only, like the Undo itself). */
const forgotten = new Map<string, { food: Food; wasHidden: boolean }[]>();

/**
 * Forget a deleted custom food and its barcode: the session's cached matches and misses go, and every remembered
 * copy is removed. One that something still references by id is kept, hidden. `fallback` is the deleted record
 * itself, kept (hidden) when it is referenced but was never remembered. Never throws.
 */
export function forgetDeletedFood(
  deleted: { id: string; gtinUpc?: string | null },
  isReferenced: (id: string) => boolean,
  fallback?: Food,
): void {
  const gtin = deleted.gtinUpc;
  if (gtin) {
    for (const cache of [lookupCache, missCache]) {
      for (const key of [...cache.keys()]) if (sameBarcode(key, gtin)) cache.delete(key);
    }
  }
  if (!hasStorage()) return;
  const current = { ...loadRemembered() };
  const hidden = new Set(hiddenIds);
  const matches = Object.values(current).filter(
    (food) => food.id === deleted.id || (!!gtin && !!food.gtinUpc && sameBarcode(food.gtinUpc, gtin)),
  );
  const taken = matches.map((food) => ({ food, wasHidden: hidden.has(food.id) }));
  for (const food of matches) {
    if (isReferenced(food.id)) hidden.add(food.id);
    else {
      delete current[food.id];
      hidden.delete(food.id);
    }
  }
  const copy = gtin && fallback && !current[deleted.id] && isReferenced(deleted.id)
    ? sanitizeBarcodeFood(fallback) : null;
  if (copy) {
    current[copy.id] = copy;
    hidden.add(copy.id);
  }
  if (taken.length === 0 && !copy) return;
  if (!writeRemembered(current, hidden)) return;
  forgotten.set(deleted.id, taken);
  emitChange();
}

/** Undo of a deletion: put back exactly what `forgetDeletedFood` took. */
export function restoreForgottenFood(id: string): void {
  const taken = forgotten.get(id);
  if (!taken) return;
  const current = { ...loadRemembered() };
  const hidden = new Set(hiddenIds);
  // A copy made only to keep references resolving goes; the custom record is back.
  if (!taken.some((t) => t.food.id === id)) {
    delete current[id];
    hidden.delete(id);
  }
  for (const { food, wasHidden } of taken) {
    current[food.id] = food;
    if (wasHidden) hidden.add(food.id);
    else hidden.delete(food.id);
  }
  if (!writeRemembered(current, hidden)) return;
  forgotten.delete(id);
  emitChange();
}

/** Resolve a remembered food by id. Feeds `getFoodResolver` in ./foods. */
export function getRememberedFood(id: string): Food | undefined {
  return loadRemembered()[id];
}

/** Every barcode-scanned food remembered on this device. Name search reads
 *  these too, so a product scanned once can be found by typing its name. */
export function rememberedBarcodeFoods(): Food[] {
  return Object.values(loadRemembered()).filter((food) => !hiddenIds.has(food.id));
}

/** Remembered foods whose gtinUpc matches the scan exactly (leading zeros kept). */
export function getRememberedFoodsByGtin(scan: ProductBarcode): Food[] {
  return rememberedBarcodeFoods().filter(
    (food) => typeof food.gtinUpc === "string" && matchesProductBarcode(scan, food.gtinUpc),
  );
}

/** Drop the in-memory view so the next read re-reads durable storage (e.g.
 *  after a reload or a change in another tab). */
export function reloadRememberedFoods(): void {
  rememberedCache = null;
}

/** Test/maintenance helper: forget all remembered barcode foods. */
export function clearRememberedFoods(): void {
  rememberedCache = {};
  hiddenIds = new Set();
  forgotten.clear();
  if (!hasStorage()) return;
  try {
    localStorage.removeItem(BARCODE_FOODS_KEY);
  } catch {
    /* nothing else to do — the in-memory view is already cleared */
  }
}

// ── Lookup ───────────────────────────────────────────────────────────────────

const VERIFIED_REQUEST_TIMEOUT_MS = 6000;

/** Once the providers have answered, how long a still-pending verified lookup
 *  may hold the result back. */
export const VERIFIED_PRIORITY_GRACE_MS = 300;

// Network answers kept for this session so a code scanned again (a second look
// at the picker, a re-scan after backing out) resolves without a request. Only
// matches are kept: a not-found or unavailable answer is never cached, so a
// retry always asks again. The durable "remembered" store above still holds
// whatever the user actually chose.
const LOOKUP_CACHE_TTL_MS = 15 * 60 * 1000;
const LOOKUP_CACHE_MAX = 40;
const lookupCache = new Map<string, { at: number; foods: Food[] }>();

function lookupCacheKey(scan: ProductBarcode): string {
  // The canonical GTIN-14 is the product's exact identity whatever the spelling
  // or declared format of the scan (a 12-digit UPC-A and its 13-digit EAN form agree).
  return scan.canonicalGtin14;
}

function readLookupCache(scan: ProductBarcode): Food[] | null {
  const key = lookupCacheKey(scan);
  const hit = lookupCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > LOOKUP_CACHE_TTL_MS) {
    lookupCache.delete(key);
    return null;
  }
  return hit.foods;
}

function writeLookupCache(scan: ProductBarcode, foods: Food[]): void {
  if (foods.length === 0) return;
  if (lookupCache.size >= LOOKUP_CACHE_MAX) {
    const oldest = lookupCache.keys().next().value;
    if (oldest !== undefined) lookupCache.delete(oldest);
  }
  lookupCache.set(lookupCacheKey(scan), { at: Date.now(), foods });
}

// A code every database just answered "not found" for is not asked again for a
// short while: scanning the same unknown product twice (a second try, a wobbly
// camera) shows "Barcode not found" at once instead of repeating two network
// round trips. "Retry lookup" passes `fresh` and always asks again, and a custom
// food saved for the code is found locally before this cache is read.
const MISS_CACHE_TTL_MS = 2 * 60 * 1000;
const MISS_CACHE_MAX = 40;
const missCache = new Map<string, number>();

function readMissCache(scan: ProductBarcode): boolean {
  const key = lookupCacheKey(scan);
  const at = missCache.get(key);
  if (at === undefined) return false;
  if (Date.now() - at > MISS_CACHE_TTL_MS) {
    missCache.delete(key);
    return false;
  }
  return true;
}

function writeMissCache(scan: ProductBarcode): void {
  if (missCache.size >= MISS_CACHE_MAX) {
    const oldest = missCache.keys().next().value;
    if (oldest !== undefined) missCache.delete(oldest);
  }
  missCache.set(lookupCacheKey(scan), Date.now());
}

/** Test/maintenance helper: forget the session's cached network matches and misses. */
export function clearBarcodeLookupCache(): void {
  lookupCache.clear();
  missCache.clear();
}

function readEnvVar(key: string): string | undefined {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  let value = env?.[key];
  if (!value) {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    value = proc?.env?.[key];
  }
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function configuredUrl(): string | null {
  // Read at call time (not module load) so configuration is observable after
  // startup and testable. The key is NEVER taken from here — only the URL.
  return readEnvVar("VITE_BARCODE_LOOKUP_URL") ?? null;
}

function configuredVerifiedConfig(): { endpoint: string; headers?: Record<string, string> } | null {
  const explicit = readEnvVar("VITE_BARCODE_VERIFIED_URL");
  if (explicit) return { endpoint: explicit };
  const supabaseUrl = readEnvVar("VITE_SUPABASE_URL");
  const supabaseKey = readEnvVar("VITE_SUPABASE_ANON_KEY") ?? readEnvVar("VITE_SUPABASE_PUBLISHABLE_KEY");
  if (!supabaseUrl || !supabaseKey) return null;
  return {
    endpoint: `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/verified_barcode_foods`,
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      Accept: "application/json",
    },
  };
}

function sanitizeVerifiedRow(row: unknown, scan: ProductBarcode): Food | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const gtin = typeof r.gtin_upc === "string" ? r.gtin_upc : typeof r.gtinUpc === "string" ? r.gtinUpc : "";
  if (!gtin || !matchesProductBarcode(scan, gtin)) return null;
  return sanitizeBarcodeFood({
    id: typeof r.id === "string" && r.id ? `verified-${r.id}` : `verified-${gtin}`,
    name: r.name,
    brand: typeof r.brand === "string" ? r.brand : undefined,
    gtinUpc: gtin,
    source: "label",
    per100g: r.per_100g ?? r.per100g,
    servings: r.servings,
  });
}

async function lookupVerifiedBarcodeFood(scan: ProductBarcode, signal?: AbortSignal): Promise<Food[]> {
  const cfg = configuredVerifiedConfig();
  if (!cfg) return [];
  try {
    const gtin = scan.canonicalGtin14;
    const candidates = [...new Set([
      ...(gtin.startsWith("00") && scan.format !== "ean8" ? [gtin.slice(2)] : []),
      ...(gtin.startsWith("0") && scan.format !== "ean8" ? [gtin.slice(1)] : []),
      gtin, scan.searchTerm, scan.scanned,
    ].filter(Boolean))];
    const url = new URL(cfg.endpoint, typeof location !== "undefined" ? location.href : undefined);
    url.searchParams.set("select", "id,gtin_upc,name,brand,per_100g,servings");
    url.searchParams.set("gtin_upc", `in.(${candidates.join(",")})`);
    url.searchParams.set("limit", "5");
    // A stalled connection must not hold the scan: give up after the same cap
    // the other lookups use (the caller's own abort still wins immediately).
    const limit = new AbortController();
    const relay = () => limit.abort();
    if (signal?.aborted) limit.abort();
    signal?.addEventListener("abort", relay, { once: true });
    const timer = setTimeout(relay, VERIFIED_REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(url.toString(), {
        method: "GET",
        headers: cfg.headers ?? { accept: "application/json" },
        signal: limit.signal,
      });
      if (!response.ok) return [];
      const payload = await response.json();
      if (!Array.isArray(payload)) return [];
      return distinctFoods(payload.map((row) => sanitizeVerifiedRow(row, scan)).filter((f): f is Food => f !== null));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", relay);
    }
  } catch {
    return [];
  }
}

function distinctFoods(foods: Food[]): Food[] {
  const seen = new Set<string>();
  return foods.filter((food) => {
    if (seen.has(food.id)) return false;
    seen.add(food.id);
    return true;
  });
}

/**
 * Look up a scanned barcode. Priority order:
 * 1. User's on-device custom foods carrying `gtinUpc` (100% offline).
 * 2. Remembered scans and, on desktop, the bundled catalogue.
 * 3. Shared Supabase `verified_barcode_foods` table (verified submissions).
 * 4. Mobile OFF cache or the existing desktop providers.
 */
export async function lookupBarcode(
  raw: string,
  format?: BarcodeFormat,
  signal?: AbortSignal,
  options?: BarcodeLookupOptions,
): Promise<BarcodeResult> {
  const result = await lookupBarcodeSources(raw, format, signal, options);
  if (result.status !== "match" || result.foods.length < 2) return result;
  // Prefer one source unless the records disagree materially on calories.
  const merged = mergeBarcodeFoods(result.foods);
  return { status: "match", foods: merged.foods, ...(merged.fallbacks.length > 0 ? { fallbacks: merged.fallbacks } : {}) };
}

export interface BarcodeLookupOptions {
  /** The person's own foods; archived ones are skipped. */
  customFoods?: CustomFood[];
  /** Ask the databases again even for a code that was just not found ("Retry lookup"). */
  fresh?: boolean;
}

const NOT_FOUND_MESSAGE = msg("no product matched this barcode");

async function lookupBarcodeSources(
  raw: string,
  format?: BarcodeFormat,
  signal?: AbortSignal,
  options?: BarcodeLookupOptions,
): Promise<BarcodeResult> {
  scanMark("lookup:start");
  const scan = canonicalizeProductBarcode(raw, format ? { format } : {});
  if (!scan.ok) {
    return { status: "invalid", reason: scan.reason, message: scan.message };
  }

  // 1. User's own local custom foods matching this GTIN/UPC work 100% offline.
  const localMatches: Food[] = [];
  for (const cf of options?.customFoods ?? []) {
    if (cf.archived) continue;
    if (cf.gtinUpc && matchesProductBarcode(scan, cf.gtinUpc)) {
      localMatches.push(customToFood(cf));
    }
  }
  // 2. Bundled USDA branded foods & previously remembered scans.
  // Desktop retains its existing packaged catalogue. Mobile uses OFF and user records.
  const desktop = webRoutingAvailable();
  for (const food of desktop ? BRANDED_FOODS : []) {
    if (food.gtinUpc && matchesProductBarcode(scan, food.gtinUpc)) localMatches.push(food);
  }
  for (const food of getRememberedFoodsByGtin(scan)) {
    if (!desktop && food.source === "usda") continue;
    if (!localMatches.some((existing) => existing.id === food.id)) localMatches.push(food);
  }
  scanMark("lookup:local-done");
  if (localMatches.length > 0) {
    return { status: "match", foods: distinctFoods(localMatches) };
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { status: "unavailable", message: t("barcode lookup is unavailable offline") };
  }

  // A code already answered this session resolves without a request.
  const cached = readLookupCache(scan);
  if (cached) {
    scanMark("lookup:cache-hit");
    return { status: "match", foods: [...cached] };
  }
  if (!options?.fresh && readMissCache(scan)) {
    scanMark("lookup:miss-cache-hit");
    return { status: "not-found", message: t(NOT_FOUND_MESSAGE) };
  }

  // The shared verified table and the online providers are asked AT THE SAME
  // TIME. Verified answers keep their priority (a verified match is returned on
  // its own and cancels the provider request), but the common case no longer
  // pays for the verified round trip before the providers even start. The
  // verified table is a small read that normally answers first; if the
  // providers are already in and it is still pending, it gets a short grace
  // window and is then left behind rather than holding the result.
  const providers = linkedAbort(signal);
  const verified = linkedAbort(signal);
  const providerResult = lookupProviders(scan, providers.signal).catch(
    (): BarcodeResult => ({ status: "unavailable", message: t("barcode lookup could not be reached") }),
  );
  const verifiedRequest = lookupVerifiedBarcodeFood(scan, verified.signal);

  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let raceOver = false;
  const verifiedFoods = await Promise.race<Food[] | null>([
    verifiedRequest,
    providerResult.then(
      () => new Promise<null>((resolve) => {
        if (!raceOver) graceTimer = setTimeout(() => resolve(null), VERIFIED_PRIORITY_GRACE_MS);
      }),
    ),
  ]);
  raceOver = true;
  if (graceTimer !== undefined) clearTimeout(graceTimer);
  scanMark("lookup:verified-done");
  verified.release();
  if (verifiedFoods === null) verified.abort();

  if (signal?.aborted) {
    providers.abort();
    providers.release();
    return { status: "unavailable", message: t("barcode lookup cancelled") };
  }
  if (verifiedFoods && verifiedFoods.length > 0) {
    providers.abort();
    providers.release();
    writeLookupCache(scan, verifiedFoods);
    return { status: "match", foods: verifiedFoods };
  }

  const result = await providerResult;
  providers.release();
  scanMark("lookup:online-done");
  if (result.status === "match") writeLookupCache(scan, result.foods);
  else if (result.status === "not-found" && !signal?.aborted) writeMissCache(scan);
  return result;
}

/** An abort controller that also follows `parent`; `release` detaches it from `parent`. */
function linkedAbort(parent?: AbortSignal): { signal: AbortSignal; abort: () => void; release: () => void } {
  const controller = new AbortController();
  const relay = () => controller.abort();
  if (parent?.aborted) controller.abort();
  parent?.addEventListener("abort", relay, { once: true });
  return {
    signal: controller.signal,
    abort: relay,
    release: () => parent?.removeEventListener("abort", relay),
  };
}

/** Only desktop uses the optional legacy barcode proxy. */
async function lookupProviders(scan: ProductBarcode, signal: AbortSignal): Promise<BarcodeResult> {
  const base = webRoutingAvailable() ? configuredUrl() : null;
  if (!base) {
    try {
      const direct = await lookupBarcodeOnline(scan, signal);
      if (direct.status === "match") {
        return { status: "match", foods: distinctFoods(direct.foods) };
      }
      if (direct.status === "not-found") {
        return { status: "not-found", message: t("no product matched this barcode") };
      }
      return { status: "unavailable", message: t("barcode lookup could not be reached") };
    } catch {
      return { status: "unavailable", message: t("barcode lookup could not be reached") };
    }
  }

  let target: URL;
  try {
    target = new URL(base, typeof location !== "undefined" ? location.href : undefined);
  } catch {
    return { status: "unavailable", message: t("barcode lookup URL is invalid") };
  }
  // Send the provider search term, not the printed code: an explicitly
  // declared UPC-E is expanded to its UPC-A with the verified GS1 table. The
  // expanded term is a 12-digit UPC-A (unambiguous), so no format is needed;
  // an EAN-8 term is still 8 digits and MUST carry its declared format.
  target.searchParams.set("code", scan.searchTerm);
  if (scan.format === "ean8") target.searchParams.set("format", "ean8");

  let response: Response;
  try {
    response = await fetch(target.toString(), {
      method: "GET",
      headers: { accept: "application/json" },
      signal,
    });
  } catch {
    return { status: "unavailable", message: t("barcode lookup could not be reached") };
  }

  if (response.status === 400) {
    let reason = "invalid_code";
    let message = t("the barcode was rejected");
    try {
      const payload = (await response.json()) as { reason?: string; message?: string };
      if (typeof payload.reason === "string") reason = payload.reason;
      if (typeof payload.message === "string") message = payload.message;
    } catch {
      /* keep the generic message */
    }
    return { status: "invalid", reason, message };
  }
  if (response.status === 429 || response.status === 503 || response.status >= 500 || !response.ok) {
    return { status: "unavailable", message: t("barcode lookup is temporarily unavailable") };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { status: "unavailable", message: t("barcode lookup returned an unreadable response") };
  }
  if (!payload || typeof payload !== "object") {
    return { status: "unavailable", message: t("barcode lookup returned an unexpected response") };
  }
  const result = payload as { status?: string; foods?: unknown };
  if (result.status === "not-found") {
    return { status: "not-found", message: t("no product matched this barcode") };
  }
  if (result.status === "match" && Array.isArray(result.foods)) {
    const foods = result.foods
      .map(sanitizeBarcodeFood)
      .filter((food): food is Food => food !== null)
      // Defence in depth: never accept a keyword first hit as a barcode match.
      .filter((food) => typeof food.gtinUpc === "string" && matchesProductBarcode(scan, food.gtinUpc));
    if (foods.length > 0) {
      // Return explicit choices; the caller decides which one (if any) to use.
      return { status: "match", foods: distinctFoods(foods) };
    }
    return { status: "not-found", message: t("no product matched this barcode") };
  }
  return { status: "unavailable", message: t("barcode lookup returned an unexpected response") };
}

// ── Connection warm-up ───────────────────────────────────────────────────────

const WARM_INTERVAL_MS = 90_000;
let lastWarmAt = 0;

/**
 * Open the connections a scan will need while the camera is still starting.
 * A first request to a host pays DNS + TCP + TLS (measured ~0.3 s of a ~0.5 s
 * lookup); doing it ahead means detection finds warm connections. Sends no
 * barcode, no user data and nothing to analytics: only unauthenticated
 * requests to the same hosts the lookup uses. Safe to call repeatedly.
 */
export function warmBarcodeLookup(): void {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const now = Date.now();
  if (now - lastWarmAt < WARM_INTERVAL_MS) return;
  lastWarmAt = now;
  scanMark("lookup:warm");
  const verified = configuredVerifiedConfig();
  warmOnlineFoodSources(verified ? [verified.endpoint] : []);
}

/** Test helper: let the next `warmBarcodeLookup()` run again. */
export function resetBarcodeLookupWarmth(): void {
  lastWarmAt = 0;
}
