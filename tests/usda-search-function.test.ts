// @vitest-environment node
import { describe, expect, it } from "vitest";
import { handleRequest, type FetchLike, type HandlerOptions } from "../supabase/functions/usda-search/index.ts";
import {
  MAX_QUERY_LENGTH,
  MAX_RESULTS,
  buildSearchBody,
  createTtlCache,
  normalizeQuery,
  searchResults,
} from "../supabase/functions/usda-search/logic.ts";
import { createRateLimiter } from "../supabase/functions/usda-barcode/logic.ts";

/* Fixtures. Every key here is an obvious fake. */
const FDC_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";
const USDA_KEY = "fake-usda-key-for-tests";
const USDA_SEARCH_KEY = "fake-usda-search-key-for-tests";
const PUBLISHABLE_KEY = "sb_publishable_test_key_000000";
const FAKE_JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVzZXItaWQifQ.ZmFrZS1zaWduYXR1cmUtZm9yLXRlc3Rz";
const NOW = Date.parse("2026-12-12T00:00:00.000Z");
const SECRET_TEXT = "zq-unique-banana-text";

const ENV = {
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
  USDA_FDC_API_KEY: USDA_KEY,
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A foundation-style item (no gtinUpc) with an extra raw field the slimmer must drop. */
function fdcItem(fdcId: number, description: string, extra: Record<string, unknown> = {}) {
  return {
    fdcId,
    description,
    dataType: "Foundation",
    foodNutrients: [{ nutrientNumber: "208", value: 52, unitName: "KCAL" }],
    foodMeasures: [],
    ...extra,
  };
}

/** A branded item carrying a gtinUpc, as a search for a common word can return. */
function brandedItem(fdcId: number, description: string) {
  return fdcItem(fdcId, description, {
    dataType: "Branded",
    brandOwner: "Example Owner",
    gtinUpc: "070847811169",
  });
}

const EMPTY = { foods: [] };

/* -------------------------------------------------------------------------- */
/* logic.ts                                                                    */
/* -------------------------------------------------------------------------- */

describe("normalizeQuery", () => {
  it("trims and collapses runs of whitespace", () => {
    expect(normalizeQuery("  beef   bacon\t\n")).toEqual({ ok: true, query: "beef bacon" });
  });

  it("replaces control characters with a space before collapsing", () => {
    expect(normalizeQuery("a\u0000b\u0007c")).toEqual({ ok: true, query: "a b c" });
    expect(normalizeQuery("oat\u007fmilk")).toEqual({ ok: true, query: "oat milk" });
  });

  it("empty, whitespace-only and missing input are 'empty'", () => {
    expect(normalizeQuery("")).toEqual({ ok: false, reason: "empty" });
    expect(normalizeQuery("   \t ")).toEqual({ ok: false, reason: "empty" });
    expect(normalizeQuery(undefined)).toEqual({ ok: false, reason: "empty" });
  });

  it("a non-string value is 'not_text'", () => {
    expect(normalizeQuery(12345)).toEqual({ ok: false, reason: "not_text" });
    expect(normalizeQuery({ text: "beef" })).toEqual({ ok: false, reason: "not_text" });
    expect(normalizeQuery(["beef", "bacon"])).toEqual({ ok: false, reason: "not_text" });
  });

  it("one character is 'too_short' (after trimming)", () => {
    expect(normalizeQuery("a")).toEqual({ ok: false, reason: "too_short" });
    expect(normalizeQuery("  a  ")).toEqual({ ok: false, reason: "too_short" });
  });

  it("101 characters is 'too_long'; 100 and 2 characters are accepted", () => {
    expect(normalizeQuery("x".repeat(101))).toEqual({ ok: false, reason: "too_long" });
    expect(normalizeQuery("x".repeat(MAX_QUERY_LENGTH))).toEqual({ ok: true, query: "x".repeat(100) });
    expect(normalizeQuery("ab")).toEqual({ ok: true, query: "ab" });
  });
});

describe("buildSearchBody", () => {
  it("fixes the data types to the four FNDDS-era sets and the page size to 25", () => {
    const body = buildSearchBody("beef");
    expect(body.dataType).toEqual(["Foundation", "Survey (FNDDS)", "SR Legacy", "Branded"]);
    expect(body.pageSize).toBe(25);
    expect(body.pageSize).toBe(MAX_RESULTS);
  });

  it("requireAllWords is true only when the query contains a space", () => {
    expect(buildSearchBody("beef bacon").requireAllWords).toBe(true);
    expect(buildSearchBody("beef").requireAllWords).toBe(false);
  });

  it("the caller can influence only the text: the body has exactly query, dataType, pageSize and requireAllWords", () => {
    expect(buildSearchBody("beef bacon")).toEqual({
      query: "beef bacon",
      dataType: ["Foundation", "Survey (FNDDS)", "SR Legacy", "Branded"],
      pageSize: 25,
      requireAllWords: true,
    });
    expect(Object.keys(buildSearchBody("oat")).sort()).toEqual(["dataType", "pageSize", "query", "requireAllWords"]);
  });
});

describe("searchResults", () => {
  it("slims every usable item, keeps Foundation and SR items without gtinUpc, and drops fields the app does not read", () => {
    const results = searchResults({
      foods: [
        fdcItem(1, "Apple, raw", { labelNutrients: { fat: { value: 0 } }, internalNote: "drop me" }),
        brandedItem(2, "Cola"),
      ],
    });
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      fdcId: 1,
      description: "Apple, raw",
      dataType: "Foundation",
      foodNutrients: [{ nutrientNumber: "208", value: 52, unitName: "KCAL" }],
      foodMeasures: [],
    });
    expect(results[0]).not.toHaveProperty("gtinUpc");
    expect(results[0]).not.toHaveProperty("labelNutrients");
    expect(results[0]).not.toHaveProperty("internalNote");
    expect(results[1]).toMatchObject({ fdcId: 2, dataType: "Branded", gtinUpc: "070847811169", brandOwner: "Example Owner" });
  });

  it("drops hollow records (no fdcId, bad fdcId, no description, non-objects)", () => {
    const results = searchResults({
      foods: [
        null,
        "not a food",
        { description: "no id" },
        { fdcId: 0, description: "zero id" },
        { fdcId: 3 },
        { fdcId: 4, description: "   " },
        fdcItem(5, "Kept"),
      ],
    });
    expect(results.map((r) => r.fdcId)).toEqual([5]);
  });

  it("dedupes by fdcId, keeping the first occurrence in USDA order", () => {
    const results = searchResults({ foods: [fdcItem(7, "First"), fdcItem(8, "Other"), fdcItem(7, "Second")] });
    expect(results.map((r) => [r.fdcId, r.description])).toEqual([
      [7, "First"],
      [8, "Other"],
    ]);
  });

  it("caps the list at 25 items", () => {
    const foods = Array.from({ length: 30 }, (_, i) => fdcItem(i + 1, `Food ${i + 1}`));
    const results = searchResults({ foods });
    expect(results).toHaveLength(25);
    expect(results[0].fdcId).toBe(1);
    expect(results[24].fdcId).toBe(25);
  });

  it.each([
    ["null", null],
    ["a string", "foods"],
    ["a number", 42],
    ["an object without foods", {}],
    ["foods that is not an array", { foods: "beef" }],
    ["foods that is an object", { foods: { 0: fdcItem(1, "x") } }],
  ])("ignores a payload that is %s", (_label, payload) => {
    expect(searchResults(payload)).toEqual([]);
  });
});

