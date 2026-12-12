/** The decision flow of the usda-barcode function with every effect injected (cache, USDA, clock,
 *  background work), so it runs under vitest without Deno, a database or the network.
 *
 *  cache -> USDA -> write-back, with these rules:
 *    - a fresh cache row (found or not found) answers without touching USDA;
 *    - USDA answers are cached only when USDA answered cleanly (2xx). A 429, a 5xx, a timeout or a
 *      network error is "unavailable" and is NEVER written, so one bad minute cannot become a
 *      30-day (or 1-day) false "not found";
 *    - a not-found is cached with the shorter TTL. */

import {
  cacheRowFor,
  decideCache,
  exactMatches,
  normalizeCode,
  searchSpellings,
  type CacheRow,
  type SlimFdcItem,
} from "./logic.ts";

export type UsdaUnavailableReason = "rate_limited" | "timeout" | "upstream_error" | "network" | "not_configured";

export type UsdaAnswer =
  | { kind: "ok"; payload: unknown }
  | { kind: "unavailable"; reason: UsdaUnavailableReason };

export interface Deps {
  /** One FoodData Central branded search for a single spelling of the code. Never throws. */
  searchUsda(term: string): Promise<UsdaAnswer>;
  /** Null when no service role is configured: the function then works without a cache. */
  cache: {
    get(gtin: string): Promise<CacheRow | null>;
    put(row: CacheRow): Promise<void>;
  } | null;
  now(): number;
  /** Run background work after the response is sent (EdgeRuntime.waitUntil on Supabase). */
  schedule(work: Promise<unknown>): void;
  log?(message: string, fields: Record<string, unknown>): void;
}

export type Resolution =
  | { status: "match"; source: "cache" | "usda"; gtin: string; foods: SlimFdcItem[] }
  | { status: "not-found"; source: "cache" | "usda"; gtin: string }
  | { status: "invalid"; reason: string }
  | { status: "unavailable"; reason: UsdaUnavailableReason };

interface UpstreamResult {
  hits: SlimFdcItem[];
  /** Some spelling failed (not merely came back empty). */
  failure: UsdaUnavailableReason | null;
}

/** Mirror of the app's old client-side order: the scanned spelling alone first (almost every scan hits on
 *  it), then, only when that was empty, the other spellings together; the first hit wins. */
async function askUsda(deps: Deps, gtin14: string, terms: string[]): Promise<UpstreamResult> {
  const [first, ...rest] = terms;
  const head = await deps.searchUsda(first);
  if (head.kind === "unavailable") return { hits: [], failure: head.reason };
  const headHits = exactMatches(gtin14, head.payload);
  if (headHits.length > 0 || rest.length === 0) return { hits: headHits, failure: null };

  return new Promise<UpstreamResult>((resolve) => {
    let pending = rest.length;
    let failure: UsdaUnavailableReason | null = null;
    let done = false;
    for (const term of rest) {
      void deps.searchUsda(term).then((answer) => {
        if (done) return;
        pending -= 1;
        if (answer.kind === "unavailable") failure = answer.reason;
        else {
          const hits = exactMatches(gtin14, answer.payload);
          if (hits.length > 0) {
            done = true;
            resolve({ hits, failure: null });
            return;
          }
        }
        if (pending === 0) resolve({ hits: [], failure });
      });
    }
  });
}

export async function resolveBarcode(deps: Deps, rawCode: unknown): Promise<Resolution> {
  const code = normalizeCode(rawCode);
  if (!code.ok) return { status: "invalid", reason: code.reason };
  const { gtin14 } = code;

  if (deps.cache) {
    try {
      const decision = decideCache(await deps.cache.get(gtin14), deps.now());
      if (decision.kind === "hit") return { status: "match", source: "cache", gtin: gtin14, foods: decision.foods };
      if (decision.kind === "negative-hit") return { status: "not-found", source: "cache", gtin: gtin14 };
    } catch {
      // A broken cache must never break a scan: fall through to USDA.
      deps.log?.("cache read failed", { gtinLength: gtin14.length });
    }
  }

  const upstream = await askUsda(deps, gtin14, searchSpellings(code));

  if (upstream.hits.length > 0) {
    writeBack(deps, cacheRowFor(gtin14, upstream.hits, deps.now()));
    return { status: "match", source: "usda", gtin: gtin14, foods: upstream.hits };
  }
  // No hit. Only a clean "nothing there" from EVERY spelling is a not-found; any failure is "unavailable"
  // and is not written, so it is retried on the next scan.
  if (upstream.failure) return { status: "unavailable", reason: upstream.failure };

  writeBack(deps, cacheRowFor(gtin14, [], deps.now()));
  return { status: "not-found", source: "usda", gtin: gtin14 };
}

function writeBack(deps: Deps, row: CacheRow): void {
  const cache = deps.cache;
  if (!cache) return;
  deps.schedule(
    cache.put(row).catch(() => {
      deps.log?.("cache write failed", { notFound: row.not_found });
    }),
  );
}
