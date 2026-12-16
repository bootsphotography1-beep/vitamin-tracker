import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  VERIFIED_PRIORITY_GRACE_MS,
  clearBarcodeLookupCache,
  clearRememberedFoods,
  lookupBarcode,
  resetBarcodeLookupWarmth,
  warmBarcodeLookup,
} from "../src/lib/barcodeLookup";
import { SECOND_SOURCE_GRACE_MS } from "../src/lib/onlineFoodSearch";
import { resetScanMarks, scanMark, type ScanMark } from "../src/lib/scanPerf";
import type { CustomFood } from "../src/lib/storage";

// Behaviour of the faster scan lookup: sources are asked together, the first good
// answer is not held back by a slow one, repeat codes need no request, and a
// stalled request cannot hang the screen. No live provider calls anywhere.

const CODE = "077034085228";
const OTHER_CODE = "036000291452";
const VERIFIED_URL = "https://verified.test/rest/v1/verified_barcode_foods";

const json = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  headers: new Headers({ "content-type": "application/json" }),
  json: async () => body,
});

const offHit = (code = CODE) =>
  json({
    status: 1,
    product: {
      code,
      product_name: "Organic Rice Cakes",
      brands: "Lundberg",
      serving_size: "1 cake (17 g)",
      serving_quantity: 17,
      nutriments: { "energy-kcal_100g": 382, proteins_100g: 7.5, carbohydrates_100g: 82, fat_100g: 2.9 },
    },
  });

const USDA_PROXY_URL = "https://usda-proxy.test/functions/v1/usda-barcode";

// The `usda-barcode` Edge Function's answer: FoodData Central items, exact GTIN only.
const usdaHit = (gtin = CODE) =>
  json({
    status: "match",
    source: "usda",
    gtin: gtin.padStart(14, "0"),
    foods: [{
      fdcId: 888001,
      description: "PLAIN OATS",
      brandName: "QUAKER",
      dataType: "Branded",
      gtinUpc: gtin,
      foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 375 }],
    }],
  });

const usdaEmpty = () => json({ status: "not-found", source: "usda", gtin: CODE.padStart(14, "0") });
const offMissing = () => json({ status: 0 }, 404);

interface Call { url: string; signal?: AbortSignal; query?: string }
type Responder = (call: Call) => unknown | Promise<unknown>;

function stubFetch(respond: Responder) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as { code?: string }) : {};
    const call: Call = { url, signal: init?.signal ?? undefined, query: body.code };
    calls.push(call);
    return respond(call);
  });
  vi.stubGlobal("fetch", fetcher);
  return { calls, fetcher };
}

/** A promise the test resolves by hand; rejects when the request is aborted. */
function pendingUntilAborted(signal?: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  });
}

const isOff = (c: Call) => c.url.includes("openfoodfacts.org");
const isUsda = (c: Call) => c.url === USDA_PROXY_URL;
const isVerified = (c: Call) => c.url.includes("verified_barcode_foods");

