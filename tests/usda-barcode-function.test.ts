// @vitest-environment node
import { describe, expect, it } from "vitest";
import { resolveBarcode, type Deps, type UsdaAnswer } from "../supabase/functions/usda-barcode/core.ts";
import { handleRequest, type FetchLike } from "../supabase/functions/usda-barcode/index.ts";
import {
  FOUND_TTL_MS,
  NOT_FOUND_TTL_MS,
  cacheRowFor,
  createRateLimiter,
  type CacheRow,
} from "../supabase/functions/usda-barcode/logic.ts";

/* Fixtures. Every key here is an obvious fake. */
const UPC_A = "070847811169";
const GTIN_14 = "00070847811169";
const EAN_13_FORM = "0070847811169";
const OTHER_UPC = "038000138416";
const BAD_CHECK = "070847811160";
const NOW = Date.parse("2026-12-12T00:00:00.000Z");

const FDC_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";
const CACHE_TABLE = "https://proj.test/rest/v1/usda_barcode_cache";
const USDA_KEY = "fake-usda-key-for-tests";
const SERVICE_KEY = "fake-service-role-for-tests";
const PUBLISHABLE_KEY = "sb_publishable_test_key_000000";

const ENV = {
  SUPABASE_URL: "https://proj.test",
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
  USDA_FDC_API_KEY: USDA_KEY,
};

const wait = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** A FoodData Central search payload with one branded item carrying `gtinUpc`. */
function hitPayload(gtinUpc: string, fdcId = 1) {
  return {
    foods: [
      {
        fdcId,
        description: "Cola",
        dataType: "Branded",
        brandOwner: "Example Owner",
        gtinUpc,
        foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }],
        foodMeasures: [],
      },
    ],
  };
}
const EMPTY = { foods: [] };

/* -------------------------------------------------------------------------- */
/* resolveBarcode with in-memory deps                                          */
/* -------------------------------------------------------------------------- */

function coreDeps(searchUsda: (term: string) => Promise<UsdaAnswer>, options: { withCache?: boolean } = {}) {
  const store = new Map<string, CacheRow>();
  const calls: string[] = [];
  const scheduled: Promise<unknown>[] = [];
  const clock = { now: NOW };
  const deps: Deps = {
    searchUsda: (term) => {
      calls.push(term);
      return searchUsda(term);
    },
    cache: options.withCache === false
      ? null
      : {
          get: async (gtin) => store.get(gtin) ?? null,
          put: async (row) => {
            store.set(row.gtin, row);
          },
        },
    now: () => clock.now,
    schedule: (work) => {
      scheduled.push(work);
    },
  };
  return { deps, store, calls, scheduled, clock };
}

const ok = (payload: unknown): UsdaAnswer => ({ kind: "ok", payload });
const unavailable = (reason: Extract<UsdaAnswer, { kind: "unavailable" }>["reason"]): UsdaAnswer => ({ kind: "unavailable", reason });