describe("createTtlCache", () => {
  it("answers a hit before expiry and misses at or after the TTL", () => {
    const cache = createTtlCache<string>(100, 10);
    cache.set("beef", "value", 0);
    expect(cache.get("beef", 0)).toBe("value");
    expect(cache.get("beef", 99)).toBe("value");
    expect(cache.get("beef", 100)).toBeUndefined();
    expect(cache.get("beef", 500)).toBeUndefined();
  });

  it("misses for a key that was never set", () => {
    const cache = createTtlCache<string>(100, 10);
    expect(cache.get("nothing", 0)).toBeUndefined();
  });

  it("evicts the oldest entry once the cache is at its maximum", () => {
    const cache = createTtlCache<string>(60_000, 2);
    cache.set("a", "A", 0);
    cache.set("b", "B", 0);
    cache.set("c", "C", 0);
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.get("b", 0)).toBe("B");
    expect(cache.get("c", 0)).toBe("C");
  });
});

/* -------------------------------------------------------------------------- */
/* handleRequest with a fake fetch                                             */
/* -------------------------------------------------------------------------- */

type UsdaReply = Response | Promise<Response>;

interface UsdaCall {
  url: string;
  init: RequestInit;
  body: Record<string, any>;
}

/** A fake network: every USDA search is routed here, answered by `usda`. Any other URL is a test bug. */
function world(usda: (term: string, call: UsdaCall) => UsdaReply) {
  const usdaCalls: UsdaCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(FDC_URL)) throw new Error(`unexpected fetch to ${url}`);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
    const call: UsdaCall = { url, init: init ?? {}, body };
    usdaCalls.push(call);
    return usda(String(body.query), call);
  };
  return { fetch, usdaCalls };
}

