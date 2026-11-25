import type { ExclusionTag, Food, FoodDataset, NutrientRecord, Serving } from "../data/foodTypes";
import type { NutrientId } from "../data/nutrients";
import { inferFoodExclusionTags } from "./allergens";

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

const FDC_SEARCH_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";
const OFF_SAL_SEARCH_URL = "https://search.openfoodfacts.org/search";
const OFF_PRODUCT_URL = "https://world.openfoodfacts.org/api/v2/product";
const OFF_SEARCH_URL = "https://world.openfoodfacts.org/cgi/search.pl";
const SESSION_CACHE_PREFIX = "mike:online-food-search:v2:";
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
    const resp = await nativeHttp({
      method: options.method,
      url,
      headers: options.headers,
      ...(options.body !== undefined ? { data: options.body } : {}),
      connectTimeout: options.timeoutMs ?? 6000,
      readTimeout: options.timeoutMs ?? 6000,
    });
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`HTTP ${resp.status}`);
    }
    if (typeof resp.data === "string") {
      return JSON.parse(resp.data) as T;
    }
    return resp.data as T;
  }

  const res = await fetch(url, {
    method: options.method,
    headers: options.headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    signal: options.signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const contentType = res.headers?.get?.("content-type") ?? "application/json";
  if (contentType && !contentType.includes("json")) {
    throw new Error("Non-JSON response");
  }
  return (await res.json()) as T;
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
}

interface OffProduct {
  code?: string;
  product_name?: string;
  brands?: string;
  ingredients_text?: string;
  serving_size?: string;
  serving_quantity?: number | string;
  nutriments?: Record<string, unknown>;
}

export interface OnlineFoodSearchOutcome {
  foods: Food[];
  sources: Array<"usda" | "openfoodfacts">;
  status: "ok" | "offline" | "error";
}

const memoryCache = new Map<string, OnlineFoodSearchOutcome>();

function configuredFdcApiKey(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const fromVite = env?.VITE_USDA_FDC_API_KEY?.trim();
  if (fromVite) return fromVite;
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromProc = proc?.env?.VITE_USDA_FDC_API_KEY?.trim();
  return fromProc || "DEMO_KEY";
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
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  memoryCache.set(key, value);
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(`${SESSION_CACHE_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // Private browsing or quota full: in-memory cache still holds the entry.
  }
}

export function clearOnlineSearchCache(): void {
  memoryCache.clear();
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
  if (dataset === "branded" && brand && !displayName.toLowerCase().includes(brand.toLowerCase())) {
    displayName = `${brand} ${displayName}`;
  }

  const per100g: NutrientRecord = {};
  for (const n of raw.foodNutrients ?? []) {
    if (typeof n.value !== "number" || !Number.isFinite(n.value) || n.value < 0) continue;
    const key = n.nutrientNumber ? FDC_NUTRIENT_NUMBER_MAP[String(n.nutrientNumber)] : undefined;
    if (!key) continue;
    const unit = (n.unitName ?? "").toUpperCase();
    // Skip kJ energy rows — we track kcal (number 208) only.
    if (key === "energy" && unit === "KJ") continue;
    // Vitamin D in IU → mcg (1 mcg = 40 IU).
    let val = n.value;
    if (key === "vitaminD" && unit === "IU") val = val / 40;
    // Only fill energy once (preferring 208 over Atwater 957/958).
    if (key === "energy" && per100g.energy !== undefined && String(n.nutrientNumber) !== "208") continue;
    per100g[key] = roundNutrient(val);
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

  const servings: Serving[] = [];
  if (
    typeof raw.servingSize === "number" &&
    Number.isFinite(raw.servingSize) &&
    raw.servingSize > 0
  ) {
    const unit = (raw.servingSizeUnit ?? "g").toLowerCase();
    // Accept gram or ml-equivalent servings (1 ml ≈ 1 g only for standard drinks/liquids).
    if (unit === "g" || unit === "grm" || unit === "ml" || unit === "mlt") {
      const labelText = raw.householdServingFullText?.trim()
        ? cleanBrandText(raw.householdServingFullText)
        : "1 serving";
      servings.push({ label: `${labelText} (${Math.round(raw.servingSize)} g)`, grams: roundNutrient(raw.servingSize) });
    }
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
  const rawName = typeof raw.product_name === "string" ? raw.product_name.trim() : "";
  if (!code || !rawName) return null;
  const nut = raw.nutriments;
  if (!nut || typeof nut !== "object") return null;

  const per100g: NutrientRecord = {};
  const kcal = readNum(nut, "energy-kcal_100g");
  if (kcal !== undefined) per100g.energy = roundNutrient(kcal);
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

  if (per100g.energy === undefined && per100g.protein === undefined && per100g.carbohydrates === undefined) {
    return null;
  }

  const brand = typeof raw.brands === "string" && raw.brands.trim()
    ? cleanBrandText(raw.brands.split(",")[0])
    : undefined;
  let displayName = cleanBrandText(rawName);
  if (brand && !displayName.toLowerCase().includes(brand.toLowerCase())) {
    displayName = `${brand} ${displayName}`;
  }

  const servings: Serving[] = [];
  const qty = typeof raw.serving_quantity === "number"
    ? raw.serving_quantity
    : typeof raw.serving_quantity === "string"
      ? Number(raw.serving_quantity)
      : NaN;
  if (Number.isFinite(qty) && qty > 0 && qty <= 2000) {
    const label = raw.serving_size?.trim() ? raw.serving_size.trim() : `1 serving (${Math.round(qty)} g)`;
    servings.push({ label, grams: roundNutrient(qty) });
  }
  servings.push({ label: "100 g", grams: 100 });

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
  code?: string;
  product_name?: string;
  brands?: string | string[];
  serving_size?: string;
  serving_quantity?: number | string;
  ingredients_text?: string;
  nutriments?: Record<string, unknown>;
}

async function queryUsdaFdc(query: string, signal?: AbortSignal): Promise<Food[]> {
  const apiKey = configuredFdcApiKey();
  const payload = await requestJson<{ foods?: FdcSearchFood[] }>(
    `${FDC_SEARCH_URL}?api_key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: {
        query,
        dataType: ["Foundation", "Survey (FNDDS)", "SR Legacy", "Branded"],
        pageSize: 25,
        requireAllWords: query.trim().includes(" "),
      },
      signal,
      timeoutMs: 5000,
    },
  );
  const mapped: Food[] = [];
  const seen = new Set<string>();
  for (const item of payload.foods ?? []) {
    const food = mapFdcSearchItem(item);
    if (!food || seen.has(food.id)) continue;
    seen.add(food.id);
    mapped.push(food);
  }
  return mapped;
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
      code,
      product_name: hit.product_name,
      brands: normalizeSalBrand(hit.brands),
      ingredients_text: hit.ingredients_text,
      serving_size: hit.serving_size,
      serving_quantity: hit.serving_quantity,
      nutriments: hit.nutriments,
    });
    if (direct) return direct;
  }
  const fields = "code,product_name,brands,ingredients_text,nutriments,serving_size,serving_quantity";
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
  });
}