describe("resolveBarcode (core)", () => {
  it("answers from a fresh cache row without touching USDA", async () => {
    const h = coreDeps(async () => {
      throw new Error("USDA must not be called");
    });
    h.store.set(GTIN_14, cacheRowFor(GTIN_14, [{ fdcId: 1, description: "Cola", foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }], foodMeasures: [] }], NOW));

    const result = await resolveBarcode(h.deps, UPC_A);
    expect(result).toMatchObject({ status: "match", source: "cache", gtin: GTIN_14 });
    expect(h.calls).toEqual([]);
  });

  it("on a cache miss, asks USDA and writes a found row with the 30-day TTL", async () => {
    const h = coreDeps(async (term) => (term === UPC_A ? ok(hitPayload(UPC_A)) : ok(EMPTY)));

    const result = await resolveBarcode(h.deps, UPC_A);
    expect(result).toMatchObject({ status: "match", source: "usda", gtin: GTIN_14 });
    await Promise.all(h.scheduled);

    const row = h.store.get(GTIN_14);
    expect(row).toBeDefined();
    expect(row?.not_found).toBe(false);
    expect(Array.isArray(row?.foods)).toBe(true);
    expect(row?.expires_at).toBe(new Date(NOW + FOUND_TTL_MS).toISOString());
  });

  it("caches a not-found for every spelling with the 1-day TTL, answers the second scan from cache, and asks USDA again after the TTL", async () => {
    const h = coreDeps(async () => ok(EMPTY));

    const first = await resolveBarcode(h.deps, UPC_A);
    expect(first).toEqual({ status: "not-found", source: "usda", gtin: GTIN_14 });
    expect(h.calls).toEqual([UPC_A, GTIN_14, EAN_13_FORM]);
    await Promise.all(h.scheduled);

    const row = h.store.get(GTIN_14);
    expect(row?.not_found).toBe(true);
    expect(row?.foods).toBeNull();
    expect(row?.expires_at).toBe(new Date(NOW + NOT_FOUND_TTL_MS).toISOString());

    const callsBefore = h.calls.length;
    const second = await resolveBarcode(h.deps, UPC_A);
    expect(second).toEqual({ status: "not-found", source: "cache", gtin: GTIN_14 });
    expect(h.calls.length).toBe(callsBefore);

    h.clock.now = NOW + NOT_FOUND_TTL_MS;
    const third = await resolveBarcode(h.deps, UPC_A);
    expect(third).toEqual({ status: "not-found", source: "usda", gtin: GTIN_14 });
    expect(h.calls.length).toBeGreaterThan(callsBefore);
  });

  it("reports unavailable and writes nothing when USDA rate-limits", async () => {
    const h = coreDeps(async () => unavailable("rate_limited"));
    expect(await resolveBarcode(h.deps, UPC_A)).toEqual({ status: "unavailable", reason: "rate_limited" });
    await Promise.all(h.scheduled);
    expect(h.store.size).toBe(0);
    expect(h.scheduled).toHaveLength(0);
  });

  it.each([
    ["upstream_error", "upstream_error"],
    ["timeout", "timeout"],
    ["network", "network"],
    ["not_configured", "not_configured"],
  ] as const)("reports unavailable %s and writes nothing", async (reason) => {
    const h = coreDeps(async () => unavailable(reason));
    expect(await resolveBarcode(h.deps, UPC_A)).toEqual({ status: "unavailable", reason });
    expect(h.store.size).toBe(0);
    expect(h.scheduled).toHaveLength(0);
  });

  it("partial failure: scanned spelling empty and another spelling rate-limited is unavailable, not a false not-found", async () => {
    const h = coreDeps(async (term) => (term === UPC_A ? ok(EMPTY) : term === GTIN_14 ? unavailable("rate_limited") : ok(EMPTY)));

    expect(await resolveBarcode(h.deps, UPC_A)).toEqual({ status: "unavailable", reason: "rate_limited" });
    await Promise.all(h.scheduled);
    expect(h.store.size).toBe(0);
    expect(h.scheduled).toHaveLength(0);
  });

  it("runs the other spellings only after the scanned spelling came back empty", async () => {
    const head = deferred<UsdaAnswer>();
    const h = coreDeps((term) => (term === UPC_A ? head.promise : Promise.resolve(ok(EMPTY))));

    const pending = resolveBarcode(h.deps, UPC_A);
    await wait();
    expect(h.calls).toEqual([UPC_A]);

    head.resolve(ok(EMPTY));
    await pending;
    expect(h.calls).toEqual([UPC_A, GTIN_14, EAN_13_FORM]);
  });

  it("first spelling empty, second spelling hits: match", async () => {
    const h = coreDeps(async (term) => (term === GTIN_14 ? ok(hitPayload(UPC_A)) : ok(EMPTY)));
    const result = await resolveBarcode(h.deps, UPC_A);
    expect(result).toMatchObject({ status: "match", source: "usda", gtin: GTIN_14 });
    if (result.status === "match") expect(result.foods[0].fdcId).toBe(1);
  });

  it("ignores USDA records whose gtinUpc is a different code: not-found", async () => {
    const h = coreDeps(async () => ok(hitPayload(OTHER_UPC)));
    expect(await resolveBarcode(h.deps, UPC_A)).toEqual({ status: "not-found", source: "usda", gtin: GTIN_14 });
  });

  it("a cache read that throws does not break the scan: falls back to USDA", async () => {
    const h = coreDeps(async () => ok(hitPayload(UPC_A)));
    h.deps.cache = {
      get: async () => {
        throw new Error("cache down");
      },
      put: async () => {},
    };
    expect(await resolveBarcode(h.deps, UPC_A)).toMatchObject({ status: "match", source: "usda" });
  });

  it("a cache write that rejects does not break the response", async () => {
    const h = coreDeps(async () => ok(hitPayload(UPC_A)));
    h.deps.cache = {
      get: async () => null,
      put: async () => {
        throw new Error("write refused");
      },
    };
    const result = await resolveBarcode(h.deps, UPC_A);
    expect(result).toMatchObject({ status: "match", source: "usda" });
    await expect(Promise.all(h.scheduled)).resolves.toBeDefined();
  });

  it("invalid codes are rejected before any cache or USDA work", async () => {
    const h = coreDeps(async () => {
      throw new Error("USDA must not be called");
    });
    expect(await resolveBarcode(h.deps, BAD_CHECK)).toEqual({ status: "invalid", reason: "check_digit_invalid" });
    expect(h.calls).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* handleRequest with a fake fetch                                             */
/* -------------------------------------------------------------------------- */

type UsdaReply = Response | Promise<Response>;

interface UsdaCall {
  url: string;
  init: RequestInit;
  term: string;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A fake network: routes by URL. `usda` answers each USDA search by its query term. */
function world(
  usda: (term: string, call: UsdaCall) => UsdaReply,
  cache: { getStatus?: number; putStatus?: number } = {},
) {
  const usdaCalls: UsdaCall[] = [];
  const cacheGets: string[] = [];
  const cacheWrites: Array<Record<string, unknown>> = [];
  const rows = new Map<string, Record<string, unknown>>();
  const fetch: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(FDC_URL)) {
      const term = String(JSON.parse(String(init?.body ?? "{}")).query);
      const call: UsdaCall = { url, init: init ?? {}, term };
      usdaCalls.push(call);
      return usda(term, call);
    }
    if (url.startsWith(CACHE_TABLE)) {
      if ((init?.method ?? "GET") === "GET") {
        const gtin = new URL(url).searchParams.get("gtin")?.replace(/^eq\./, "") ?? "";
        cacheGets.push(gtin);
        if (cache.getStatus && cache.getStatus !== 200) return new Response("boom", { status: cache.getStatus });
        const row = rows.get(gtin);
        return json(200, row ? [row] : []);
      }
      const incoming = JSON.parse(String(init?.body)) as Array<Record<string, unknown>>;
      for (const row of incoming) {
        cacheWrites.push(row);
        rows.set(String(row.gtin), row);
      }
      if (cache.putStatus && cache.putStatus !== 200) return new Response("nope", { status: cache.putStatus });
      return new Response(null, { status: 201 });
    }
    throw new Error(`unexpected fetch to ${url}`);
  };
  return { fetch, usdaCalls, cacheGets, cacheWrites, rows };
}

function scanRequest(body: unknown, headers: Record<string, string> = { apikey: PUBLISHABLE_KEY }): Request {
  return new Request("https://fn.test/usda-barcode", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function options(w: ReturnType<typeof world>, extra: Record<string, unknown> = {}) {
  const logs: Array<{ message: string; fields: Record<string, unknown> }> = [];
  return {
    env: ENV,
    fetch: w.fetch,
    now: () => NOW,
    rateLimiter: createRateLimiter(1000, 60_000),
    log: (message: string, fields: Record<string, unknown>) => logs.push({ message, fields }),
    logs,
    ...extra,
  };
}

async function callAndRead(w: ReturnType<typeof world>, code: unknown, extra: Record<string, unknown> = {}) {
  const response = await handleRequest(scanRequest({ code }), options(w, extra) as never);
  return { response, body: (await response.json()) as Record<string, any> };
}

describe("handleRequest: happy paths", () => {
  it("cache hit: no USDA call, source cache, status match", async () => {
    const w = world(() => {
      throw new Error("USDA must not be called");
    });
    w.rows.set(GTIN_14, {
      gtin: GTIN_14,
      foods: [{ fdcId: 9, description: "Cached cola", foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }], foodMeasures: [] }],
      not_found: false,
      fetched_at: new Date(NOW).toISOString(),
      expires_at: new Date(NOW + FOUND_TTL_MS).toISOString(),
    });

    const { response, body } = await callAndRead(w, UPC_A);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: "match", source: "cache", gtin: GTIN_14 });
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("cache miss then USDA hit: source usda, the match body carries foods with fdcId, the cache row is written as source usda", async () => {
    const w = world((term) => (term === UPC_A ? json(200, hitPayload(UPC_A, 77)) : json(200, EMPTY)));

    const { response, body } = await callAndRead(w, UPC_A);
    expect(response.status).toBe(200);
    expect(body.status).toBe("match");
    expect(body.source).toBe("usda");
    expect(body.foods[0].fdcId).toBe(77);

    expect(w.cacheWrites).toHaveLength(1);
    const row = w.cacheWrites[0];
    expect(row.gtin).toBe(GTIN_14);
    expect(row.source).toBe("usda");
    expect(row.not_found).toBe(false);
    expect(Array.isArray(row.foods)).toBe(true);
    expect(row.expires_at).toBe(new Date(NOW + FOUND_TTL_MS).toISOString());
  });

  it("not-found: every spelling empty, row written with not_found true, foods null and the 1-day TTL; second call from cache; then USDA again after the TTL", async () => {
    const w = world(() => json(200, EMPTY));

    const first = await callAndRead(w, UPC_A);
    expect(first.response.status).toBe(200);
    expect(first.body).toEqual({ status: "not-found", source: "usda", gtin: GTIN_14 });
    expect(w.usdaCalls.map((c) => c.term)).toEqual([UPC_A, GTIN_14, EAN_13_FORM]);

    const row = w.cacheWrites[0];
    expect(row.not_found).toBe(true);
    expect(row.foods).toBeNull();
    expect(row.expires_at).toBe(new Date(NOW + NOT_FOUND_TTL_MS).toISOString());

    const usdaBefore = w.usdaCalls.length;
    const second = await callAndRead(w, UPC_A);
    expect(second.body).toEqual({ status: "not-found", source: "cache", gtin: GTIN_14 });
    expect(w.usdaCalls.length).toBe(usdaBefore);

    // Same stored row, but now past its TTL: a fresh handler call at a later clock asks USDA again.
    const later = await handleRequest(
      scanRequest({ code: UPC_A }),
      options(w, { now: () => NOW + NOT_FOUND_TTL_MS }) as never,
    );
    expect(await later.json()).toEqual({ status: "not-found", source: "usda", gtin: GTIN_14 });
    expect(w.usdaCalls.length).toBeGreaterThan(usdaBefore);
  });

  it("first spelling empty, second spelling hits: match, and the other spellings wait for the first", async () => {
    const head = deferred<Response>();
    const w = world((term) => {
      if (term === UPC_A) return head.promise;
      if (term === GTIN_14) return json(200, hitPayload(UPC_A, 5));
      return json(200, EMPTY);
    });

    const pending = handleRequest(scanRequest({ code: UPC_A }), options(w) as never);
    await wait();
    expect(w.usdaCalls.map((c) => c.term)).toEqual([UPC_A]);

    head.resolve(json(200, EMPTY));
    const response = await pending;
    const body = (await response.json()) as Record<string, any>;
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: "match", source: "usda" });
    expect(body.foods[0].fdcId).toBe(5);
  });

  it("USDA records whose gtinUpc is another code are ignored: not-found", async () => {
    const w = world(() => json(200, hitPayload(OTHER_UPC)));
    const { body } = await callAndRead(w, UPC_A);
    expect(body).toEqual({ status: "not-found", source: "usda", gtin: GTIN_14 });
  });

  it("a cache read that fails with a 500 does not break the scan: falls back to USDA", async () => {
    const w = world(() => json(200, hitPayload(UPC_A)), { getStatus: 500 });
    const { response, body } = await callAndRead(w, UPC_A);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: "match", source: "usda" });
  });

  it("a cache write that fails with a 500 does not break the response", async () => {
    const w = world(() => json(200, hitPayload(UPC_A)), { putStatus: 500 });
    const { response, body } = await callAndRead(w, UPC_A);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ status: "match", source: "usda" });
  });
});

