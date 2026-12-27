import { fillFoodEnergy, foodEnergy } from "../../supabase/functions/_shared/foodEnergy";
import { mapOffProduct, offEnergy, type OffItem } from "../../supabase/functions/off-barcode/off";
import { webRoutingAvailable } from "./webRoutes";
import { isLabelRegion } from "./labelRegion";
import type { ExclusionTag, Food, FoodDataset, NutrientRecord, Serving } from "../data/foodTypes";
import { MAX_KCAL_PER_100G_ONLINE, energyProblem } from "./nutritionPlausibility";
import { parseMeasureFromText, resolveOnlineServing } from "./servingParsing";
import { isPackageServing } from "./startingAmount";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { inferFoodExclusionTags } from "./allergens";
import { loadedCatalogFoods } from "../data/catalogAccess";
import { canSearchImmediately, correctTypos, filterFoods, foodWordsOf } from "./search";
import { canonicalizeProductBarcode, matchesProductBarcode, type ProductBarcode } from "../../backend/food-data/gtin";
import { scanMark } from "./scanPerf";
import { LruMap } from "./searchCache";

/**
 * Live online multi-database food search.
 *
 * Queries Open Food Facts Search-a-licious (fast branded/global food index) +
 * Open Food Facts v2 product nutrition API alongside official USDA FoodData
 * Central (Foundation, Survey/FNDDS, SR Legacy, and Branded — 400,000+ foods)
 * in parallel. Uses Capacitor's built-in native HTTP layer on iOS so branded
 * queries work cleanly inside WKWebView with zero CORS blocks, and falls back
 * seamlessly to standard fetch on web. Every record is strictly sanitized
 * (`blank !== 0`: missing values stay absent/undefined, explicit 0 stays 0).
 */

const USDA_EDGE_FUNCTION = "usda-barcode";
const USDA_SEARCH_EDGE_FUNCTION = "usda-search";
const OFF_SAL_SEARCH_URL = "https://search.openfoodfacts.org/search";
const OFF_PRODUCT_URL = "https://world.openfoodfacts.org/api/v2/product";
const OFF_SEARCH_URL = "https://world.openfoodfacts.org/cgi/search.pl";
const SESSION_CACHE_PREFIX = "mike:online-food-search:v3:";
const MAX_CACHE_ENTRIES = 60;

interface CapacitorHttpResponse {
  status: number;
  data: unknown;
}

interface CapacitorHttpRequestOpts {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  data?: unknown;
  connectTimeout?: number;
  readTimeout?: number;
}

/** A non-2xx answer. The status is kept so a rate limit (429) can be told
 *  apart from an outage instead of both being swallowed as "no results". */
export class HttpStatusError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

type NativeHttpInvoker = (options: CapacitorHttpRequestOpts) => Promise<CapacitorHttpResponse>;

function getNativeCapacitorHttp(): NativeHttpInvoker | null {
  try {
    const cap = (globalThis as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        nativePromise?: (plugin: string, method: string, options: CapacitorHttpRequestOpts) => Promise<CapacitorHttpResponse>;
        Plugins?: { CapacitorHttp?: { request?: NativeHttpInvoker } };
      };
    }).Capacitor;
    if (!cap?.isNativePlatform?.()) return null;
    if (typeof cap.nativePromise === "function") {
      return (opts) => cap.nativePromise!("CapacitorHttp", "request", opts);
    }
    if (typeof cap.Plugins?.CapacitorHttp?.request === "function") {
      return (opts) => cap.Plugins!.CapacitorHttp!.request!(opts);
    }
  } catch {
    // Non-native environment.
  }
  return null;
}

/** Race a native CapacitorHttp promise against an AbortSignal so cancelling an
 *  in-flight barcode or food request resolves immediately rather than waiting
 *  for the native bridge timeout. */
function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/** Perform a JSON GET/POST request via native CapacitorHttp on iOS (bypasses
 *  WKWebView CORS restrictions for public food APIs) or standard fetch on web. */
