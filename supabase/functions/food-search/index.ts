/** food-search: a thin, key-holding proxy for USDA FoodData Central keyword
 *  search, so the app's bundle never carries a USDA API key.
 *
 *  - POST { query, dataType?, pageSize? } -> { foods: [...] } (FDC's own
 *    records, unchanged; the app maps them).
 *  - The USDA key is the `USDA_API_KEY` function secret. Without it the route
 *    answers 503 `usda_not_configured` and the app falls back to searching
 *    USDA directly, so nothing breaks while the secret is unset.
 *  - Only FDC's /foods/search is reachable, with validated, bounded input.
 *  - Callers must present the project's public (anon / publishable) key.
 *  - Search text is forwarded to USDA only. It is never logged, stored or
 *    sent to analytics, and no request metadata is kept beyond a per-IP
 *    counter held in memory for rate limiting. */

export type Env = Record<string, string | undefined>;
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface HandlerOptions {
  env: Env;
  fetch?: FetchLike;
}

const FDC_SEARCH_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";
const ALLOWED_DATA_TYPES = new Set(["Foundation", "Survey (FNDDS)", "SR Legacy", "Branded"]);
const MAX_QUERY_LENGTH = 100;
const MAX_PAGE_SIZE = 200;
const UPSTREAM_TIMEOUT_MS = 9000;
const RATE_LIMIT = 90;
const RATE_WINDOW_MS = 60_000;
const MAX_BUCKETS = 5000;

const rateBuckets = new Map<string, number[]>();

export function resetFoodSearchRateLimiter(): void {
  rateBuckets.clear();
}

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Max-Age": "86400",
};

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS, ...extra },
  });
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const left = enc.encode(a);
  const right = enc.encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

function publicKeys(env: Env): string[] {
  const keys: string[] = [];
  const published = env.SUPABASE_PUBLISHABLE_KEYS;
  if (published) {
    try {
      const key: unknown = JSON.parse(published)?.default;
      if (typeof key === "string" && key.startsWith("sb_publishable_")) keys.push(key);
    } catch {
      // The legacy anon key below still works.
    }
  }
  const anon = env.SUPABASE_ANON_KEY;
  if (anon && !keys.includes(anon)) keys.push(anon);
  return keys;
}

function presentedKey(request: Request): string {
  const apikey = request.headers.get("apikey")?.trim();
  if (apikey) return apikey;
  const auth = request.headers.get("authorization")?.trim() ?? "";
  return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
}

function clientIp(request: Request): string {
  const raw =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0] ??
    "anonymous";
  return raw.trim().slice(0, 64) || "anonymous";
}

function withinRateLimit(request: Request, now = Date.now()): boolean {
  const key = clientIp(request);
  const recent = (rateBuckets.get(key) ?? []).filter((ts) => ts > now - RATE_WINDOW_MS);
  if (recent.length >= RATE_LIMIT) {
    rateBuckets.set(key, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(key, recent);
  if (rateBuckets.size > MAX_BUCKETS) {
    for (const [bucket, stamps] of rateBuckets) {
      if (stamps.every((ts) => ts <= now - RATE_WINDOW_MS)) rateBuckets.delete(bucket);
      if (rateBuckets.size <= MAX_BUCKETS) break;
    }
  }
  return true;
}

export interface FoodSearchRequest {
  query: string;
  dataType: string[];
  pageSize: number;
}

/** Validate and bound the request body. Returns null for anything unusable. */
export function normalizeFoodSearchRequest(raw: unknown): FoodSearchRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Record<string, unknown>;
  const query = typeof body.query === "string" ? body.query.replace(/\s+/g, " ").trim() : "";
  if (query.length < 2 || query.length > MAX_QUERY_LENGTH) return null;
  const requested = Array.isArray(body.dataType) ? body.dataType : [];
  const dataType = [...new Set(requested.filter((t): t is string => typeof t === "string" && ALLOWED_DATA_TYPES.has(t)))];
  const size = typeof body.pageSize === "number" && Number.isFinite(body.pageSize) ? Math.floor(body.pageSize) : 25;
  return {
    query,
    dataType: dataType.length > 0 ? dataType : [...ALLOWED_DATA_TYPES],
    pageSize: Math.min(MAX_PAGE_SIZE, Math.max(1, size)),
  };
}

export async function handleRequest(request: Request, options: HandlerOptions): Promise<Response> {
  const { env } = options;
  const doFetch = options.fetch ?? fetch;

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });

  const keys = publicKeys(env);
  const presented = presentedKey(request);
  if (keys.length > 0 && !keys.some((expected) => timingSafeEqualStrings(presented, expected))) {
    return json(401, { error: "unauthorized" });
  }
  const usdaKey = env.USDA_API_KEY?.trim();
  if (!usdaKey) return json(503, { error: "usda_not_configured" });
  if (!withinRateLimit(request)) return json(429, { error: "rate_limited" }, { "Retry-After": "30" });

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return json(400, { error: "invalid_json" });
  }
  const search = normalizeFoodSearchRequest(parsed);
  if (!search) return json(400, { error: "invalid_request" });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await doFetch(`${FDC_SEARCH_URL}?api_key=${encodeURIComponent(usdaKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        query: search.query,
        dataType: search.dataType,
        pageSize: search.pageSize,
        requireAllWords: false,
      }),
      signal: controller.signal,
    });
    if (upstream.status === 429) return json(429, { error: "usda_rate_limited" }, { "Retry-After": "30" });
    if (!upstream.ok) return json(502, { error: "usda_unavailable" });
    const payload = (await upstream.json()) as { foods?: unknown };
    return json(200, { foods: Array.isArray(payload.foods) ? payload.foods : [] });
  } catch {
    return json(504, { error: "usda_timeout" });
  } finally {
    clearTimeout(timer);
  }
}

/* Deno entry point */

declare const Deno:
  | {
      env?: { get(key: string): string | undefined };
      serve?: (handler: (request: Request) => Response | Promise<Response>) => unknown;
    }
  | undefined;

function denoEnv(): Env {
  const env: Env = {};
  const api = typeof Deno !== "undefined" ? Deno?.env : undefined;
  if (!api) return env;
  for (const key of ["USDA_API_KEY", "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS"]) {
    const value = api.get(key);
    if (value != null) env[key] = value;
  }
  return env;
}

const denoServe = typeof Deno !== "undefined" ? Deno?.serve : undefined;
if (denoServe) denoServe((request: Request) => handleRequest(request, { env: denoEnv() }));
