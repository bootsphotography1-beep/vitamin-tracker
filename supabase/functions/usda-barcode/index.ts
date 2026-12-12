/** Supabase Edge Function: USDA FoodData Central barcode lookup behind a shared cache.
 *
 *  Why it exists: the app used to call USDA directly with a key bundled in the client (or the public
 *  DEMO_KEY, 30 lookups per hour per IP). The key now lives only here, as the function secret
 *  `USDA_FDC_API_KEY`, and every answer is cached for everyone in `public.usda_barcode_cache`.
 *
 *  - Request:  POST { "code": "070847811169" }  (8, 12, 13 or 14 digits, valid GS1 check digit)
 *  - Response: 200 { status: "match", source: "cache" | "usda", gtin, foods: SlimFdcItem[] }
 *              200 { status: "not-found", source: "cache" | "usda", gtin }
 *              503 { status: "unavailable", reason }   USDA 429 / 5xx / timeout: clean, never cached
 *              400 { status: "invalid", reason }       401 unauthorized      429 rate_limited
 *  - verify_jwt = false (supabase/config.toml). The app talks to Supabase with a publishable key
 *    (`sb_publishable_...`), which is not a JWT, so the gateway's JWT check would turn guests away.
 *    The function checks the `apikey` header against the project's public keys itself (same approach
 *    as mike-chat) and rate limits per address before it spends any USDA quota.
 *  - The cache is written with the service role, inside this function only. The table has no
 *    insert/update/delete policy for anon or authenticated.
 *  - Nothing here sees a user id, a diary entry or health data; logs carry no code and no key. */

import { resolveBarcode, type Deps, type Resolution } from "./core.ts";
import { createRateLimiter, type CacheRow, type RateLimiter } from "./logic.ts";
import {
  clientKey,
  corsHeaders as sharedCorsHeaders,
  envGet,
  hasPublicKey,
  json,
  searchUsda,
  withTimeout,
  type Env,
  type FetchLike,
} from "../_shared/edge.ts";

export type { Env, FetchLike };

const CACHE_TIMEOUT_MS = 2500;
const MAX_BODY_BYTES = 1024;
/** Upstream-bound requests (cache misses) allowed per address per minute, per isolate. */
const MISS_LIMIT_PER_MINUTE = 40;

const ENV_KEYS = [
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEYS",
  "SUPABASE_SERVICE_ROLE_KEY",
  "USDA_FDC_API_KEY",
  "USDA_BARCODE_ALLOWED_ORIGINS",
];

export interface HandlerOptions {
  env: Env;
  fetch?: FetchLike;
  now?: () => number;
  /** Background work after the response; defaults to awaiting it inline (tests) or EdgeRuntime.waitUntil. */
  schedule?: (work: Promise<unknown>) => void;
  rateLimiter?: RateLimiter;
  log?: (message: string, fields: Record<string, unknown>) => void;
}

const sharedRateLimiter = createRateLimiter(MISS_LIMIT_PER_MINUTE, 60_000);

function corsHeaders(request: Request, env: Env): Record<string, string> {
  return sharedCorsHeaders(request, env, "USDA_BARCODE_ALLOWED_ORIGINS");
}

function usdaSearcher(env: Env, fetchImpl: FetchLike): Deps["searchUsda"] {
  return (term: string) => searchUsda(env, fetchImpl, { query: term, dataType: ["Branded"], pageSize: 15 });
}

function cacheStore(env: Env, fetchImpl: FetchLike): Deps["cache"] {
  const base = envGet(env, "SUPABASE_URL");
  const serviceKey = envGet(env, "SUPABASE_SERVICE_ROLE_KEY");
  if (!base || !serviceKey) return null;
  const table = `${base.replace(/\/+$/, "")}/rest/v1/usda_barcode_cache`;
  const auth = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };
  return {
    async get(gtin: string): Promise<CacheRow | null> {
      const url = `${table}?select=gtin,foods,not_found,fetched_at,expires_at&gtin=eq.${encodeURIComponent(gtin)}&limit=1`;
      const response = await withTimeout(fetchImpl, url, { method: "GET", headers: { ...auth, accept: "application/json" } }, CACHE_TIMEOUT_MS);
      if (!response.ok) throw new Error(`cache read ${response.status}`);
      const rows = (await response.json()) as CacheRow[];
      return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    },
    async put(row: CacheRow): Promise<void> {
      const response = await withTimeout(
        fetchImpl,
        `${table}?on_conflict=gtin`,
        {
          method: "POST",
          headers: {
            ...auth,
            "content-type": "application/json",
            prefer: "resolution=merge-duplicates,return=minimal",
          },
          body: JSON.stringify([{ ...row, source: "usda" }]),
        },
        CACHE_TIMEOUT_MS,
      );
      if (!response.ok) throw new Error(`cache write ${response.status}`);
    },
  };
}