async function requestJson<T>(
  url: string,
  options: {
    method: "GET" | "POST";
    headers?: Record<string, string>;
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<T> {
  if (options.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const nativeHttp = getNativeCapacitorHttp();
  if (nativeHttp) {
    const resp = await raceWithAbort(
      nativeHttp({
        method: options.method,
        url,
        headers: options.headers,
        ...(options.body !== undefined ? { data: options.body } : {}),
        connectTimeout: options.timeoutMs ?? 6000,
        readTimeout: options.timeoutMs ?? 6000,
      }),
      options.signal,
    );
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new HttpStatusError(resp.status);
    }
    if (typeof resp.data === "string") {
      return JSON.parse(resp.data) as T;
    }
    return resp.data as T;
  }

  // Native HTTP carries its own timeouts; a plain fetch has none, so give it the
  // same cap rather than let a stalled connection wait for the browser's own.
  const limit = options.timeoutMs ? withTimeout(options.signal, options.timeoutMs) : null;
  try {
    const res = await fetch(url, {
      method: options.method,
      headers: options.headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: limit?.signal ?? options.signal,
    });
    if (!res.ok) throw new HttpStatusError(res.status);
    const contentType = res.headers?.get?.("content-type") ?? "application/json";
    if (contentType && !contentType.includes("json")) {
      throw new Error("Non-JSON response");
    }
    return (await res.json()) as T;
  } finally {
    limit?.done();
  }
}

/** Maps USDA nutrient numbers (string) and nutrientIds to our 34-nutrient registry. */
const FDC_NUTRIENT_NUMBER_MAP: Record<string, NutrientId> = {
  "208": "energy",
  "957": "energy",
  "958": "energy",
  "203": "protein",
  "204": "totalFat",
  "205": "carbohydrates",
  "291": "fiber",
  "320": "vitaminA",
  "401": "vitaminC",
  "328": "vitaminD",
  "323": "vitaminE",
  "430": "vitaminK",
  "404": "thiamin",
  "405": "riboflavin",
  "406": "niacin",
  "415": "vitaminB6",
  "435": "folateDfe",
  "418": "vitaminB12",
  "410": "pantothenicAcid",
  "416": "biotin",
  "301": "calcium",
  "305": "phosphorus",
  "304": "magnesium",
  "303": "iron",
  "309": "zinc",
  "306": "potassium",
  "307": "sodium",
  "312": "copper",
  "315": "manganese",
  "317": "selenium",
  "314": "iodine",
  "313": "fluoride",
  "302": "chloride",
  "316": "molybdenum",
  "310": "chromium",
  "421": "choline",
};

interface FdcSearchNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  unitName?: string;
  value?: number;
}

interface FdcFoodMeasure {
  disseminationText?: string;
  gramWeight?: number;
}

interface FdcSearchFood {
  fdcId?: number;
  description?: string;
  dataType?: string;
  brandName?: string;
  brandOwner?: string;
  ingredients?: string;
  gtinUpc?: string;
  publishedDate?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  foodNutrients?: FdcSearchNutrient[];
  foodMeasures?: FdcFoodMeasure[];
  /** Compact nutrient map written by the bulk import ("shape B"): USDA nutrient number to value, already in the
   *  app's units (kcal, vitamin D in mcg). Used only when `foodNutrients` is absent. */
  n?: Record<string, number>;
}

/** The nutrient list of a USDA item, whichever shape it arrived in (API/legacy array, or compact map). */
function fdcNutrientsOf(raw: FdcSearchFood): FdcSearchNutrient[] {
  if (Array.isArray(raw.foodNutrients)) return raw.foodNutrients;
  if (!raw.n || typeof raw.n !== "object") return [];
  const out: FdcSearchNutrient[] = [];
  for (const [number, value] of Object.entries(raw.n)) {
    out.push({ nutrientNumber: number, value, ...(number === "208" ? { unitName: "KCAL" } : {}) });
  }
  return out;
}

interface OffProduct {
  countries_tags?: string[];
  categories_tags?: string[];
  nutrition_data_per?: string;
  code?: string;
  product_name?: string;
  brands?: string;
  ingredients_text?: string;
  serving_size?: string;
  serving_quantity?: number | string;
  serving_quantity_unit?: string;
  quantity?: string;
  product_quantity?: number | string;
  product_quantity_unit?: string;
  nutriments?: Record<string, unknown>;
}

export interface OnlineFoodSearchOutcome {
  foods: Food[];
  sources: Array<"usda" | "openfoodfacts">;
  status: "ok" | "offline" | "error";
}

const memoryCache = new LruMap<OnlineFoodSearchOutcome>(MAX_CACHE_ENTRIES);

function readPublicEnv(key: string): string | undefined {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  let value = env?.[key];
  if (!value) {
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    value = proc?.env?.[key];
  }
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Supabase product lookup and text search use the same publishable-key contract. */
function foodEdgeConfig(fn: string = USDA_EDGE_FUNCTION): { url: string; headers: Record<string, string> } | null {
  const base = readPublicEnv("VITE_SUPABASE_URL");
  // Optional explicit URL of the barcode function (for `supabase functions serve` or a staging project);
  // the search function is its sibling at the same place.
  const explicit = fn === "off-barcode" ? readPublicEnv("VITE_OFF_BARCODE_URL") : readPublicEnv("VITE_USDA_BARCODE_URL");
  const key = readPublicEnv("VITE_SUPABASE_ANON_KEY") ?? readPublicEnv("VITE_SUPABASE_PUBLISHABLE_KEY");
  if ((!base && !explicit) || !key) return null;
  const url = explicit
    ? explicit.replace(new RegExp(`/${USDA_EDGE_FUNCTION}/?$`), `/${fn}`)
    : `${base!.replace(/\/+$/, "")}/functions/v1/${fn}`;
  return {
    url,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      apikey: key,
      Authorization: `Bearer ${key}`,
    },
  };
}

function normalizeQueryKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

function readSessionCache(key: string): OnlineFoodSearchOutcome | null {
  const mem = memoryCache.get(key);
  if (mem) return mem;
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(`${SESSION_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OnlineFoodSearchOutcome;
    if (!parsed || !Array.isArray(parsed.foods)) return null;
    memoryCache.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function writeSessionCache(key: string, value: OnlineFoodSearchOutcome): void {
  memoryCache.set(key, value);
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(`${SESSION_CACHE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Private browsing or quota full: in-memory cache still holds the entry.
  }
}

/** What the cache can show for a query right now, without a request: its own
 *  answer (`exact`), or the answer for the longest start of it asked before,
 *  to be narrowed locally while the longer query is in flight. */
export function peekOnlineSearch(query: string): { foods: Food[]; exact: boolean } {
  const key = normalizeQueryKey(query);
  if (key.length < 2) return { foods: [], exact: false };
  const hit = readSessionCache(key);
  if (hit) return { foods: hit.foods, exact: true };
  for (let length = key.length - 1; length >= 2; length -= 1) {
    const earlier = memoryCache.get(key.slice(0, length).trimEnd());
    if (earlier?.foods.length) return { foods: earlier.foods, exact: false };
  }
  return { foods: [], exact: false };
}

export function clearOnlineSearchCache(): void {
  memoryCache.clear();
  for (const flight of searches.values()) flight.controller.abort();
  searches.clear();
  offDetails.clear();
  brandPages.clear();
  usdaCooldownUntil = 0;
}

/** Convert ALL-CAPS USDA branded labels to clean readable casing and trim
 *  duplicate comma tails such as "UNCURED BEEF BACON, UNCURED BEEF BACON". */
export function cleanBrandText(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed) return trimmed;
  // Strip duplicated trailing segment after a comma ("FOO BAR, FOO BAR").
  const parts = trimmed.split(/\s*,\s*/).filter(Boolean);
  const deduped: string[] = [];
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (deduped.some((prev) => prev.toLowerCase() === lower || prev.toLowerCase().includes(lower))) continue;
    deduped.push(part);
  }
  const joined = deduped.join(", ");
  const letters = joined.replace(/[^a-zA-Z]/g, "");
  const isMostlyUpper = letters.length >= 4 && letters === letters.toUpperCase();
  if (!isMostlyUpper) return joined;
  const smallWords = new Set(["and", "or", "of", "with", "in", "for", "on", "to", "a", "an", "the", "from"]);
  return joined
    .toLowerCase()
    .split(" ")
    .map((word, idx) => {
      if (idx > 0 && smallWords.has(word)) return word;
      return word.replace(/(^|[-/(])([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
    })
    .join(" ");
}

/** Derive explicit exclusion/diet tags conservatively from food name & ingredients
 *  so saved allergy/diet flags remain visible on online search results. */
export function inferTags(name: string, ingredients?: string | null): ExclusionTag[] | undefined {
  const tags = inferFoodExclusionTags(name, ingredients);
  return tags.length > 0 ? tags : undefined;
}

function mapFdcDataset(dataType?: string): FoodDataset {
  const dt = (dataType ?? "").toLowerCase();
  if (dt.includes("foundation")) return "foundation";
  if (dt.includes("survey") || dt.includes("fndds")) return "fndds";
  if (dt.includes("branded")) return "branded";
  return "sr-legacy";
}

function roundNutrient(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Combine a brand prefix with a product title without duplicating overlapping
 *  edge words (e.g. "Clearly Organic" + "Organic Rice Cakes" ->
 *  "Clearly Organic Rice Cakes"). */
function joinBrandAndTitle(brand: string | undefined, title: string): string {
  if (!brand) return title;
  const lowerTitle = title.toLowerCase();
  const lowerBrand = brand.toLowerCase();
  if (lowerTitle.includes(lowerBrand)) return title;
  const brandWords = brand.split(/\s+/).filter(Boolean);
  const titleWords = title.split(/\s+/).filter(Boolean);
  if (
    brandWords.length > 0 &&
    titleWords.length > 1 &&
    brandWords[brandWords.length - 1].toLowerCase() === titleWords[0].toLowerCase()
  ) {
    return `${brand} ${titleWords.slice(1).join(" ")}`;
  }
  return `${brand} ${title}`;
}

/** Convert an official USDA FoodData Central search item into our strict Food model. */
export function mapFdcSearchItem(raw: FdcSearchFood): Food | null {
  if (typeof raw.fdcId !== "number" || !Number.isInteger(raw.fdcId) || raw.fdcId <= 0) return null;
  const rawDesc = typeof raw.description === "string" ? raw.description.trim() : "";
  if (!rawDesc) return null;

  const dataset = mapFdcDataset(raw.dataType);
  const brand = typeof raw.brandName === "string" && raw.brandName.trim()
    ? cleanBrandText(raw.brandName)
    : typeof raw.brandOwner === "string" && raw.brandOwner.trim()
      ? cleanBrandText(raw.brandOwner)
      : undefined;

  let displayName = dataset === "branded" ? cleanBrandText(rawDesc) : rawDesc;
  if (dataset === "branded") {
    displayName = joinBrandAndTitle(brand, displayName);
  }

  const per100g: NutrientRecord = {};
  let energyKj: number | undefined;
  for (const n of fdcNutrientsOf(raw)) {
    if (typeof n.value !== "number" || !Number.isFinite(n.value) || n.value < 0) continue;
    const key = n.nutrientNumber ? FDC_NUTRIENT_NUMBER_MAP[String(n.nutrientNumber)] : undefined;
    if (String(n.nutrientNumber) === "268" || (key === "energy" && n.unitName?.toUpperCase() === "KJ")) {
      energyKj = n.value;
      continue;
    }
    if (!key) continue;
    const unit = (n.unitName ?? "").toUpperCase();
    // Vitamin D in IU → mcg (1 mcg = 40 IU).
    let val = n.value;
    if (key === "vitaminD" && unit === "IU") val = val / 40;
    // Only fill energy once (preferring 208 over Atwater 957/958).
    if (key === "energy" && per100g.energy !== undefined && String(n.nutrientNumber) !== "208") continue;
    per100g[key] = roundNutrient(val);
  }

  if (per100g.energy == null) {
    const kcal = foodEnergy({ ...per100g, energyKj }, displayName, raw.ingredients);
    if (kcal !== undefined) per100g.energy = roundNutrient(kcal);
  }

  // Require at least energy or one macronutrient so hollow records never pollute results.
  if (
    per100g.energy === undefined &&
    per100g.protein === undefined &&
    per100g.carbohydrates === undefined &&
    per100g.totalFat === undefined
  ) {
    return null;
  }

  // An impossible energy value (over 1,000 kcal per 100 g, or water/zero-macro item with hundreds of kcal)
  // is blocked rather than shown and logged.
  if (energyProblem(per100g, { maxKcal: MAX_KCAL_PER_100G_ONLINE, checkMacros: true, name: displayName })) return null;

  const servings: Serving[] = [];
  const primaryServing = resolveOnlineServing({
    quantity: raw.servingSize,
    unit: raw.servingSizeUnit,
    servingText: raw.householdServingFullText ? cleanBrandText(raw.householdServingFullText) : undefined,
    productName: displayName,
    appendWeightToLabel: true,
  });
  if (primaryServing) {
    servings.push(primaryServing);
  }
  for (const m of raw.foodMeasures ?? []) {
    if (typeof m.gramWeight !== "number" || !Number.isFinite(m.gramWeight) || m.gramWeight <= 0) continue;
    const text = (m.disseminationText ?? "").trim();
    if (!text || /^quantity not specified$/i.test(text)) continue;
    if (servings.some((s) => Math.abs(s.grams - m.gramWeight!) < 0.5)) continue;
    servings.push({ label: `${text} (${Math.round(m.gramWeight)} g)`, grams: roundNutrient(m.gramWeight) });
    if (servings.length >= 3) break;
  }
  servings.push({ label: "100 g", grams: 100 });

  const tags = inferTags(displayName, raw.ingredients);

  return {
    id: `usda-${raw.fdcId}`,
    name: displayName,
    fdcId: raw.fdcId,
    source: "usda",
    dataset,
    ...(brand ? { brand } : {}),
    ...(raw.brandOwner ? { brandOwner: raw.brandOwner } : {}),
    description: rawDesc,
    ...(raw.ingredients ? { ingredients: raw.ingredients } : {}),
    ...(raw.gtinUpc ? { gtinUpc: raw.gtinUpc } : {}),
    ...(raw.publishedDate ? { publicationDate: raw.publishedDate } : {}),
    per100g,
    servings,
    ...(tags ? { tags } : {}),
  };
}

function readNum(obj: Record<string, unknown>, key: string): number | undefined {
  const v = obj[key];
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return undefined;
}

/** Convert an Open Food Facts search product into our strict Food model. */
export function mapOpenFoodFactsItem(raw: OffProduct): Food | null {
  const code = typeof raw.code === "string" ? raw.code.trim() : "";
  if (!webRoutingAvailable() && (raw.countries_tags || raw.categories_tags)) {
    const scan = canonicalizeProductBarcode(code, code.length === 8 ? { format: "ean8" } : {});
    if (scan.ok) {
      const item = mapOffProduct(raw, scan.canonicalGtin14);
      // Count-only supplements need the barcode review flow to supply a weight.
      if (item) return item.dose ? null : mapMobileProduct(item, scan);
    }
  }
  const rawName = typeof raw.product_name === "string" ? raw.product_name.trim() : "";
  if (!code || !rawName) return null;
  const nut = raw.nutriments;
  if (!nut || typeof nut !== "object") return null;

  const brand = typeof raw.brands === "string" && raw.brands.trim()
    ? cleanBrandText(raw.brands.split(",")[0])
    : undefined;
  const displayName = joinBrandAndTitle(brand, cleanBrandText(rawName));

  const productMeasure = parseMeasureFromText(raw.quantity);
  const servings: Serving[] = [];
  const primaryServing = resolveOnlineServing({
    quantity: raw.serving_quantity,
    unit: raw.serving_quantity_unit,
    gtin: code, servingText: raw.serving_size,
    productQuantity: raw.product_quantity ?? productMeasure?.grams,
    productQuantityUnit: raw.product_quantity_unit ?? (productMeasure ? (productMeasure.isVolume ? "ml" : "g") : undefined),
    productName: displayName,
  });
  if (primaryServing) {
    servings.push(primaryServing);
  }
  servings.push({ label: "100 g", grams: 100 });

  const per100g: NutrientRecord = {};
  const kcal = offEnergy(nut, primaryServing && primaryServing.grams >= 5 ? primaryServing.grams : undefined);
  if (kcal !== undefined) per100g.energy = roundNutrient(kcal);
  const polyols = readNum(nut, "polyols_100g");
  if (polyols !== undefined) per100g.polyols = polyols;
  const protein = readNum(nut, "proteins_100g");
  if (protein !== undefined) per100g.protein = roundNutrient(protein);
  const fat = readNum(nut, "fat_100g");
  if (fat !== undefined) per100g.totalFat = roundNutrient(fat);
  const carbs = readNum(nut, "carbohydrates_100g");
  if (carbs !== undefined) per100g.carbohydrates = roundNutrient(carbs);
  const fiber = readNum(nut, "fiber_100g");
  if (fiber !== undefined) per100g.fiber = roundNutrient(fiber);

  // OFF stores minerals/vitamins in grams per 100g by convention (* 1000 = mg, * 1e6 = mcg).
  const sodiumG = readNum(nut, "sodium_100g");
  if (sodiumG !== undefined) per100g.sodium = roundNutrient(sodiumG * 1000);
  const calciumG = readNum(nut, "calcium_100g");
  if (calciumG !== undefined) per100g.calcium = roundNutrient(calciumG * 1000);
  const ironG = readNum(nut, "iron_100g");
  if (ironG !== undefined) per100g.iron = roundNutrient(ironG * 1000);
  const potassiumG = readNum(nut, "potassium_100g");
  if (potassiumG !== undefined) per100g.potassium = roundNutrient(potassiumG * 1000);
  const vitCG = readNum(nut, "vitamin-c_100g");
  if (vitCG !== undefined) per100g.vitaminC = roundNutrient(vitCG * 1000);
  const vitDG = readNum(nut, "vitamin-d_100g");
  if (vitDG !== undefined) per100g.vitaminD = roundNutrient(vitDG * 1_000_000);
  fillFoodEnergy(per100g, displayName, raw.ingredients_text);

  if (
    per100g.energy === undefined &&
    per100g.protein === undefined &&
    per100g.carbohydrates === undefined &&
    per100g.totalFat === undefined
  ) {
    return null;
  }
  if (energyProblem(per100g, { maxKcal: MAX_KCAL_PER_100G_ONLINE, checkMacros: true, name: displayName })) return null;

  const tags = inferTags(displayName, raw.ingredients_text);

  return {
    id: `off-${code}`,
    name: displayName,
    source: "label",
    dataset: "openfoodfacts",
    ...(brand ? { brand } : {}),
    ...(raw.ingredients_text ? { ingredients: raw.ingredients_text } : {}),
    gtinUpc: code,
    per100g,
    servings,
    ...(tags ? { tags } : {}),
  };
}

interface OffSalHit {
  nutrition_data_per?: string;
  countries_tags?: string[];
  categories_tags?: string[];
  code?: string;
  product_name?: string;
  brands?: string | string[];
  serving_size?: string;
  serving_quantity?: number | string;
  serving_quantity_unit?: string;
  quantity?: string;
  product_quantity?: number | string;
  product_quantity_unit?: string;
  ingredients_text?: string;
  nutriments?: Record<string, unknown>;
}

/** After USDA answers 429, stop asking for a while so typing stays fast. */
const USDA_COOLDOWN_MS = 60_000;
let usdaCooldownUntil = 0;

function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (err instanceof Error && err.name === "AbortError");
}

/** USDA FoodData Central name search (Foundation, Survey/FNDDS, SR Legacy and Branded) through the
 *  `usda-search` Edge Function. The function fixes the data types, page size and word matching; the app
 *  sends only the text. Anything but a clean answer (429, 5xx, timeout) rejects, like any failed source. */
async function fdcSearch(query: string, timeoutMs: number, signal?: AbortSignal): Promise<Food[]> {
  const edge = foodEdgeConfig(USDA_SEARCH_EDGE_FUNCTION);
  if (!edge) throw new Error("USDA search is not configured");
  // After USDA answers 429, stop asking for a while so typing stays fast.
  if (Date.now() < usdaCooldownUntil) throw new HttpStatusError(429);
  let payload: { status?: string; foods?: FdcSearchFood[] };
  try {
    payload = await requestJson<{ status?: string; foods?: FdcSearchFood[] }>(edge.url, {
      method: "POST",
      headers: edge.headers,
      body: { query },
      signal,
      timeoutMs,
    });
  } catch (err) {
    if (err instanceof HttpStatusError && err.status === 429) usdaCooldownUntil = Date.now() + USDA_COOLDOWN_MS;
    throw err;
  }
  if (payload?.status !== "ok" || !Array.isArray(payload.foods)) throw new Error("Unexpected USDA search payload");
  const mapped: Food[] = [];
  const seen = new Set<string>();
  for (const item of payload.foods) {
    const food = mapFdcSearchItem(item);
    if (!food || seen.has(food.id)) continue;
    seen.add(food.id);
    mapped.push(food);
  }
  return mapped;
}

/**
 * USDA FoodData Central, searched for the whole query and, when that finds
 * little, for the query's longest word. A brand is usually the longest word
 * ("kirkland" in "kirkland coconut water"), and FDC's relevance order can
 * push a brand's record past the first page for the whole phrase. The brand
 * word alone returns that brand's records in one page, and the local matcher
 * keeps the ones that carry the rest of the query.
 */
async function queryUsdaFdc(query: string, signal?: AbortSignal, onEarly?: (foods: Food[]) => void): Promise<Food[]> {
  const phrase = await fdcSearch(query, 5000, signal);
  const words = queryRetryWords(query);
  if (words.length < 2 || filterFoods(phrase, query, "all").length >= THIN_RESULTS) return phrase;
  onEarly?.(phrase);
  try {
    // The usda-search function fixes the data types and page size, so this is one more ordinary search for the brand word.
    const brandPage = brandPages.get(words[0]) ?? await fdcSearch(words[0], 8000, signal);
    if (!signal?.aborted) brandPages.set(words[0], brandPage);
    return dedupeFoods([...phrase, ...brandPage]);
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) throw err;
    return phrase;
  }
}

function normalizeSalBrand(brands?: string | string[]): string | undefined {
  if (typeof brands === "string") return brands;
  if (!Array.isArray(brands) || brands.length === 0) return undefined;
  const cleaned = brands
    .map((b) => String(b).replace(/^[a-z]{2}:/i, "").trim())
    .filter(Boolean);
  return cleaned[0];
}

async function hydrateOffProduct(
  hit: OffSalHit,
  signal?: AbortSignal,
): Promise<Food | null> {
  const code = typeof hit.code === "string" ? hit.code.trim() : "";
  if (!code) return null;
  // If Search-a-licious already returned nutriments, map directly.
  if (hit.nutriments && typeof hit.nutriments === "object") {
    const direct = mapOpenFoodFactsItem({
      code, countries_tags: hit.countries_tags, categories_tags: hit.categories_tags,
      product_name: hit.product_name,
      brands: normalizeSalBrand(hit.brands),
      ingredients_text: hit.ingredients_text,
      serving_size: hit.serving_size,
      serving_quantity: hit.serving_quantity,
      serving_quantity_unit: hit.serving_quantity_unit,
      quantity: hit.quantity,
      product_quantity: hit.product_quantity,
      product_quantity_unit: hit.product_quantity_unit,
      nutriments: hit.nutriments, nutrition_data_per: hit.nutrition_data_per,
    });
    if (direct) return direct;
  }
  const fields = "code,product_name,brands,ingredients_text,nutriments,serving_size,serving_quantity,serving_quantity_unit,quantity,product_quantity,product_quantity_unit,countries_tags,categories_tags,nutrition_data_per";
  const detail = await requestJson<{ product?: OffProduct }>(
    `${OFF_PRODUCT_URL}/${encodeURIComponent(code)}.json?fields=${fields}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
      timeoutMs: 4500,
    },
  );
  const prod = detail.product;
  if (!prod) return null;
  return mapOpenFoodFactsItem({
    ...prod,
    code: prod.code || code,
    product_name: prod.product_name || hit.product_name,
    brands: prod.brands || normalizeSalBrand(hit.brands),
    ingredients_text: prod.ingredients_text || hit.ingredients_text,
    serving_size: prod.serving_size || hit.serving_size,
    serving_quantity: prod.serving_quantity ?? hit.serving_quantity,
    serving_quantity_unit: prod.serving_quantity_unit || hit.serving_quantity_unit,
    quantity: prod.quantity || hit.quantity,
    product_quantity: prod.product_quantity ?? hit.product_quantity,
    product_quantity_unit: prod.product_quantity_unit || hit.product_quantity_unit,
  });
}

/** One Search-a-licious query, hydrated into foods. Empty when it finds nothing usable. */
async function querySearchALicious(
  query: string, maxHits: number, details: Map<string, Promise<Food | null>>,
  signal?: AbortSignal, onEarly?: (foods: Food[]) => void,
): Promise<Food[]> {
  const salParams = new URLSearchParams({
    q: query,
    page_size: "8",
    fields: "code,product_name,brands,nutriments,nutrition_data_per,serving_size,serving_quantity,serving_quantity_unit,quantity,product_quantity,product_quantity_unit,ingredients_text,countries_tags,categories_tags",
  });
  const salPayload = await requestJson<{ hits?: OffSalHit[]; products?: OffProduct[] }>(
    `${OFF_SAL_SEARCH_URL}?${salParams.toString()}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
      timeoutMs: 4500,
    },
  );

  // Support direct `products` shape if mocked in tests or returned directly.
  if (Array.isArray(salPayload.products)) {
    const direct: Food[] = [];
    const seen = new Set<string>();
    for (const item of salPayload.products) {
      const food = mapOpenFoodFactsItem(item);
      if (!food || seen.has(food.id)) continue;
      seen.add(food.id);
      direct.push(food);
    }
    if (direct.length > 0) return direct;
  }

  const hits = new Map<string, OffSalHit>();
  for (const hit of salPayload.hits ?? []) {
    const code = typeof hit.code === "string" ? hit.code.trim() : "";
    if (code && (!hits.has(code) || hit.nutriments)) hits.set(code, hit);
  }
  const selected = [...hits].slice(0, maxHits);
  const ready: Food[] = [];
  let pending = selected.length;
  // Partial responses within a page should not wait on the slowest detail.
  const settled = await Promise.allSettled(selected.map(async ([code, hit]) => {
    let request = details.get(code);
    if (!request) {
      const cached = offDetails.get(code);
      request = cached ? Promise.resolve(cached) : hydrateOffProduct(hit, signal);
      details.set(code, request);
    }
    const food = await request;
    pending--;
    if (food && !signal?.aborted) {
      offDetails.set(code, food);
      ready.push(food);
      // Batch direct hits in the same microtask. Only stream if another
      // product is actually waiting on the network.
      if (pending && ready.length === 1 && onEarly) queueMicrotask(() => {
        if (pending && !signal?.aborted) onEarly(ready.slice());
      });
    }
    return food;
  }));
  return dedupeFoods(settled.flatMap(res => res.status === "fulfilled" && res.value ? [res.value] : []));
}

const offDetails = new LruMap<Food>(128);
// The same brand page is otherwise requested for every longer phrase.
const brandPages = new LruMap<Food[]>(12);

/**
 * Every key that makes two records the same product: the record id, the USDA
 * id, the barcode (leading zeros ignored) and, for a branded record, its brand
 * with its name. A name alone is not a key: two different sizes can share one.
 */
const productKeys = new WeakMap<Food, { keys: string[]; brandName?: string; barcode?: string }>();
function dedupeKeysOf(food: Food) {
  const cached = productKeys.get(food);
  if (cached) return cached;
  const keys = [`id:${food.id}`];
  if (food.fdcId) keys.push(`fdc:${food.fdcId}`);
  const barcode = food.gtinUpc?.replace(/\D/g, "").replace(/^0+/, "");
  if (barcode) keys.push(`gtin:${barcode}`);
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const brand = food.brand && normalize(food.brand);
  const name = brand && normalize(food.name);
  const title = brand && name?.startsWith(brand + " ") ? name.slice(brand.length + 1) : name;
  const result = { keys, barcode, brandName: brand && title ? `${brand}|${title}` : undefined };
  productKeys.set(food, result);
  return result;
}

/** Prefer the first record. Distinct barcodes are stronger evidence than a
 * shared brand/title (two package sizes can have the same display name). */
function dedupeFoods(foods: readonly Food[]): Food[] {
  const out: Food[] = [];
  const seen = new Set<string>();
  const brands = new Map<string, string | undefined>();
  for (const food of foods) {
    const { keys, brandName, barcode } = dedupeKeysOf(food);
    if (keys.some(key => seen.has(key))) continue;
    if (brandName && brands.has(brandName) && (!barcode || !brands.get(brandName))) continue;
    for (const key of keys) seen.add(key);
    if (brandName) brands.set(brandName, barcode);
    out.push(food);
  }
  return out;
}

/** Hits below this from the full query trigger the per-word re-query. */
const THIN_RESULTS = 3;

/**
 * Words that label a retailer's house range rather than name a food:
 * "Kirkland Signature coconut water" is a "Kirkland" coconut water. Remote
 * indexes match every word, so keeping the label can hide the very record the
 * person means ("Kirkland Organic Coconut Water" has no "Signature").
 */
export const REMOTE_NOISE_WORDS: ReadonlySet<string> = new Set(["signature"]);

/** The query without its range-label words, or the query itself when that
 *  would leave nothing to search for. */
export function relaxedQuery(query: string): string {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const kept = words.filter((word) => !REMOTE_NOISE_WORDS.has(word.toLowerCase()));
  return kept.length > 0 && kept.length < words.length ? kept.join(" ") : words.join(" ");
}

/**
 * The most distinctive words of a query, for the per-word re-query: the
 * longest first, since a brand ("kirkland") or a specific food word is more
 * telling than filler ("water"). Short words ("of", "and", "2%") and range
 * labels ("signature") are skipped.
 */
export function queryRetryWords(query: string): string[] {
  const words = [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= 4 && !REMOTE_NOISE_WORDS.has(word)),
    ),
  ];
  return words.sort((a, b) => b.length - a.length).slice(0, 3);
}