describe("handleRequest: failures are never cached", () => {
  const failures: Array<[string, () => Response | Promise<Response>, string]> = [
    ["USDA 429", () => new Response("slow down", { status: 429 }), "rate_limited"],
    ["USDA 503", () => new Response("down", { status: 503 }), "upstream_error"],
    ["USDA 500", () => new Response("oops", { status: 500 }), "upstream_error"],
    [
      "timeout (abort)",
      () => Promise.reject(new DOMException("aborted", "AbortError")),
      "timeout",
    ],
    ["thrown network error", () => Promise.reject(new TypeError("fetch failed")), "network"],
  ];

  it.each(failures)("%s -> 503 unavailable (%s), nothing written", async (_label, reply, reason) => {
    const w = world(() => reply());
    const { response, body } = await callAndRead(w, UPC_A);
    expect(response.status).toBe(503);
    expect(body).toEqual({ status: "unavailable", reason });
    expect(response.headers.get("retry-after")).toBe("30");
    expect(w.cacheWrites).toHaveLength(0);
  });

  it("missing USDA_FDC_API_KEY -> unavailable not_configured, nothing written, USDA never called", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(
      scanRequest({ code: UPC_A }),
      options(w, { env: { ...ENV, USDA_FDC_API_KEY: undefined } }) as never,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "unavailable", reason: "not_configured" });
    expect(w.usdaCalls).toHaveLength(0);
    expect(w.cacheWrites).toHaveLength(0);
  });

  it("partial failure through the handler: scanned spelling empty, second spelling 429 -> 503 and nothing cached", async () => {
    const w = world((term) => {
      if (term === UPC_A) return json(200, EMPTY);
      if (term === GTIN_14) return new Response("slow down", { status: 429 });
      return json(200, EMPTY);
    });
    const { response, body } = await callAndRead(w, UPC_A);
    expect(response.status).toBe(503);
    expect(body).toEqual({ status: "unavailable", reason: "rate_limited" });
    expect(w.cacheWrites).toHaveLength(0);
  });
});