function searchRequest(body: unknown, headers: Record<string, string> = { apikey: PUBLISHABLE_KEY }): Request {
  return new Request("https://fn.test/usda-search", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Fresh cache, fresh limiter, a captured log, and the fake fetch. Nothing is shared between tests. */
function options(w: ReturnType<typeof world>, extra: Partial<HandlerOptions> = {}) {
  const logs: Array<{ message: string; fields: Record<string, unknown> }> = [];
  const opts: HandlerOptions & { logs: typeof logs } = {
    env: ENV,
    fetch: w.fetch,
    now: () => NOW,
    rateLimiter: createRateLimiter(1000, 60_000),
    cache: createTtlCache(10 * 60 * 1000, 200),
    log: (message: string, fields: Record<string, unknown>) => {
      logs.push({ message, fields });
    },
    logs,
    ...extra,
  };
  return opts;
}

async function search(w: ReturnType<typeof world>, query: unknown, opts = options(w)) {
  const response = await handleRequest(searchRequest({ query }), opts);
  return { response, body: (await response.json()) as Record<string, any> };
}

describe("handleRequest: happy paths", () => {
  it("returns 200 { status: ok, foods } with each food's fdcId", async () => {
    const w = world(() => json(200, { foods: [fdcItem(11, "Apple, raw"), brandedItem(22, "Cola")] }));
    const { response, body } = await search(w, "apple");
    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.foods.map((f: { fdcId: number }) => f.fdcId)).toEqual([11, 22]);
    expect(body.foods[0].description).toBe("Apple, raw");
  });

  it("sends a POST to the FDC search URL with x-api-key carrying the key, never in the URL, and the fixed body", async () => {
    const w = world(() => json(200, EMPTY));
    await search(w, "beef bacon");

    expect(w.usdaCalls).toHaveLength(1);
    const call = w.usdaCalls[0];
    expect(call.url).toBe(FDC_URL);
    expect(call.url).not.toContain(USDA_KEY);
    expect(call.init.method).toBe("POST");
    const headers = call.init.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe(USDA_KEY);
    expect(call.body).toEqual({
      query: "beef bacon",
      dataType: ["Foundation", "Survey (FNDDS)", "SR Legacy", "Branded"],
      pageSize: 25,
      requireAllWords: true,
    });
  });

  it("extra caller fields in the request are ignored: USDA still gets the fixed body", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(
      searchRequest({ query: "beef", dataType: ["Branded"], pageSize: 500, requireAllWords: false, pageNumber: 9 }),
      options(w),
    );
    expect(response.status).toBe(200);
    expect(w.usdaCalls[0].body).toEqual({
      query: "beef",
      dataType: ["Foundation", "Survey (FNDDS)", "SR Legacy", "Branded"],
      pageSize: 25,
      requireAllWords: false,
    });
  });

  it("the search key is sent when USDA_FDC_SEARCH_API_KEY is set, and USDA_FDC_API_KEY is used when it is not", async () => {
    const withSearchKey = world(() => json(200, EMPTY));
    await handleRequest(
      searchRequest({ query: "milk" }),
      options(withSearchKey, { env: { ...ENV, USDA_FDC_SEARCH_API_KEY: USDA_SEARCH_KEY } }),
    );
    expect((withSearchKey.usdaCalls[0].init.headers as Record<string, string>)["x-api-key"]).toBe(USDA_SEARCH_KEY);

    const withoutSearchKey = world(() => json(200, EMPTY));
    await handleRequest(
      searchRequest({ query: "milk" }),
      options(withoutSearchKey, { env: { ...ENV, USDA_FDC_SEARCH_API_KEY: undefined } }),
    );
    expect((withoutSearchKey.usdaCalls[0].init.headers as Record<string, string>)["x-api-key"]).toBe(USDA_KEY);
  });

  it("an empty result list is a clean 200 with foods [], and it is cached", async () => {
    const w = world(() => json(200, EMPTY));
    const opts = options(w);
    const first = await search(w, "zzqx", opts);
    expect(first.response.status).toBe(200);
    expect(first.body).toEqual({ status: "ok", foods: [] });

    const second = await search(w, "ZZQX", opts);
    expect(second.body).toEqual({ status: "ok", foods: [] });
    expect(w.usdaCalls).toHaveLength(1);
  });

  it("a clean answer is cached: a repeat with different casing and whitespace makes no USDA call", async () => {
    const w = world(() => json(200, { foods: [fdcItem(77, "Bacon, cooked")] }));
    const opts = options(w);

    const first = await search(w, "Beef Bacon", opts);
    expect(first.body.foods[0].fdcId).toBe(77);
    expect(w.usdaCalls).toHaveLength(1);

    const second = await search(w, "  beef   bacon ", opts);
    expect(second.response.status).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(w.usdaCalls).toHaveLength(1);
  });
});