async function queryOpenFoodFacts(query: string, signal?: AbortSignal): Promise<Food[]> {
  // Primary: Open Food Facts Search-a-licious (fast global index, ~10ms)
  // hydrated with official v2 product nutrition facts (CORS *).
  try {
    const salParams = new URLSearchParams({
      q: query,
      page_size: "8",
      fields: "code,product_name,brands,serving_size,serving_quantity,ingredients_text",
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

    const hits = (salPayload.hits ?? []).filter((h) => typeof h.code === "string" && h.code.trim().length > 0).slice(0, 6);
    if (hits.length > 0) {
      const settled = await Promise.allSettled(hits.map((h) => hydrateOffProduct(h, signal)));
      const mapped: Food[] = [];
      const seen = new Set<string>();
      const seenNames = new Set<string>();
      for (const res of settled) {
        if (res.status !== "fulfilled" || !res.value) continue;
        const food = res.value;
        const nameKey = food.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        if (seen.has(food.id) || (nameKey && seenNames.has(nameKey))) continue;
        seen.add(food.id);
        if (nameKey) seenNames.add(nameKey);
        mapped.push(food);
      }
      if (mapped.length > 0) return mapped;
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw err;
    }
    // Fall through to legacy OFF search endpoint below.
  }

  // Fallback: legacy Open Food Facts search endpoint.
  const params = new URLSearchParams({
    search_terms: query,
    search_simple: "1",
    action: "process",
    json: "1",
    page_size: "12",
    fields: "code,product_name,brands,ingredients_text,nutriments,serving_size,serving_quantity",
  });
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
}

/** Merge local and online food lists without duplicating ids or USDA FDC ids. */
export function mergeSearchFoods(local: readonly Food[], online: readonly Food[]): Food[] {
  if (online.length === 0) return [...local];
  const seenIds = new Set<string>();
  const seenFdc = new Set<number>();
  const out: Food[] = [];
  for (const food of local) {
    seenIds.add(food.id);
    if (food.fdcId) seenFdc.add(food.fdcId);
    out.push(food);
  }
  for (const food of online) {
    if (seenIds.has(food.id)) continue;
    if (food.fdcId && seenFdc.has(food.fdcId)) continue;
    seenIds.add(food.id);
    if (food.fdcId) seenFdc.add(food.fdcId);
    out.push(food);
  }
  return out;
}

/** Live online multi-database food search with caching, abort support, and
 *  graceful offline fallback. Runs USDA FoodData Central and Open Food Facts
 *  in parallel so rate limits on one never delay branded hits from the other. */
export async function searchOnlineFoods(
  query: string,
  options?: { signal?: AbortSignal },
): Promise<OnlineFoodSearchOutcome> {
  const key = normalizeQueryKey(query);
  if (key.length < 2) return { foods: [], sources: [], status: "ok" };

  const cached = readSessionCache(key);
  if (cached) return cached;

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { foods: [], sources: [], status: "offline" };
  }
  if (typeof fetch !== "function" && !getNativeCapacitorHttp()) {
    return { foods: [], sources: [], status: "offline" };
  }

  const foods: Food[] = [];
  const sources: Array<"usda" | "openfoodfacts"> = [];
  let anySucceeded = false;

  const [usdaResult, offResult] = await Promise.allSettled([
    queryUsdaFdc(key, options?.signal),
    queryOpenFoodFacts(key, options?.signal),
  ]);

  if (options?.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  if (usdaResult.status === "fulfilled") {
    anySucceeded = true;
    if (usdaResult.value.length > 0) {
      sources.push("usda");
      foods.push(...usdaResult.value);
    }
  }

  if (offResult.status === "fulfilled") {
    anySucceeded = true;
    if (offResult.value.length > 0) {
      sources.push("openfoodfacts");
      for (const item of offResult.value) {
        if (!foods.some((f) => f.id === item.id)) foods.push(item);
      }
    }
  }

  const outcome: OnlineFoodSearchOutcome = {
    foods,
    sources,
    status: anySucceeded ? "ok" : "error",
  };
  if (anySucceeded && foods.length > 0) writeSessionCache(key, outcome);
  return outcome;
}