beforeEach(() => {
  clearRememberedFoods();
  clearBarcodeLookupCache();
  resetBarcodeLookupWarmth();
  vi.unstubAllEnvs();
  vi.stubEnv("VITE_BARCODE_LOOKUP_URL", "");
  vi.stubEnv("VITE_BARCODE_VERIFIED_URL", "");
  vi.stubEnv("VITE_SUPABASE_URL", "");
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
  // USDA is reached through the project's Edge Function; the key it needs is the public one.
  vi.stubEnv("VITE_USDA_BARCODE_URL", USDA_PROXY_URL);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test_public_key");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("verified table and providers are asked together", () => {
  it("starts the provider requests while the verified request is still in flight", async () => {
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", VERIFIED_URL);
    let releaseVerified: (value: unknown) => void = () => undefined;
    const verifiedAnswer = new Promise((resolve) => { releaseVerified = resolve; });
    const { calls } = stubFetch((call) => {
      if (isVerified(call)) return verifiedAnswer;
      if (isOff(call)) return offHit();
      return usdaEmpty();
    });

    const pending = lookupBarcode(CODE);
    // The verified request has not answered, yet Open Food Facts and USDA were already called.
    await vi.waitFor(() => {
      expect(calls.some(isOff)).toBe(true);
      expect(calls.some(isUsda)).toBe(true);
    });
    expect(calls.some(isVerified)).toBe(true);

    releaseVerified(json([]));
    const result = await pending;
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.foods[0].id).toBe(`off-${CODE}`);
  });

  it("returns a verified match on its own and cancels the provider requests", async () => {
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", VERIFIED_URL);
    const { calls } = stubFetch((call) => {
      if (isVerified(call)) {
        return json([{ id: "v1", gtin_upc: CODE, name: "Verified rice cakes", per_100g: { energy: 380 }, servings: [{ label: "1 cake", grams: 17 }] }]);
      }
      return pendingUntilAborted(call.signal);
    });

    const result = await lookupBarcode(CODE);
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.foods.map((f) => f.id)).toEqual(["verified-v1"]);
    }
    await vi.waitFor(() => {
      const providerCalls = calls.filter((c) => !isVerified(c));
      expect(providerCalls.length).toBeGreaterThan(0);
      expect(providerCalls.every((c) => c.signal?.aborted)).toBe(true);
    });
  });

  it("does not let a stalled verified request hold back a provider hit past its grace window", async () => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", VERIFIED_URL);
    const { calls } = stubFetch((call) => {
      if (isVerified(call)) return pendingUntilAborted(call.signal);
      if (isOff(call)) return offHit();
      return usdaEmpty();
    });

    let done = false;
    const pending = lookupBarcode(CODE).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(VERIFIED_PRIORITY_GRACE_MS - 50);
    expect(done).toBe(false); // verified still has its short priority window
    await vi.advanceTimersByTimeAsync(100);
    const result = await pending;
    expect(result.status).toBe("match");
    expect(calls.find(isVerified)?.signal?.aborted).toBe(true);
  });

  it("gives up on a stalled verified request after its timeout and falls back to not-found", async () => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", VERIFIED_URL);
    stubFetch((call) => {
      if (isVerified(call)) return pendingUntilAborted(call.signal);
      if (isOff(call)) return offMissing();
      return usdaEmpty();
    });
    const pending = lookupBarcode(CODE);
    await vi.advanceTimersByTimeAsync(6100);
    const result = await pending;
    expect(result.status).toBe("not-found");
  });
});

describe("the first good provider answer is not held back by a slow one", () => {
  it("returns the USDA hit once the grace window passes while Open Food Facts stalls", async () => {
    vi.useFakeTimers();
    const { calls } = stubFetch((call) => (isUsda(call) ? usdaHit() : pendingUntilAborted(call.signal)));

    let done = false;
    const pending = lookupBarcode(CODE).then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(SECOND_SOURCE_GRACE_MS - 50);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    const result = await pending;
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.foods.map((f) => f.id)).toEqual(["usda-888001"]);
    expect(calls.filter(isOff).every((c) => c.signal?.aborted)).toBe(true);
  });

  it("merges both records into one product (USDA branded first, Open Food Facts as the fallback) when the second arrives inside the grace window", async () => {
    vi.useFakeTimers();
    stubFetch((call) => {
      if (isUsda(call)) return usdaHit();
      return new Promise((resolve) => setTimeout(() => resolve(offHit()), SECOND_SOURCE_GRACE_MS - 100));
    });
    const pending = lookupBarcode(CODE);
    await vi.advanceTimersByTimeAsync(SECOND_SOURCE_GRACE_MS);
    const result = await pending;
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.foods.map((f) => f.id)).toEqual(["usda-888001"]);
      expect(result.fallbacks?.map((f) => f.id)).toEqual([`off-${CODE}`]);
    }
  });

  it("returns at once when one source hits and the other fails", async () => {
    vi.useFakeTimers();
    stubFetch((call) => (isUsda(call) ? json({}, 503) : offHit()));
    const result = await lookupBarcode(CODE);
    expect(result.status).toBe("match");
  });

  it("returns not-found only when every source answered cleanly with nothing", async () => {
    stubFetch((call) => (isUsda(call) ? usdaEmpty() : offMissing()));
    expect((await lookupBarcode(CODE)).status).toBe("not-found");
    clearBarcodeLookupCache();
    stubFetch((call) => (isUsda(call) ? json({}, 503) : offMissing()));
    expect((await lookupBarcode(CODE)).status).toBe("unavailable");
  });
});