describe("handleRequest: request handling", () => {
  it("OPTIONS -> 204 with CORS, and apikey is an allowed header", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(new Request("https://fn.test/usda-barcode", { method: "OPTIONS" }), options(w) as never);
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-headers")).toContain("apikey");
  });

  it("GET -> 405", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(
      new Request("https://fn.test/usda-barcode", { method: "GET", headers: { apikey: PUBLISHABLE_KEY } }),
      options(w) as never,
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it("a missing apikey -> 401 and USDA is never called", async () => {
    const w = world(() => json(200, hitPayload(UPC_A)));
    const response = await handleRequest(
      new Request("https://fn.test/usda-barcode", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: UPC_A }),
      }),
      options(w) as never,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ status: "error", reason: "unauthorized" });
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("a wrong apikey -> 401 and USDA is never called", async () => {
    const w = world(() => json(200, hitPayload(UPC_A)));
    const response = await handleRequest(scanRequest({ code: UPC_A }, { apikey: "sb_publishable_wrong_key_999999" }), options(w) as never);
    expect(response.status).toBe(401);
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("the correct publishable apikey is accepted", async () => {
    const w = world((term) => (term === UPC_A ? json(200, hitPayload(UPC_A)) : json(200, EMPTY)));
    const response = await handleRequest(scanRequest({ code: UPC_A }, { apikey: PUBLISHABLE_KEY }), options(w) as never);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { status: string }).status).toBe("match");
  });

  it("bad JSON -> 400 bad_json", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(scanRequest("{not json"), options(w) as never);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "invalid", reason: "bad_json" });
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("an invalid GTIN -> 400 invalid, USDA never called", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(scanRequest({ code: BAD_CHECK }), options(w) as never);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { status: string; reason: string };
    expect(body).toEqual({ status: "invalid", reason: "check_digit_invalid" });
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("an oversized body -> 400 body_too_large", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(scanRequest({ code: UPC_A, pad: "x".repeat(2000) }), options(w) as never);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "invalid", reason: "body_too_large" });
    expect(w.usdaCalls).toHaveLength(0);
  });
});