describe("handleRequest: USDA failures", () => {
  it("USDA 429 -> 503 reason rate_limited with retry-after", async () => {
    const w = world(() => new Response("slow down", { status: 429 }));
    const { response, body } = await search(w, "apple");
    expect(response.status).toBe(503);
    expect(body).toEqual({ status: "unavailable", reason: "rate_limited" });
    expect(response.headers.get("retry-after")).toBe("30");
  });

  it("USDA 500 -> 503 upstream_error", async () => {
    const w = world(() => new Response("oops", { status: 500 }));
    const { response, body } = await search(w, "apple");
    expect(response.status).toBe(503);
    expect(body).toEqual({ status: "unavailable", reason: "upstream_error" });
  });

  it("an AbortError (timeout) -> 503 timeout", async () => {
    const w = world(() => Promise.reject(new DOMException("aborted", "AbortError")));
    const { response, body } = await search(w, "apple");
    expect(response.status).toBe(503);
    expect(body).toEqual({ status: "unavailable", reason: "timeout" });
  });

  it("a thrown TypeError (network) -> 503 network", async () => {
    const w = world(() => Promise.reject(new TypeError("fetch failed")));
    const { response, body } = await search(w, "apple");
    expect(response.status).toBe(503);
    expect(body).toEqual({ status: "unavailable", reason: "network" });
  });

  it.each([
    ["USDA 429", () => new Response("slow down", { status: 429 })],
    ["USDA 500", () => new Response("oops", { status: 500 })],
    ["timeout", () => Promise.reject(new DOMException("aborted", "AbortError"))],
    ["network", () => Promise.reject(new TypeError("fetch failed"))],
  ])("%s is unavailable and NOT cached: an identical second request calls USDA again", async (_label, reply) => {
    const w = world(() => reply());
    const opts = options(w);
    const first = await search(w, "apple", opts);
    const second = await search(w, "apple", opts);
    expect(first.response.status).toBe(503);
    expect(second.response.status).toBe(503);
    expect(w.usdaCalls).toHaveLength(2);
  });

  it("missing USDA key -> 503 not_configured, USDA never called", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(
      searchRequest({ query: "apple" }),
      options(w, { env: { ...ENV, USDA_FDC_API_KEY: undefined } }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: "unavailable", reason: "not_configured" });
    expect(w.usdaCalls).toHaveLength(0);
  });
});

describe("handleRequest: request handling", () => {
  it("OPTIONS -> 204 with CORS, and apikey is an allowed header", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(new Request("https://fn.test/usda-search", { method: "OPTIONS" }), options(w));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-headers")).toContain("apikey");
  });

  it("GET -> 405", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(
      new Request("https://fn.test/usda-search", { method: "GET", headers: { apikey: PUBLISHABLE_KEY } }),
      options(w),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("a missing apikey -> 401 and USDA is never called", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(
      new Request("https://fn.test/usda-search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "apple" }),
      }),
      options(w),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ status: "error", reason: "unauthorized" });
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("a wrong apikey -> 401 and USDA is never called", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(
      searchRequest({ query: "apple" }, { apikey: "sb_publishable_wrong_key_999999" }),
      options(w),
    );
    expect(response.status).toBe(401);
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("bad JSON -> 400 bad_json, USDA never called", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(searchRequest("{not json"), options(w));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "invalid", reason: "bad_json" });
    expect(w.usdaCalls).toHaveLength(0);
  });

  it.each([
    ["empty string", "", "empty"],
    ["whitespace only", "   ", "empty"],
    ["missing", undefined, "empty"],
    ["one character", "a", "too_short"],
    ["101 characters", "x".repeat(101), "too_long"],
    ["a number", 12345, "not_text"],
    ["an array", ["beef"], "not_text"],
  ])("query %s -> 400 invalid (%s), USDA never called", async (_label, query, reason) => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(searchRequest({ query }), options(w));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "invalid", reason });
    expect(w.usdaCalls).toHaveLength(0);
  });

  it("an oversized body -> 400 body_too_large, USDA never called", async () => {
    const w = world(() => json(200, EMPTY));
    const response = await handleRequest(searchRequest({ query: "apple", pad: "x".repeat(2000) }), options(w));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "invalid", reason: "body_too_large" });
    expect(w.usdaCalls).toHaveLength(0);
  });
});