describe("USDA is asked once; the function tries the other spellings", () => {
  const usdaQueries = (calls: Call[]) => calls.filter(isUsda).map((c) => c.query);

  it("sends one USDA request with the scanned code and the public key, never an API key", async () => {
    const { calls, fetcher } = stubFetch((call) => (isOff(call) ? offMissing() : usdaHit()));
    await lookupBarcode(CODE);
    expect(usdaQueries(calls)).toEqual([CODE]);
    const usdaCall = fetcher.mock.calls.find((c) => String(c[0]) === USDA_PROXY_URL)!;
    const init = usdaCall[1] as RequestInit;
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.apikey).toBe("sb_publishable_test_public_key");
    expect(String(usdaCall[0])).not.toMatch(/api_key|nal\.usda\.gov/);
    expect(fetcher.mock.calls.every((c) => !String(c[0]).includes("api.nal.usda.gov"))).toBe(true);
  });

  it("does not ask again for the 12/13/14 digit spellings itself when USDA has nothing", async () => {
    const { calls } = stubFetch((call) => (isOff(call) ? offMissing() : usdaEmpty()));
    expect((await lookupBarcode(CODE)).status).toBe("not-found");
    expect(usdaQueries(calls)).toEqual([CODE]);
  });

  it("reports unavailable, not not-found, when the function answers 503 (USDA rate limit or outage)", async () => {
    stubFetch((call) => (isOff(call) ? offMissing() : json({ status: "unavailable", reason: "rate_limited" }, 503)));
    expect((await lookupBarcode(CODE)).status).toBe("unavailable");
  });

  it("maps a compact (bulk import) USDA row to a food with its nutrients", async () => {
    stubFetch((call) => (isOff(call) ? offMissing() : json({
      status: "match",
      source: "cache",
      gtin: CODE.padStart(14, "0"),
      foods: [{
        fdcId: 888002, description: "RICE CAKES", brandName: "LUNDBERG", dataType: "Branded", gtinUpc: CODE,
        servingSize: 17, servingSizeUnit: "g", n: { "203": 7.5, "204": 2.9, "205": 82, "208": 382 },
      }],
    })));
    const result = await lookupBarcode(CODE);
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.foods[0].id).toBe("usda-888002");
      expect(result.foods[0].per100g.energy).toBe(382);
      expect(result.foods[0].per100g.protein).toBe(7.5);
    }
  });

  it("never shows a USDA match that has no nutrition: it is unavailable, not a food and not a false not-found", async () => {
    stubFetch((call) => (isOff(call) ? offMissing() : json({
      status: "match",
      source: "cache",
      gtin: CODE.padStart(14, "0"),
      foods: [{ fdcId: 888003, description: "HOLLOW", dataType: "Branded", gtinUpc: CODE, n: {} }],
    })));
    expect((await lookupBarcode(CODE)).status).toBe("unavailable");
  });

  it("reports unavailable when Supabase is not configured, and makes no USDA request", async () => {
    vi.stubEnv("VITE_USDA_BARCODE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const { calls } = stubFetch((call) => (isOff(call) ? offMissing() : usdaEmpty()));
    expect((await lookupBarcode(CODE)).status).toBe("unavailable");
    expect(calls.some(isUsda)).toBe(false);
  });

  it("asks Open Food Facts once for a UPC/EAN code, even when it has no such product", async () => {
    const { calls } = stubFetch((call) => (isOff(call) ? offMissing() : usdaEmpty()));
    const result = await lookupBarcode(CODE);
    expect(result.status).toBe("not-found");
    expect(calls.filter(isOff)).toHaveLength(1);
  });
});