describe("handleRequest: secrets stay where they belong", () => {
  it("sends the USDA key in x-api-key, never in the URL, and the key never appears in a response or log", async () => {
    const w = world((term) => (term === UPC_A ? json(200, hitPayload(UPC_A)) : json(200, EMPTY)));
    const { response, body } = await callAndRead(w, UPC_A);
    const text = JSON.stringify(body);

    expect(w.usdaCalls.length).toBeGreaterThan(0);
    for (const call of w.usdaCalls) {
      expect(call.url).toBe(FDC_URL);
      expect(call.url).not.toContain(USDA_KEY);
      const headers = call.init.headers as Record<string, string>;
      expect(headers["x-api-key"]).toBe(USDA_KEY);
    }
    expect(text).not.toContain(USDA_KEY);
    expect(text).not.toContain(SERVICE_KEY);
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("the service-role key goes only to the cache URL, never to USDA", async () => {
    const w = world((term) => (term === UPC_A ? json(200, hitPayload(UPC_A)) : json(200, EMPTY)));
    const { body } = await callAndRead(w, UPC_A);
    expect(body.status).toBe("match");

    for (const call of w.usdaCalls) {
      expect(JSON.stringify(call.init)).not.toContain(SERVICE_KEY);
      expect(call.url).not.toContain(SERVICE_KEY);
    }
    // Sanity: the service role really is used on the cache side.
    expect(w.cacheWrites).toHaveLength(1);
  });

  it("the key values never reach the function log", async () => {
    const w = world(() => new Response("slow down", { status: 429 }));
    const opts = options(w);
    await handleRequest(scanRequest({ code: UPC_A }), opts as never);
    expect(opts.logs.length).toBeGreaterThan(0);
    const logged = JSON.stringify(opts.logs);
    expect(logged).not.toContain(USDA_KEY);
    expect(logged).not.toContain(SERVICE_KEY);
    expect(logged).not.toContain(PUBLISHABLE_KEY);
  });
});

describe("handleRequest: rate limiter", () => {
  it("with a limit of 2 per minute, the third upstream-bound request is 429 rate_limited without calling USDA, and a cache hit is still served", async () => {
    const usdaTerms: string[] = [];
    const w = world((term) => {
      usdaTerms.push(term);
      if (term === UPC_A) return json(200, hitPayload(UPC_A, 1));
      if (term === OTHER_UPC) return json(200, hitPayload(OTHER_UPC, 2));
      return json(200, EMPTY);
    });
    const limiter = createRateLimiter(2, 60_000);
    const opts = options(w, { rateLimiter: limiter });

    const first = await handleRequest(scanRequest({ code: UPC_A }), opts as never);
    expect(((await first.json()) as { status: string }).status).toBe("match");

    const second = await handleRequest(scanRequest({ code: OTHER_UPC }), opts as never);
    expect(((await second.json()) as { status: string }).status).toBe("match");

    const usdaBeforeThird = usdaTerms.length;
    const third = await handleRequest(scanRequest({ code: "021130163502" }), opts as never);
    expect(third.status).toBe(429);
    expect(await third.json()).toEqual({ status: "unavailable", reason: "rate_limited" });
    expect(usdaTerms.length).toBe(usdaBeforeThird);

    // A cache hit costs no quota, so it is served even with the limiter exhausted.
    const cached = await handleRequest(scanRequest({ code: UPC_A }), opts as never);
    expect(cached.status).toBe(200);
    expect(await cached.json()).toMatchObject({ status: "match", source: "cache" });
    expect(usdaTerms.length).toBe(usdaBeforeThird);
  });
});