describe("handleRequest: rate limiter", () => {
  it("with a limit of 2 per minute, the third distinct query is 429 rate_limited without calling USDA, and a cached query is still served", async () => {
    const w = world((term) => (term === "alpha one" ? json(200, { foods: [fdcItem(1, "Alpha")] }) : json(200, { foods: [fdcItem(2, term)] })));
    const opts = options(w, { rateLimiter: createRateLimiter(2, 60_000) });

    const first = await search(w, "alpha one", opts);
    expect(first.body.status).toBe("ok");
    const second = await search(w, "beta two", opts);
    expect(second.body.status).toBe("ok");

    const usdaBeforeThird = w.usdaCalls.length;
    const third = await search(w, "gamma three", opts);
    expect(third.response.status).toBe(429);
    expect(third.body).toEqual({ status: "unavailable", reason: "rate_limited" });
    expect(third.response.headers.get("retry-after")).toBe("30");
    expect(w.usdaCalls.length).toBe(usdaBeforeThird);

    const cached = await search(w, "Alpha   One", opts);
    expect(cached.response.status).toBe(200);
    expect(cached.body.foods[0].fdcId).toBe(1);
    expect(w.usdaCalls.length).toBe(usdaBeforeThird);
  });
});

describe("handleRequest: privacy", () => {
  it("the search text appears in no log field, even on a failed USDA call", async () => {
    const w = world(() => new Response("oops", { status: 500 }));
    const opts = options(w);
    const { body } = await search(w, SECRET_TEXT, opts);
    expect(body).toEqual({ status: "unavailable", reason: "upstream_error" });

    expect(opts.logs.length).toBeGreaterThan(0);
    for (const entry of opts.logs) {
      expect(JSON.stringify(entry)).not.toContain(SECRET_TEXT);
      expect(Object.keys(entry.fields)).toEqual(["reason"]);
    }
  });

  it("the search text is sent to USDA only as the query, and the response for a clean answer carries no log", async () => {
    const w = world(() => json(200, { foods: [fdcItem(3, "Banana")] }));
    const opts = options(w);
    const { body } = await search(w, SECRET_TEXT, opts);
    expect(body.status).toBe("ok");
    expect(w.usdaCalls[0].body.query).toBe(SECRET_TEXT);
    expect(opts.logs).toHaveLength(0);
  });

  it("the service-role key is not needed: only the publishable apikey and the USDA key are read", async () => {
    const w = world(() => json(200, { foods: [fdcItem(4, "Rice")] }));
    const response = await handleRequest(searchRequest({ query: "rice" }), options(w));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "ok", foods: [{ fdcId: 4 }] });
  });

  it("a signed-in bearer JWT is not read or forwarded: USDA gets no authorization header and the body has only the four fixed fields", async () => {
    const w = world(() => json(200, { foods: [fdcItem(5, "Oats")] }));
    const response = await handleRequest(
      searchRequest({ query: "oats" }, { apikey: PUBLISHABLE_KEY, authorization: `Bearer ${FAKE_JWT}` }),
      options(w),
    );
    expect(response.status).toBe(200);
    expect(w.usdaCalls).toHaveLength(1);

    const call = w.usdaCalls[0];
    const headers = call.init.headers as Record<string, string>;
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain("authorization");
    expect(JSON.stringify(call.init)).not.toContain(FAKE_JWT);
    expect(Object.keys(call.body).sort()).toEqual(["dataType", "pageSize", "query", "requireAllWords"]);
    expect(JSON.stringify(call.body)).not.toContain("fake-user-id");
  });

  it("a key or token never appears in the response body or the log", async () => {
    const w = world(() => new Response("slow down", { status: 429 }));
    const opts = options(w);
    const response = await handleRequest(
      searchRequest({ query: "apple" }, { apikey: PUBLISHABLE_KEY, authorization: `Bearer ${FAKE_JWT}` }),
      opts,
    );
    const text = await response.text();
    expect(text).not.toContain(USDA_KEY);
    expect(text).not.toContain(PUBLISHABLE_KEY);
    expect(text).not.toContain(FAKE_JWT);
    const logged = JSON.stringify(opts.logs);
    expect(logged).not.toContain(USDA_KEY);
    expect(logged).not.toContain(PUBLISHABLE_KEY);
    expect(logged).not.toContain(FAKE_JWT);
  });
});