describe("repeat codes need no request", () => {
  it("answers a code already found this session without any fetch", async () => {
    const { fetcher } = stubFetch((call) => (isUsda(call) ? usdaEmpty() : offHit()));
    const first = await lookupBarcode(CODE);
    expect(first.status).toBe("match");
    const callsAfterFirst = fetcher.mock.calls.length;

    const second = await lookupBarcode(CODE);
    expect(fetcher.mock.calls.length).toBe(callsAfterFirst);
    expect(second.status).toBe("match");
    if (first.status === "match" && second.status === "match") {
      expect(second.foods.map((f) => f.id)).toEqual(first.foods.map((f) => f.id));
      expect(second.foods).not.toBe(first.foods);
    }
  });

  it("keys the cache on the code, not on how it was spelled", async () => {
    const { fetcher } = stubFetch((call) => (isUsda(call) ? usdaEmpty() : offHit()));
    await lookupBarcode(CODE);
    const before = fetcher.mock.calls.length;
    const padded = await lookupBarcode(`0${CODE}`); // same product as a 13-digit code
    expect(fetcher.mock.calls.length).toBe(before);
    expect(padded.status).toBe("match");
  });

  it("answers a repeat miss from the session without a request, and Retry (fresh) asks again", async () => {
    const miss = stubFetch((call) => (isUsda(call) ? usdaEmpty() : offMissing()));
    expect((await lookupBarcode(CODE)).status).toBe("not-found");
    const callsAfterMiss = miss.fetcher.mock.calls.length;
    expect(callsAfterMiss).toBeGreaterThan(0);
    // The same unknown product scanned again: "Barcode not found" at once, zero requests.
    expect((await lookupBarcode(CODE)).status).toBe("not-found");
    expect(miss.fetcher.mock.calls.length).toBe(callsAfterMiss);
    // "Retry lookup" always asks the databases again.
    expect((await lookupBarcode(CODE, undefined, undefined, { fresh: true })).status).toBe("not-found");
    expect(miss.fetcher.mock.calls.length).toBeGreaterThan(callsAfterMiss);
  });

  it("forgets a miss after two minutes, and never caches unavailable", async () => {
    vi.useFakeTimers();
    const miss = stubFetch((call) => (isUsda(call) ? usdaEmpty() : offMissing()));
    await lookupBarcode(CODE);
    const afterMiss = miss.fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2 * 60 * 1000 + 1);
    stubFetch((call) => (isUsda(call) ? usdaEmpty() : offHit()));
    expect((await lookupBarcode(CODE)).status).toBe("match");
    expect(afterMiss).toBeGreaterThan(0);

    clearBarcodeLookupCache();
    stubFetch(() => { throw new Error("offline"); });
    expect((await lookupBarcode(OTHER_CODE)).status).toBe("unavailable");
    stubFetch((call) => (isUsda(call) ? usdaEmpty() : offHit(OTHER_CODE)));
    expect((await lookupBarcode(OTHER_CODE)).status).toBe("match");
  });

  it("finds a custom food saved for a missed code before the miss cache", async () => {
    stubFetch((call) => (isUsda(call) ? usdaEmpty() : offMissing()));
    expect((await lookupBarcode(CODE)).status).toBe("not-found");
    const custom: CustomFood = {
      id: "custom-miss", name: "Corner shop granola", gtinUpc: CODE, servingGrams: 40, servingLabel: "1 serving",
      perServing: { energy: 180 }, createdAt: 0,
    };
    const result = await lookupBarcode(CODE, undefined, undefined, { customFoods: [custom] });
    expect(result.status).toBe("match");
    // A deleted (archived) custom food is not offered.
    const archived = await lookupBarcode(CODE, undefined, undefined, { customFoods: [{ ...custom, archived: true }] });
    expect(archived.status).toBe("not-found");
  });

  it("expires cached matches", async () => {
    vi.useFakeTimers();
    const { fetcher } = stubFetch((call) => (isUsda(call) ? usdaEmpty() : offHit()));
    await lookupBarcode(CODE);
    const afterFirst = fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(16 * 60 * 1000);
    await lookupBarcode(CODE);
    expect(fetcher.mock.calls.length).toBeGreaterThan(afterFirst);
  });

  it("still prefers the user's own custom food over a cached provider match", async () => {
    stubFetch((call) => (isUsda(call) ? usdaEmpty() : offHit()));
    await lookupBarcode(CODE);
    const custom: CustomFood = {
      id: "custom-1", name: "My rice cakes", gtinUpc: CODE, servingGrams: 20, servingLabel: "1 serving",
      perServing: { energy: 78 },
    };
    const result = await lookupBarcode(CODE, undefined, undefined, { customFoods: [custom] });
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.foods.map((f) => f.name)).toContain("My rice cakes");
  });
});

