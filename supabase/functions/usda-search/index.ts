/** Supabase Edge Function: USDA FoodData Central food-name search for the app's food search box.
 *
 *  Sibling of `usda-barcode`: same USDA key (function secret `USDA_FDC_API_KEY`, or the optional
 *  `USDA_FDC_SEARCH_API_KEY` to give name searches their own hourly quota), same `apikey` check, same
 *  per-address rate limit idea. It needs no database and no service role: nothing is stored.
 *
 *  - Request:  POST { "query": "beef bacon" }   (2 to 100 characters)
 *  - Response: 200 { status: "ok", foods: SlimFdcItem[] }   (an empty list means no results)
 *              503 { status: "unavailable", reason }          USDA 429 / 5xx / timeout
 *              400 invalid   401 unauthorized   405   429 rate_limited
 *  - verify_jwt = false for the same reason as usda-barcode (the app uses a publishable key, not a JWT).
 *  - Privacy: no user id is sent or read, the search text is not logged and not saved. Logs carry only an
 *    outcome and a reason. USDA sees this server's address and the search text, with the project's key. */

import {
  clientKey,
  corsHeaders,
  hasPublicKey,
  json,
  searchUsda,
  type Env,
  type FetchLike,
  type UsdaAnswer,
} from "../_shared/edge.ts";
import { createRateLimiter, type RateLimiter, type SlimFdcItem } from "../usda-barcode/logic.ts";
import { buildSearchBody, createTtlCache, normalizeQuery, searchResults, type TtlCache } from "./logic.ts";

export type { Env, FetchLike };

const MAX_BODY_BYTES = 1024;
/** Searches that reach USDA per address per minute, per instance. Typing is debounced in the app. */
const SEARCHES_PER_MINUTE = 30;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

const ENV_KEYS = [
  "SUPABASE_ANON_KEY",
  "SUPABASE_PUBLISHABLE_KEYS",
  "USDA_FDC_API_KEY",
  "USDA_FDC_SEARCH_API_KEY",
  "USDA_SEARCH_ALLOWED_ORIGINS",
];

export interface HandlerOptions {
  env: Env;
  fetch?: FetchLike;
  now?: () => number;
  rateLimiter?: RateLimiter;
  cache?: TtlCache<SlimFdcItem[]>;
  log?: (message: string, fields: Record<string, unknown>) => void;
}

const sharedRateLimiter = createRateLimiter(SEARCHES_PER_MINUTE, 60_000);
const sharedCache = createTtlCache<SlimFdcItem[]>(CACHE_TTL_MS, CACHE_MAX_ENTRIES);

export async function handleRequest(request: Request, options: HandlerOptions): Promise<Response> {
  const { env } = options;
  const cors = corsHeaders(request, env, "USDA_SEARCH_ALLOWED_ORIGINS");
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return json(405, { status: "error", reason: "method_not_allowed" }, cors, { allow: "POST, OPTIONS" });
  if (!hasPublicKey(request, env)) return json(401, { status: "error", reason: "unauthorized" }, cors);

  let rawQuery: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return json(400, { status: "invalid", reason: "body_too_large" }, cors);
    rawQuery = (JSON.parse(raw) as { query?: unknown })?.query;
  } catch {
    return json(400, { status: "invalid", reason: "bad_json" }, cors);
  }
  const normalized = normalizeQuery(rawQuery);
  if (!normalized.ok) return json(400, { status: "invalid", reason: normalized.reason }, cors);

  const now = (options.now ?? Date.now)();
  const cache = options.cache ?? sharedCache;
  const cacheKey = normalized.query.toLowerCase();
  const cached = cache.get(cacheKey, now);
  if (cached) return json(200, { status: "ok", foods: cached }, cors);

  const limiter = options.rateLimiter ?? sharedRateLimiter;
  if (!limiter.allow(clientKey(request), now)) {
    return json(429, { status: "unavailable", reason: "rate_limited" }, cors, { "retry-after": "30" });
  }

  const answer: UsdaAnswer = await searchUsda(
    env,
    options.fetch ?? fetch,
    buildSearchBody(normalized.query),
    ["USDA_FDC_SEARCH_API_KEY", "USDA_FDC_API_KEY"],
  );
  if (answer.kind === "unavailable") {
    // Outcome only: never the search text.
    (options.log ?? ((message, fields) => console.log(message, JSON.stringify(fields))))("usda search unavailable", { reason: answer.reason });
    return json(503, { status: "unavailable", reason: answer.reason }, cors, { "retry-after": "30" });
  }
  const foods = searchResults(answer.payload);
  // Only a clean answer is remembered; an unavailable one never is.
  cache.set(cacheKey, foods, now);
  return json(200, { status: "ok", foods }, cors);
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
  denoServe((request: Request) => handleRequest(request, { env: denoEnv() }));
}