function toBody(resolution: Resolution): { status: number; body: Record<string, unknown>; headers?: Record<string, string> } {
  switch (resolution.status) {
    case "match":
      return { status: 200, body: { status: "match", source: resolution.source, gtin: resolution.gtin, foods: resolution.foods } };
    case "not-found":
      return { status: 200, body: { status: "not-found", source: resolution.source, gtin: resolution.gtin } };
    case "invalid":
      return { status: 400, body: { status: "invalid", reason: resolution.reason } };
    case "unavailable":
      return { status: 503, body: { status: "unavailable", reason: resolution.reason }, headers: { "retry-after": "30" } };
  }
}

export async function handleRequest(request: Request, options: HandlerOptions): Promise<Response> {
  const { env } = options;
  const cors = corsHeaders(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return json(405, { status: "error", reason: "method_not_allowed" }, cors, { allow: "POST, OPTIONS" });
  if (!hasPublicKey(request, env)) return json(401, { status: "error", reason: "unauthorized" }, cors);

  let code: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(400, { status: "invalid", reason: "body_too_large" }, cors);
    code = (JSON.parse(raw) as { code?: unknown })?.code;
  } catch {
    return json(400, { status: "invalid", reason: "bad_json" }, cors);
  }

  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const limiter = options.rateLimiter ?? sharedRateLimiter;
  const key = clientKey(request);
  const log = options.log ?? ((message, fields) => console.log(message, JSON.stringify(fields)));
  const pending: Promise<unknown>[] = [];
  const schedule = options.schedule ?? ((work: Promise<unknown>) => { pending.push(work); });

  const deps: Deps = {
    searchUsda: usdaSearcher(env, fetchImpl),
    cache: cacheStore(env, fetchImpl),
    now,
    schedule,
    log,
  };
  // The limit counts only requests that would spend USDA quota: a cache answer is free.
  const baseSearch = deps.searchUsda;
  let limited = false;
  deps.searchUsda = async (term) => {
    if (!limiter.allow(key, now())) {
      limited = true;
      return { kind: "unavailable", reason: "rate_limited" };
    }
    return baseSearch(term);
  };

  const resolution = await resolveBarcode(deps, code);
  const { status, body, headers } = toBody(resolution);
  if (resolution.status === "unavailable") log("usda unavailable", { reason: resolution.reason, limited });
  const response = json(limited && resolution.status === "unavailable" ? 429 : status, body, cors, headers);
  if (pending.length > 0 && !options.schedule) await Promise.allSettled(pending);
  return response;
}

/* -------------------------------------------------------------------------- */
/* Deno entry                                                                  */
/* -------------------------------------------------------------------------- */

declare const Deno:
  | {
      env?: { get(key: string): string | undefined };
      serve?: (handler: (request: Request) => Response | Promise<Response>) => unknown;
    }
  | undefined;

declare const EdgeRuntime: { waitUntil?: (work: Promise<unknown>) => void } | undefined;

function denoEnv(): Env {
  const env: Env = {};
  const api = typeof Deno !== "undefined" ? Deno?.env : undefined;
  if (!api) return env;
  for (const key of ENV_KEYS) {
    const value = api.get(key);
    if (value != null) env[key] = value;
  }
  return env;
}

const denoServe = typeof Deno !== "undefined" ? Deno?.serve : undefined;

if (denoServe) {
  denoServe((request: Request) => {
    const waitUntil = typeof EdgeRuntime !== "undefined" ? EdgeRuntime?.waitUntil : undefined;
    return handleRequest(request, {
      env: denoEnv(),
      // Write the cache after the answer is on its way; without waitUntil the write is awaited inline.
      ...(waitUntil ? { schedule: (work: Promise<unknown>) => waitUntil.call(EdgeRuntime, work) } : {}),
    });
  });
}