/**
 * Open Food Facts matches every word of a query, in its own index. A product
 * whose name is worded differently, or that is missing one of the words
 * ("kirkland signature coconut water" when the record says "Kirkland Organic
 * Coconut Water"), is missed by the full phrase. When the full phrase is
 * thin, ask again without range labels, then for each leading word on its own.
 * The caller's local matcher keeps only the records that carry the query.
 */
async function queryOpenFoodFacts(query: string, signal?: AbortSignal, onEarly?: (foods: Food[]) => void): Promise<Food[]> {
  // Primary: Open Food Facts Search-a-licious (fast global index, ~10ms)
  // hydrated with official v2 product nutrition facts (CORS *).
  let primaryError: unknown = null;
  try {
    const details = new Map<string, Promise<Food | null>>();
    const mapped = await querySearchALicious(query, 6, details, signal, onEarly);
    if (mapped.length >= THIN_RESULTS || signal?.aborted) return mapped;
    const relaxed = relaxedQuery(query);
    const words = queryRetryWords(query);
    const retries = new Set(words.length >= 2 ? words : []);
    if (relaxed !== query) retries.add(relaxed);
    if (!retries.size) return mapped;
    onEarly?.(mapped);
    // The relaxed phrase and word pages are independent. A failed retry
    // must never discard the original answer.
    let arrived = mapped;
    const extra = await Promise.allSettled([...retries].map(async term => {
      const page = await querySearchALicious(term, term === relaxed ? 6 : 3, details, signal);
      if (page.length && !signal?.aborted) {
        arrived = dedupeFoods([...arrived, ...page]);
        onEarly?.(arrived);
      }
      return page;
    }));
    return dedupeFoods([...mapped, ...extra.flatMap(res => res.status === "fulfilled" ? res.value : [])]);
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    primaryError = err;
  }

  // Fallback (only when the index could not be reached): the legacy endpoint.
  // It now sometimes answers with an HTML sign-in page, which is a failure.
  const params = new URLSearchParams({
    search_terms: query,
    search_simple: "1",
    action: "process",
    json: "1",
    page_size: "12",
    fields: "code,product_name,brands,ingredients_text,nutriments,serving_size,serving_quantity,serving_quantity_unit,quantity,product_quantity,product_quantity_unit,countries_tags,categories_tags,nutrition_data_per",
  });
  try {
    const payload = await requestJson<{ products?: OffProduct[] }>(
      `${OFF_SEARCH_URL}?${params.toString()}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        signal,
        timeoutMs: 5000,
      },
    );
    const mapped: Food[] = [];
    const seen = new Set<string>();
    for (const item of payload.products ?? []) {
      const food = mapOpenFoodFactsItem(item);
      if (!food || seen.has(food.id)) continue;
      seen.add(food.id);
      mapped.push(food);
    }
    return mapped;
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    throw primaryError ?? err;
  }
}

/** Merge local and online food lists without duplicating ids or USDA FDC ids. */
export function mergeSearchFoods(local: readonly Food[], online: readonly Food[]): Food[] {
  if (online.length === 0) return dedupeFoods(local);
  // Local records come first, so a product already on the device is kept
  // over its online copy.
  return dedupeFoods([...local, ...online]);
}

interface SearchFlight {
  controller: AbortController;
  listeners: Set<(foods: Food[]) => void>;
  latest?: Food[];
  result: Promise<OnlineFoodSearchOutcome>;
}
const searches = new Map<string, SearchFlight>();

/** Live online multi-database food search with caching, abort support, and
 *  graceful offline fallback. Runs USDA FoodData Central and Open Food Facts
 *  in parallel so rate limits on one never delay branded hits from the other.
 *  `onPartial` gets what has arrived while the other source is still answering. */
export async function searchOnlineFoods(
  query: string,
  options?: { signal?: AbortSignal; onPartial?: (foods: Food[]) => void },
): Promise<OnlineFoodSearchOutcome> {
  if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const key = normalizeQueryKey(query);
  if (key.length < 2) return { foods: [], sources: [], status: "ok" };

  const cached = readSessionCache(key);
  if (cached) return cached;

  let flight = searches.get(key);
  if (!flight || flight.controller.signal.aborted) {
    const controller = new AbortController();
    const listeners = new Set<(foods: Food[]) => void>();
    const current: SearchFlight = {
      controller, listeners,
      result: runOnlineSearch(key, { signal: controller.signal, onPartial: foods => {
        if (controller.signal.aborted) return;
        current.latest = foods;
        for (const listener of listeners) listener(foods);
      } }).finally(() => {
        if (searches.get(key) === current) searches.delete(key);
      }),
    };
    searches.set(key, current);
    flight = current;
  }
  // Each subscriber may leave independently. Cancel the transport only
  // when nobody still needs this normalized query.
  const listener = (foods: Food[]) => options?.onPartial?.(foods);
  flight.listeners.add(listener);
  const leave = () => {
    if (flight.listeners.delete(listener) && !flight.listeners.size && searches.get(key) === flight) {
      flight.controller.abort();
    }
  };
  options?.signal?.addEventListener("abort", leave, { once: true });
  try {
    if (flight.latest) listener(flight.latest);
    return await raceWithAbort(flight.result, options?.signal);
  } finally {
    options?.signal?.removeEventListener("abort", leave);
    leave();
  }
}

async function runOnlineSearch(
  key: string, options: { signal: AbortSignal; onPartial: (foods: Food[]) => void },
): Promise<OnlineFoodSearchOutcome> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { foods: [], sources: [], status: "offline" };
  }
  if (typeof fetch !== "function" && !getNativeCapacitorHttp()) {
    return { foods: [], sources: [], status: "offline" };
  }

  const sources: Array<"usda" | "openfoodfacts"> = [];
  let anySucceeded = false;
  let usdaFoods: Food[] = [];
  let offFoods: Food[] = [];
  let pendingSources = 2;
  // Same GTIN from both databases: prefer OFF on mobile.
  const combined = () => dedupeFoods(webRoutingAvailable() ? [...usdaFoods, ...offFoods] : [...offFoods, ...usdaFoods]);
  let last: Food[] = [];
  const publish = () => {
    if (pendingSources === 0 || options.signal.aborted) return;
    const arrived = combined();
    if (arrived.length && (arrived.length !== last.length || arrived.some((food, i) => food !== last[i]))) {
      last = arrived;
      options.onPartial(arrived);
    }
  };
  const keepUsda = (found: Food[]) => { usdaFoods = found; publish(); };
  const keepOff = (found: Food[]) => { offFoods = found; publish(); };

  // The remote indexes match words exactly, so a typo ("kirkand cocnut") sends
  // them nothing. Correct it for the remote calls only; local ranking keeps the
  // query as typed, and its matcher already tolerates small typos.
  const catalogWords = loadedCatalogFoods();
  const words = catalogWords && canSearchImmediately(catalogWords)
    ? foodWordsOf(catalogWords) : undefined;
  const remoteQuery = correctTypos(key, words);

  const [usdaResult, offResult] = await Promise.allSettled([
    queryUsdaFdc(remoteQuery, options.signal, keepUsda).then(
      (found) => { pendingSources -= 1; keepUsda(found); return found; },
      (error: unknown) => { pendingSources -= 1; throw error; },
    ),
    queryOpenFoodFacts(remoteQuery, options.signal, keepOff).then(
      (found) => { pendingSources -= 1; keepOff(found); return found; },
      (error: unknown) => { pendingSources -= 1; throw error; },
    ),
  ]);

  if (options?.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  // A source that failed after an early answer is left out, as a whole.
  usdaFoods = [];
  offFoods = [];
  if (usdaResult.status === "fulfilled") {
    anySucceeded = true;
    if (usdaResult.value.length > 0) sources.push("usda");
    usdaFoods = usdaResult.value;
  }

  if (offResult.status === "fulfilled") {
    anySucceeded = true;
    if (offResult.value.length > 0) sources.push("openfoodfacts");
    offFoods = offResult.value;
  }

  const outcome: OnlineFoodSearchOutcome = {
    foods: combined(),
    sources,
    status: anySucceeded ? "ok" : "error",
  };
  if (outcome.foods.length > 0) writeSessionCache(key, outcome);
  else if (usdaResult.status === "fulfilled" && offResult.status === "fulfilled") memoryCache.set(key, outcome);
  return outcome;
}

export type OnlineBarcodeLookupOutcome =
  | { status: "match"; foods: Food[] }
  | { status: "not-found" }
  | { status: "unavailable" };

/** Equivalent GTIN/UPC spellings USDA FoodData Central may index under
 *  (e.g. 12-digit UPC-A, 13-digit EAN-13, or 14-digit GTIN-14). Every returned
 *  candidate still goes through strict exact-GTIN verification. */
function barcodeSearchTerms(scan: ProductBarcode): string[] {
  const gtin = scan.canonicalGtin14;
  const terms = new Set<string>([scan.searchTerm, gtin]);
  if (gtin.startsWith("00") && scan.format !== "ean8") terms.add(gtin.slice(2));
  if (gtin.startsWith("0") && scan.format !== "ean8") terms.add(gtin.slice(1));
  return [...terms];
}

/** Cap for one barcode request. Native HTTP already carries its own timeouts; a
 *  plain `fetch` has none, so a stalled connection would leave "Looking up
 *  product…" on screen for minutes. */
const BARCODE_REQUEST_TIMEOUT_MS = 6000;

/** How long the second database gets after the first one has already found the
 *  product. Both answers are shown together (the two-match picker) when they
 *  arrive close together; a straggler no longer holds the first answer back. */
export const SECOND_SOURCE_GRACE_MS = 300;

/** An abort signal that also fires after `ms`, and the cleanup that disarms it. */
function withTimeout(signal: AbortSignal | undefined, ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, ms);
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    },
  };
}

/**
 * Try each spelling of a code. The first spelling goes alone, because almost
 * every scan hits on it and that keeps the common case at one request. When it
 * comes back empty the remaining spellings run together (not one after
 * another) and the first hit wins. A failure only surfaces when nothing hit.
 */
async function firstTermHit<T>(terms: string[], attempt: (term: string) => Promise<T[]>): Promise<T[]> {
  const [first, ...rest] = terms;
  const head = await attempt(first);
  if (head.length > 0 || rest.length === 0) return head;
  return new Promise<T[]>((resolve, reject) => {
    let pending = rest.length;
    let failure: unknown;
    let failed = false;
    const settleOne = () => {
      pending -= 1;
      if (pending > 0) return;
      if (failed) reject(failure);
      else resolve([]);
    };
    for (const term of rest) {
      attempt(term).then(
        (foods) => {
          if (foods.length > 0) resolve(foods);
          else settleOne();
        },
        (error) => {
          failed = true;
          failure = error;
          settleOne();
        },
      );
    }
  });
}

export function mapMobileProduct(item: OffItem, scan: ProductBarcode): Food | null {
  if (item?.dataset !== "openfoodfacts" || !matchesProductBarcode(scan, item.gtinUpc)
    || typeof item.name !== "string" || !item.name.trim() || !item.per100g) return null;
  const per100g: NutrientRecord = {};
  for (const [key, value] of Object.entries(item.per100g)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    if (key === "polyols" || key === "sugarAlcohols" || key === "sugarAlcohol") per100g.polyols = value;
    else if (Object.hasOwn(NUTRIENT_MAP, key)) per100g[key as NutrientId] = value;
  }
  const brand = typeof item.brand === "string" ? cleanBrandText(item.brand) : undefined;
  const name = joinBrandAndTitle(brand, cleanBrandText(item.name));
  const energy = foodEnergy(item.per100g, name, item.ingredients);
  if (energy !== undefined) per100g.energy = energy;
  if (item.dose && (!item.supplement || !item.dose.values || typeof item.dose.label !== "string" ||
    !Object.entries(item.dose.values).every(([key, value]) => Object.hasOwn(NUTRIENT_MAP, key) && Number.isFinite(value) && value >= 0))) return null;
  if ((!Object.keys(per100g).length && !item.dose) ||
    energyProblem(per100g, { maxKcal: MAX_KCAL_PER_100G_ONLINE, name })) return null;
  const serving = item.supplement && item.servingSize && item.servingSize > 0
    ? { grams: item.servingSize, label: item.servingText || `${item.servingSize} ${item.servingSizeUnit}` }
    : resolveOnlineServing({ quantity: item.servingSize, unit: item.servingSizeUnit,
        gtin: item.gtinUpc, servingText: item.servingText, productName: name });
  return {
    id: `off-${item.gtinUpc}`, name, brand, gtinUpc: item.gtinUpc, source: "label", dataset: "openfoodfacts",
    ...(isLabelRegion(item.labelRegion) ? { labelRegion: item.labelRegion } : {}),
    ...(item.supplement ? { supplement: true } : {}), ...(item.dose ? { dose: item.dose } : {}),
    ingredients: item.ingredients, tags: inferTags(name, item.ingredients), per100g,
    servings: item.dose ? [] : [...(serving && isPackageServing(serving) ? [serving] : []), { label: "100 g", grams: 100 }],
  };
}

async function lookupMobileBarcode(scan: ProductBarcode, signal?: AbortSignal): Promise<OnlineBarcodeLookupOutcome> {
  const edge = foodEdgeConfig("off-barcode");
  try {
    if (edge) {
      const result = await requestJson<{ status: string; foods?: OffItem[] }>(edge.url, {
        method: "POST", headers: edge.headers, body: { code: scan.searchTerm }, signal, timeoutMs: BARCODE_REQUEST_TIMEOUT_MS,
      });
      if (result.status === "not-found") return { status: "not-found" };
      const food = result.foods?.[0] && mapMobileProduct(result.foods[0], scan);
      if (result.status === "match" && food) return { status: "match", foods: [food] };
      return { status: "unavailable" };
    }
    // Unconfigured local builds can still read the public product endpoint.
    const result = await lookupBarcodeInOpenFoodFacts(scan, signal);
    return result.foods.length ? { status: "match", foods: result.foods } : { status: "not-found" };
  } catch {
    return { status: "unavailable" };
  }
}

async function fetchOffTerm(scan: ProductBarcode, term: string, signal?: AbortSignal): Promise<Food[]> {
  const fields = "code,product_name,brands,ingredients_text,nutriments,serving_size,serving_quantity,serving_quantity_unit,quantity,product_quantity,product_quantity_unit,countries_tags,categories_tags,nutrition_data_per";
  const url = `${OFF_PRODUCT_URL}/${encodeURIComponent(term)}.json?fields=${fields}`;
  const nativeHttp = getNativeCapacitorHttp();
  let status = 0;
  let data: unknown = null;
  if (nativeHttp) {
    const resp = await raceWithAbort(
      nativeHttp({
        method: "GET",
        url,
        headers: { Accept: "application/json", "User-Agent": "Mike/1.0 (https://github.com/bootsphotography1-beep/vitamin-tracker)" },
        connectTimeout: BARCODE_REQUEST_TIMEOUT_MS,
        readTimeout: BARCODE_REQUEST_TIMEOUT_MS,
      }),
      signal,
    );
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    status = resp.status;
    // Check status BEFORE parsing JSON so a plain-text 404 doesn't throw.
    if (status === 404) return [];
    if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
    data = typeof resp.data === "string" ? JSON.parse(resp.data) : resp.data;
  } else {
    const limit = withTimeout(signal, BARCODE_REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: limit.signal,
      });
      status = res.status;
      if (status === 404) return [];
      if (!res.ok) throw new Error(`HTTP ${status}`);
      data = await res.json();
    } finally {
      limit.done();
    }
  }

  const payload = data as { status?: number; code?: string; product?: OffProduct } | null;
  if (!payload || typeof payload !== "object") throw new Error("Unexpected OFF payload");
  if (payload.status === 0 || !payload.product) return [];

  const rawProd = payload.product;
  // Require a GTIN explicitly returned by Open Food Facts — never copy the
  // scanned digits into a missing product code.
  const prodCode =
    typeof rawProd.code === "string" && rawProd.code.trim()
      ? rawProd.code.trim()
      : typeof payload.code === "string" && payload.code.trim()
        ? payload.code.trim()
        : "";
  if (!prodCode || !matchesProductBarcode(scan, prodCode)) return [];
  if (!webRoutingAvailable()) {
    const item = mapOffProduct({ ...rawProd, code: prodCode }, scan.canonicalGtin14);
    const food = item && mapMobileProduct(item, scan);
    return food ? [food] : [];
  }
  const food = mapOpenFoodFactsItem({ ...rawProd, code: prodCode });
  if (!food || !food.gtinUpc || !matchesProductBarcode(scan, food.gtinUpc)) return [];
  return [food];
}

async function lookupBarcodeInOpenFoodFacts(
  scan: ProductBarcode,
  signal?: AbortSignal,
): Promise<{ ok: boolean; foods: Food[] }> {
  // Open Food Facts folds UPC-A, EAN-13 and GTIN-14 spellings of one product
  // into a single record (checked live: the 12, 13 and 14 digit forms of the
  // same code all return it, and the 404 for an unknown code is identical for
  // every spelling), so ONE request covers them. Asking again for another
  // spelling only adds requests to a host that answers 429 to a second request
  // inside about a second, which turned a genuine "not found" into
  // "unavailable". An 8-digit code keeps its padded spellings: the fold is not
  // confirmed for those.
  const terms = barcodeSearchTerms(scan);
  const offTerms = scan.format === "ean8" ? terms : terms.slice(0, 1);
  const foods = await firstTermHit(offTerms, (term) => fetchOffTerm(scan, term, signal));
  return { ok: true, foods };
}

interface UsdaEdgeResponse {
  status?: string;
  source?: string;
  foods?: FdcSearchFood[];
}

/**
 * USDA FoodData Central branded lookup through the `usda-barcode` Edge Function. The function tries
 * every spelling of the code (12, 13 and 14 digit), reads and fills the shared cache, and answers
 * with the FoodData Central items the app already maps. Anything but a clean match or not-found
 * (429, 5xx, timeout, 401) throws, which the caller reports as "unavailable", never as "not found".
 */
async function lookupBarcodeInUsdaFdc(
  scan: ProductBarcode,
  signal?: AbortSignal,
): Promise<{ ok: boolean; foods: Food[] }> {
  const edge = foodEdgeConfig();
  if (!edge) return { ok: false, foods: [] };
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const payload = await requestJson<UsdaEdgeResponse>(edge.url, {
    method: "POST",
    headers: edge.headers,
    body: { code: scan.searchTerm },
    signal,
    timeoutMs: BARCODE_REQUEST_TIMEOUT_MS,
  });
  if (payload?.status === "not-found") return { ok: true, foods: [] };
  if (payload?.status !== "match" || !Array.isArray(payload.foods)) throw new Error("Unexpected USDA proxy payload");

  const found: Food[] = [];
  const seen = new Set<string>();
  let mappable = 0;
  for (const item of payload.foods) {
    const mapped = mapFdcSearchItem(item);
    if (!mapped) continue;
    mappable += 1;
    if (seen.has(mapped.id)) continue;
    // Defence in depth: ONLY accept exact GTIN/UPC matches, never keyword hits.
    if (!mapped.gtinUpc || !matchesProductBarcode(scan, mapped.gtinUpc)) continue;
    seen.add(mapped.id);
    found.push(mapped);
  }
  // The function said "match" but nothing in it carries nutrition the app can show. That is a bad answer,
  // not a clean "no such product": report the source as unavailable instead of a false not-found.
  if (payload.foods.length > 0 && mappable === 0) throw new Error("USDA proxy match without usable nutrition");
  return { ok: true, foods: found };
}

type SourceOutcome = { ok: true; foods: Food[] } | { ok: false };

/** Mobile sends one request to the OFF edge function. Desktop keeps its two-source race. */
export async function lookupBarcodeOnline(
  scan: ProductBarcode,
  signal?: AbortSignal,
): Promise<OnlineBarcodeLookupOutcome> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { status: "unavailable" };
  }
  if (typeof fetch !== "function" && !getNativeCapacitorHttp()) {
    return { status: "unavailable" };
  }

  if (!webRoutingAvailable()) return lookupMobileBarcode(scan, signal);

  // A child signal lets the winner cancel a straggler without touching the caller's.
  const inner = new AbortController();
  const relay = () => inner.abort();
  if (signal?.aborted) inner.abort();
  signal?.addEventListener("abort", relay, { once: true });

  const settle = (run: Promise<{ ok: boolean; foods: Food[] }>, done: string): Promise<SourceOutcome> =>
    run.then(
      (value): SourceOutcome => (value.ok ? { ok: true, foods: value.foods } : { ok: false }),
      (): SourceOutcome => ({ ok: false }),
    ).finally(() => scanMark(done));

  const outcomes: Array<SourceOutcome | undefined> = [undefined, undefined];
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  await new Promise<void>((resolve) => {
    const check = () => {
      if (outcomes.every(Boolean)) {
        resolve();
        return;
      }
      const hit = outcomes.some((o) => o?.ok && o.foods.length > 0);
      if (hit && graceTimer === undefined) graceTimer = setTimeout(resolve, SECOND_SOURCE_GRACE_MS);
    };
    const sources = [
      settle(lookupBarcodeInUsdaFdc(scan, inner.signal), "lookup:usda-done"),
      settle(lookupBarcodeInOpenFoodFacts(scan, inner.signal), "lookup:off-done"),
    ];
    sources.forEach((source, index) => {
      void source.then((outcome) => {
        outcomes[index] = outcome;
        check();
      });
    });
    // The caller aborting settles the wait too (its requests reject at once).
  });
  if (graceTimer !== undefined) clearTimeout(graceTimer);
  signal?.removeEventListener("abort", relay);
  inner.abort(); // cancels a source still in flight; a finished one is unaffected

  if (signal?.aborted) {
    return { status: "unavailable" };
  }

  const [usdaResult, offResult] = outcomes;
  const matches: Food[] = [];
  const seenIds = new Set<string>();
  for (const outcome of [usdaResult, offResult]) {
    if (!outcome?.ok) continue;
    for (const f of outcome.foods) {
      if (!seenIds.has(f.id)) {
        seenIds.add(f.id);
        matches.push(f);
      }
    }
  }

  if (matches.length > 0) {
    return { status: "match", foods: matches };
  }
  // Only report a genuine "not-found" when EVERY upstream database answered
  // cleanly with zero hits. If one returned 404 and the other errored (503/network),
  // surface "unavailable" so the user knows the lookup was incomplete.
  return usdaResult?.ok && offResult?.ok ? { status: "not-found" } : { status: "unavailable" };
}

/**
 * Prime DNS, TCP and TLS to the hosts a barcode lookup uses. Fire-and-forget;
 * every failure is ignored. The USDA source is the project's `usda-barcode` Edge
 * Function: a GET with no key is refused by the function (405) before it reads
 * the cache or spends any USDA quota, and it wakes a cold function instance as
 * well. The Open Food Facts one fetches a static file, and none of these requests
 * carry a barcode or any user data. `extraUrls` lets the caller add a host it
 * owns (the verified table).
 */
export function warmOnlineFoodSources(extraUrls: string[] = []): void {
  const desktop = webRoutingAvailable();
  const edge = foodEdgeConfig(desktop ? USDA_EDGE_FUNCTION : "off-barcode");
  const urls = [
    // A static file, not the product API: Open Food Facts throttles API calls
    // that arrive close together, and the real lookup must not be the one refused.
    ...(desktop || !edge ? ["https://world.openfoodfacts.org/robots.txt"] : []),
    ...(edge ? [edge.url] : []),
    ...extraUrls,
  ];
  const nativeHttp = getNativeCapacitorHttp();
  for (const url of urls) {
    try {
      if (nativeHttp) {
        void nativeHttp({ method: "GET", url, connectTimeout: 4000, readTimeout: 4000 }).catch(() => undefined);
      } else if (typeof fetch === "function") {
        void fetch(url, { method: "GET", mode: "no-cors", cache: "no-store" }).catch(() => undefined);
      }
    } catch {
      // Warm-up is best effort.
    }
  }
}
