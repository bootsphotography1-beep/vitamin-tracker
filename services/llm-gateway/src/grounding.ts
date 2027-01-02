/** Deterministic macro grounding: USDA FoodData Central first (Foundation and
 *  SR Legacy for whole foods, Branded for packaged), Open Food Facts for
 *  barcodes and packaged misses. Every lookup is cached in the shared
 *  `food_lookup_cache` table (no user rows), and USDA calls draw from a
 *  global hourly budget that stays under USDA's 1,000 requests per hour. */

import type { FetchLike } from "./auth";
import type { Limiter } from "./limits";
import { fdcDataTypes, foodWords, groundFromOff, lookupKey, pickFdcFood, type GroundedFood } from "./shared/macros";

export interface GroundingDeps {
  fetch: FetchLike;
  supabaseUrl: string;
  serviceKey: string;
  usdaKey: string;
  limiter: Limiter;
  usdaHourlyCap: number;
  /** Background work (cache writes) the response need not wait for. */
  defer: (work: Promise<unknown>) => void;
  now?: () => number;
}

type CachePayload = { food: GroundedFood } | { miss: true };

const HIT_TTL_MS = 30 * 24 * 3600_000;
const MISS_TTL_MS = 24 * 3600_000;
const OFF_UA = "MikeNutritionGateway/0.1 (+https://mike-beta.pages.dev)";
const FDC_SEARCH = "https://api.nal.usda.gov/fdc/v1/foods/search";
/** A slow lookup must not hold up the photo: past this it counts as a miss. */
const LOOKUP_TIMEOUT_MS = 6000;
const timed = (init: RequestInit): RequestInit => ({ ...init, signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });

async function readCache(key: string, deps: GroundingDeps): Promise<CachePayload | null> {
  if (!deps.supabaseUrl || !deps.serviceKey) return null;
  try {
    const url = `${deps.supabaseUrl}/rest/v1/food_lookup_cache?cache_key=eq.${encodeURIComponent(key)}&select=payload,expires_at&limit=1`;
    const response = await deps.fetch(url, timed({ headers: { apikey: deps.serviceKey, authorization: `Bearer ${deps.serviceKey}` }, redirect: "manual" }));
    if (!response.ok) return null;
    const rows = (await response.json()) as Array<{ payload?: CachePayload; expires_at?: string }>;
    const row = rows[0];
    if (!row?.payload || !row.expires_at || Date.parse(row.expires_at) <= (deps.now ?? Date.now)()) return null;
    return row.payload;
  } catch {
    return null;
  }
}

function writeCache(key: string, source: string, payload: CachePayload, deps: GroundingDeps): void {
  if (!deps.supabaseUrl || !deps.serviceKey) return;
  const ttl = "miss" in payload ? MISS_TTL_MS : HIT_TTL_MS;
  const expires = new Date((deps.now ?? Date.now)() + ttl).toISOString();
  deps.defer(deps.fetch(`${deps.supabaseUrl}/rest/v1/food_lookup_cache?on_conflict=cache_key`, {
    method: "POST",
    headers: {
      apikey: deps.serviceKey,
      authorization: `Bearer ${deps.serviceKey}`,
      "content-type": "application/json",
      prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({ cache_key: key, source, payload, expires_at: expires }),
    redirect: "manual",
  }).catch(() => undefined));
}

async function searchUsda(query: string, packaged: boolean, deps: GroundingDeps, scoreAs = query): Promise<GroundedFood | null | "budget"> {
  if (!deps.usdaKey) return null;
  if (!(await deps.limiter.takeUsda(deps.usdaHourlyCap))) return "budget";
  const url = `${FDC_SEARCH}?api_key=${encodeURIComponent(deps.usdaKey)}`;
  // POST with a JSON body: the GET form rejects "Survey (FNDDS)" in its comma-joined dataType list about half the time.
  const init: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, pageSize: 25, dataType: fdcDataTypes(packaged) }),
    redirect: "manual",
  };
  try {
    let response = await deps.fetch(url, timed(init));
    // A transient 5xx gets one retry from the same hourly budget.
    if (response.status >= 500 && (await deps.limiter.takeUsda(deps.usdaHourlyCap))) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      response = await deps.fetch(url, timed(init));
    }
    if (!response.ok) return null;
    const body = (await response.json()) as { foods?: unknown[] };
    return pickFdcFood(scoreAs, (body.foods ?? []) as Parameters<typeof pickFdcFood>[1]);
  } catch {
    return null;
  }
}