describe("a stalled request cannot hang the lookup", () => {
  it("abandons a stalled Open Food Facts request after its timeout", async () => {
    vi.useFakeTimers();
    stubFetch((call) => (isUsda(call) ? usdaEmpty() : pendingUntilAborted(call.signal)));
    const pending = lookupBarcode(CODE);
    await vi.advanceTimersByTimeAsync(6100);
    const result = await pending;
    // OFF never answered, so the lookup is incomplete: unavailable, not a false not-found.
    expect(result.status).toBe("unavailable");
  });

  it("abandons a stalled USDA request after its timeout and still returns the Open Food Facts hit", async () => {
    vi.useFakeTimers();
    stubFetch((call) => (isUsda(call) ? pendingUntilAborted(call.signal) : offHit()));
    const pending = lookupBarcode(CODE);
    await vi.advanceTimersByTimeAsync(SECOND_SOURCE_GRACE_MS + 50);
    const result = await pending;
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.foods.map((f) => f.id)).toEqual([`off-${CODE}`]);
  });

  it("resolves a cancelled lookup as unavailable right away", async () => {
    stubFetch((call) => pendingUntilAborted(call.signal));
    const controller = new AbortController();
    const pending = lookupBarcode(CODE, undefined, controller.signal);
    controller.abort();
    expect((await pending).status).toBe("unavailable");
  });
});

describe("connection warm-up", () => {
  it("opens the provider hosts without sending the barcode, and only once per interval", () => {
    const { fetcher } = stubFetch(() => json({}));
    warmBarcodeLookup();
    const urls = fetcher.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.includes("openfoodfacts.org"))).toBe(true);
    // USDA is warmed through the Supabase function host (no key, no barcode), never api.nal.usda.gov.
    expect(urls.some((u) => u === USDA_PROXY_URL)).toBe(true);
    expect(urls.every((u) => !u.includes("api.nal.usda.gov"))).toBe(true);
    expect(urls.every((u) => !u.includes(CODE))).toBe(true);
    expect(urls.every((u) => !/api_key/.test(u))).toBe(true);
    // Open Food Facts is warmed with a static file, never its throttled product API.
    expect(urls.every((u) => !u.includes("/api/v2/product"))).toBe(true);

    const count = fetcher.mock.calls.length;
    warmBarcodeLookup();
    expect(fetcher.mock.calls.length).toBe(count);
    resetBarcodeLookupWarmth();
    warmBarcodeLookup();
    expect(fetcher.mock.calls.length).toBeGreaterThan(count);
  });

  it("does nothing offline and never throws when a request fails", () => {
    vi.stubGlobal("navigator", { onLine: false });
    const { fetcher } = stubFetch(() => json({}));
    warmBarcodeLookup();
    expect(fetcher).not.toHaveBeenCalled();

    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("blocked"); }));
    expect(() => warmBarcodeLookup()).not.toThrow();
  });

  it("also opens the verified host when one is configured", () => {
    vi.stubEnv("VITE_BARCODE_VERIFIED_URL", VERIFIED_URL);
    const { fetcher } = stubFetch(() => json([]));
    warmBarcodeLookup();
    expect(fetcher.mock.calls.some((c) => String(c[0]).startsWith(VERIFIED_URL))).toBe(true);
  });
});

describe("dev-only scan timing marks", () => {
  it("records named stages and a clock, never a barcode, and makes no network request", () => {
    const { fetcher } = stubFetch(() => json({}));
    resetScanMarks();
    scanMark("ui:search-called");
    scanMark("lookup:start");
    const marks = (globalThis as { __mikeScanMarks?: ScanMark[] }).__mikeScanMarks ?? [];
    expect(marks.map((m) => m.name)).toEqual(["ui:search-called", "lookup:start"]);
    expect(marks[1].at).toBeGreaterThanOrEqual(marks[0].at);
    expect(JSON.stringify(marks)).not.toMatch(/\d{8,}/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("records a lookup's stages without leaking the code into any mark", async () => {
    stubFetch((call) => (isUsda(call) ? usdaEmpty() : offHit()));
    resetScanMarks();
    await lookupBarcode(CODE);
    const marks = (globalThis as { __mikeScanMarks?: ScanMark[] }).__mikeScanMarks ?? [];
    const names = marks.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(["lookup:start", "lookup:local-done", "lookup:off-done", "lookup:usda-done", "lookup:online-done"]));
    expect(JSON.stringify(marks)).not.toContain(CODE);
  });
});