async function offBarcode(code: string, deps: GroundingDeps): Promise<GroundedFood | null> {
  try {
    const response = await deps.fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=code,product_name,brands,nutriments`,
      timed({ headers: { "user-agent": OFF_UA }, redirect: "manual" }),
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { status?: number; product?: Record<string, unknown> };
    return body.status === 1 && body.product ? groundFromOff({ ...body.product, code } as Parameters<typeof groundFromOff>[0]) : null;
  } catch {
    return null;
  }
}

async function offSearch(query: string, deps: GroundingDeps): Promise<GroundedFood | null> {
  try {
    const url = new URL("https://world.openfoodfacts.org/cgi/search.pl");
    url.searchParams.set("search_terms", query);
    url.searchParams.set("search_simple", "1");
    url.searchParams.set("json", "1");
    url.searchParams.set("page_size", "5");
    url.searchParams.set("fields", "code,product_name,brands,nutriments");
    const response = await deps.fetch(url.toString(), timed({ headers: { "user-agent": OFF_UA }, redirect: "manual" }));
    if (!response.ok) return null;
    const body = (await response.json()) as { products?: unknown[] };
    for (const product of body.products ?? []) {
      const grounded = groundFromOff(product as Parameters<typeof groundFromOff>[0]);
      if (grounded) return grounded;
    }
    return null;
  } catch {
    return null;
  }
}

/** Ground one food phrase to per-100 g macros, or null when no trusted record matches. */
export async function groundFood(query: string, options: { packaged?: boolean }, deps: GroundingDeps): Promise<GroundedFood | null> {
  const packaged = options.packaged === true;
  // Rename the kind when matching or calibration changes, so older cached matches are not reused. Letters and
  // hyphens only: the table's key check refuses digits here, and a refused write is silent.
  const key = lookupKey(packaged ? "usda-branded" : "usda-whole-dish", query);
  if (!key.split(":")[1]) return null;
  const cached = await readCache(key, deps);
  if (cached) return "food" in cached ? cached.food : null;
  let food = await searchUsda(query, packaged, deps);
  if (food === "budget") return null; // Never hammer USDA; the person can still search by hand.
  // USDA ranks cooking words highly ("broccoli steamed" returns steamed fish): search the food
  // words alone once, still scoring against the full query so the cooking word refines the pick.
  const core = foodWords(query);
  if (!food && !packaged && core && core !== query.toLowerCase().trim()) {
    const retry = await searchUsda(core, false, deps, query);
    if (retry === "budget") return null;
    food = retry;
  }
  // "udon noodles with chicken and vegetables" has no USDA record: the dish before "with" is
  // closer than nothing (the person still sees and can change the match).
  const head = query.toLowerCase().split(/\s+(?:with|and|in|on)\s+/)[0].trim();
  if (!food && !packaged && head && head !== query.toLowerCase().trim() && head.split(/\s+/).length >= 1) {
    const retry = await searchUsda(head, false, deps);
    if (retry === "budget") return null;
    food = retry;
  }
  // A cooked vegetable that found only a raw record ("broccoli steamed" -> "Broccoli, raw"): USDA files
  // most cooked vegetables under "cooked", so search that way once and keep a cooked record if there is one.
  const lower = query.toLowerCase();
  if (food && !packaged && core && /\braw\b/i.test(food.description) && !/\braw\b/.test(lower)
    && /\b(steamed|roasted|sauteed|grilled|baked|boiled|stir fried|stir-fried|braised|cooked)\b/.test(lower)) {
    const retry = await searchUsda(`${core} cooked`, false, deps, query);
    if (retry && retry !== "budget" && !/\braw\b/i.test(retry.description)) food = retry;
  }
  if (!food && packaged) food = await offSearch(query, deps);
  writeCache(key, food?.source ?? "usda", food ? { food } : { miss: true }, deps);
  return food;
}

/** Ground a barcode: Open Food Facts first, then USDA Branded by GTIN. */
export async function groundBarcode(code: string, deps: GroundingDeps): Promise<GroundedFood | null> {
  if (!/^\d{8,14}$/.test(code)) return null;
  const key = lookupKey("barcode", code);
  const cached = await readCache(key, deps);
  if (cached) return "food" in cached ? cached.food : null;
  let food = await offBarcode(code, deps);
  if (!food) {
    const usda = await searchUsda(code, true, deps);
    food = usda === "budget" ? null : usda;
  }
  writeCache(key, food?.source ?? "openfoodfacts", food ? { food } : { miss: true }, deps);
  return food;
}

/** Run lookups with a small concurrency limit so one plate cannot burst the USDA budget. */
export async function groundAll<T, R>(items: readonly T[], run: (item: T) => Promise<R>, concurrency = 3): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await run(items[index]);
    }
  });
  await Promise.all(workers);
  return out;
}
