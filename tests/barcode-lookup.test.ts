import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// CLIENT BARCODE LOOKUP CONTRACT TESTS — no live provider calls. The remote
// fixtures below are shaped like the REAL USDA /foods/search response consumed
// by the server route; the client only ever sees the route's JSON contract.

import {
  lookupBarcode,
  rememberBarcodeFood,
  getRememberedFood,
  reloadRememberedFoods,
  clearRememberedFoods,
  clearBarcodeLookupCache,
  type BarcodeResult,
} from "../src/lib/barcodeLookup";
import { getFoodResolver } from "../src/lib/foods";
import { BRANDED_FOODS } from "../src/data/brandedFoods";
import type { Food } from "../src/data/foodTypes";

const URL = "http://localhost:8787/barcode";

function remoteFetchedFood(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "usda-888888",
    fdcId: 888888,
    name: "LOOKUP PRODUCT",
    source: "usda",
    dataset: "branded",
    gtinUpc: "021130163502",
    brandOwner: "Test owner",
    per100g: { energy: 120, protein: 5, iron: 0 },
    servings: [{ label: "1 serving (100 g)", grams: 100 }],
    ...overrides,
  };
}

function fakeFetch(body: unknown, status = 200): typeof fetch {
  const route = vi.fn(async () => ({
    ok: status < 400,
    status,
    json: async () => body,
  }));
  // The shared verified-store lookup (Supabase) runs before the route when a developer's
  // local .env configures it, and that value is baked into the app module's import.meta.env
  // where stubEnv cannot reach it. Answer it with an empty table and keep it out of the
  // recorded calls, so these specs see exactly the route contract they assert.
  const fetcher = (async (input: string | URL, init?: RequestInit) => {
    if (String(input).includes("/verified_barcode_foods")) {
      return { ok: true, status: 200, json: async () => [] };
    }
    return route(input as never, init as never);
  }) as unknown as typeof fetch;
  Object.defineProperty(fetcher, "mock", { get: () => route.mock });
  return fetcher;
}

const USDA_PROXY = "https://usda-proxy.test/functions/v1/usda-barcode";
const usdaNotFound = { status: "not-found", source: "usda", gtin: "00077034085228" };

/** USDA answers come from the project's Edge Function; point the app at a fake one. */
function useUsdaProxy(): void {
  vi.stubEnv("VITE_USDA_BARCODE_URL", USDA_PROXY);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test_public_key");
}

function configure(): void {
  vi.stubEnv("VITE_BARCODE_LOOKUP_URL", URL);
}

beforeEach(() => {
  clearRememberedFoods();
  clearBarcodeLookupCache();
  vi.unstubAllEnvs();
  // The verified-store lookup reads its endpoint (an explicit URL, or the Supabase URL
  // plus key) at call time; blank what the process environment can supply. A value from
  // a local .env is handled in fakeFetch.
  vi.stubEnv("VITE_BARCODE_VERIFIED_URL", "");
  vi.stubEnv("VITE_SUPABASE_URL", "");
  useUsdaProxy();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("lookupBarcode — bundled offline sample needs no write", () => {
  it("matches 021130163502 from the bundled USDA branded catalogue offline", async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("must not fetch"); }));
    const result = await lookupBarcode("021130163502");
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.foods.map((f) => f.id)).toContain("usda-2378255");
      expect(result.foods[0].gtinUpc).toBe("021130163502");
    }
    expect(getRememberedFood("usda-2378255")).toBeUndefined();
  });
});

describe("lookupBarcode — local validation", () => {
  it("rejects a bad check digit without any network call", async () => {
    const fetchMock = vi.fn(() => { throw new Error("must not fetch"); });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("021130163503");
    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.reason).toBe("check_digit_invalid");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-digits and unsupported lengths", async () => {
    expect((await lookupBarcode("12345A")).status).toBe("invalid");
    expect((await lookupBarcode("1234567890")).status).toBe("invalid");
  });

  it("reports an ambiguous 8-digit code as invalid rather than guessing EAN-8", async () => {
    const result = await lookupBarcode("96385074");
    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.reason).toBe("ambiguous_format");
  });
});

describe("lookupBarcode — status contract", () => {
  it("falls back to direct Open Food Facts & USDA FDC lookup when no proxy URL is configured", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("openfoodfacts.org")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({
            status: 1,
            product: {
              code: "077034085228",
              product_name: "Organic Rice Cakes",
              brands: "Lundberg",
              serving_size: "1 cake (17 g)",
              serving_quantity: 17,
              nutriments: {
                "energy-kcal_100g": 382,
                proteins_100g: 7.5,
                carbohydrates_100g: 82,
                fat_100g: 2.9,
              },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => usdaNotFound,
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.foods[0].id).toBe("off-077034085228");
      expect(result.foods[0].name).toContain("Organic Rice Cakes");
    }
  });

  it("returns unavailable when no proxy URL is configured and direct providers fail", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("unavailable");
  });

  it("returns not-found when no proxy URL is configured and both direct providers report no match", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("openfoodfacts.org")) {
        return { ok: false, status: 404, json: async () => ({ status: 0 }) };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => usdaNotFound,
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("not-found");
  });

  it("returns unavailable (not not-found) when Open Food Facts 404s and USDA FDC returns 503", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("openfoodfacts.org")) {
        return { ok: false, status: 404, json: async () => ({ status: 0 }) };
      }
      return { ok: false, status: 503, json: async () => ({ error: "overloaded" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("unavailable");
  });

  it("never accepts an Open Food Facts payload whose product carries no GTIN code", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("openfoodfacts.org")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 1,
            product: {
              product_name: "Unverified Mystery Item",
              nutriments: { "energy-kcal_100g": 200 },
            },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => usdaNotFound,
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("not-found");
  });

  it("sends one USDA request through the Edge Function and accepts a 12-digit FDC record for a 13-digit scan", async () => {
    const usdaBodies: Array<{ code?: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("openfoodfacts.org")) {
        return { ok: false, status: 404, json: async () => ({ status: 0 }) };
      }
      expect(url).toBe(USDA_PROXY);
      usdaBodies.push(JSON.parse(String(init?.body)) as { code?: string });
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({
          status: "match",
          source: "cache",
          gtin: "00077034085228",
          foods: [{
            fdcId: 888001,
            description: "PLAIN OATS",
            brandName: "QUAKER",
            dataType: "Branded",
            gtinUpc: "077034085228",
            foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 375 }],
          }],
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("0077034085228");
    expect(result.status).toBe("match");
    // The function tries the 12/13/14 digit spellings; the app asks once with the scanned code.
    expect(usdaBodies).toEqual([{ code: "0077034085228" }]);
  });

  it("ignores a USDA record whose GTIN is a different product", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      if (String(input).includes("openfoodfacts.org")) return { ok: false, status: 404, json: async () => ({ status: 0 }) };
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({
          status: "match",
          source: "usda",
          foods: [{ fdcId: 1, description: "OTHER", dataType: "Branded", gtinUpc: "070847811169", foodNutrients: [{ nutrientNumber: "208", value: 100 }] }],
        }),
      };
    }));
    expect((await lookupBarcode("077034085228")).status).toBe("not-found");
  });

  it("handles plain-text 404 and immediate AbortSignal on native CapacitorHttp", async () => {
    // A local verified-store endpoint may be configured before native lookup runs.
    vi.stubGlobal("fetch", fakeFetch([]));
    const nativePromise = vi.fn(async (_plugin: string, _method: string, opts: { url: string }) => {
      if (opts.url.includes("openfoodfacts.org")) {
        return { status: 404, data: "Not Found" };
      }
      return { status: 200, data: usdaNotFound };
    });
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise });
    const notFound = await lookupBarcode("077034085228");
    expect(notFound.status).toBe("not-found");
    expect(nativePromise).toHaveBeenCalled();

    // Verify abort settles immediately even when nativePromise hangs. The miss above is remembered for the
    // session, so forget it to reach the network again.
    clearBarcodeLookupCache();
    const hanging = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, nativePromise: hanging });
    const controller = new AbortController();
    const pending = lookupBarcode("077034085228", undefined, controller.signal);
    await vi.waitFor(() => expect(hanging).toHaveBeenCalled());
    controller.abort();
    const aborted = await pending;
    expect(aborted.status).toBe("unavailable");
  });

  it("returns unavailable when offline (distinct from not-found)", async () => {
    configure();
    vi.stubGlobal("navigator", { onLine: false });
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("unavailable");
  });

  it("returns a genuine not-found from the server, not unavailable", async () => {
    configure();
    vi.stubGlobal("fetch", fakeFetch({ status: "not-found" }));
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("not-found");
  });

  it("returns match with explicit choices and exact-match verification", async () => {
    configure();
    const remote = remoteFetchedFood({ gtinUpc: "0036000291452" });
    vi.stubGlobal("fetch", fakeFetch({ status: "match", foods: [remote] }));
    const result: BarcodeResult = await lookupBarcode("0036000291452");
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.foods).toHaveLength(1);
      expect(result.foods[0].gtinUpc).toBe("0036000291452"); // leading zeros kept
    }
  });

  it("never accepts a server food whose gtinUpc does not match the scan", async () => {
    configure();
    vi.stubGlobal("fetch", fakeFetch({
      status: "match",
      foods: [remoteFetchedFood({ id: "wrong", gtinUpc: "077034085228" })],
    }));
    const result = await lookupBarcode("036000291452");
    expect(result.status).toBe("not-found");
  });

  it("preserves leading zeros in the code sent to the server", async () => {
    configure();
    const fetchMock = fakeFetch({ status: "not-found" });
    vi.stubGlobal("fetch", fetchMock);
    await lookupBarcode("0036000291452");
    const called = vi.mocked(fetchMock).mock.calls[0][0] as string;
    expect(called).toContain("code=0036000291452");
  });
});

describe("lookupBarcode — live UPC-E expansion (GS1 release 26.0 Table 5-7)", () => {
  it("sends the expanded UPC-A to the server and accepts a canonical UPC-A match", async () => {
    configure();
    const fetchMock = fakeFetch({ status: "match", foods: [remoteFetchedFood({ gtinUpc: "012345000058" })] });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("01234558", "upc_e");
    expect(result.status).toBe("match");
    const called = vi.mocked(fetchMock).mock.calls[0][0] as string;
    expect(called).toContain("code=012345000058");
    // The expanded term is a 12-digit UPC-A, so no format override is needed.
    expect(called).not.toContain("format=");
  });

  it("rejects a UPC-E with a bad check digit locally without a network call", async () => {
    const fetchMock = vi.fn(() => { throw new Error("must not fetch"); });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("01234559", "upc_e");
    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.reason).toBe("upc_e_check_digit_invalid");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("lookupBarcode — explicit EAN-8 provider matching", () => {
  it("sends format=ean8 and accepts an exact eight-digit provider value", async () => {
    configure();
    const fetchMock = fakeFetch({ status: "match", foods: [remoteFetchedFood({ gtinUpc: "96385074" })] });
    vi.stubGlobal("fetch", fetchMock);
    const result = await lookupBarcode("96385074", "ean8");
    expect(result.status).toBe("match");
    const called = vi.mocked(fetchMock).mock.calls[0][0] as string;
    expect(called).toContain("code=96385074");
    expect(called).toContain("format=ean8");
  });

  it("accepts a zero-padded GTIN-14 provider value for an EAN-8 scan", async () => {
    configure();
    vi.stubGlobal("fetch", fakeFetch({ status: "match", foods: [remoteFetchedFood({ gtinUpc: "00000096385074" })] }));
    expect((await lookupBarcode("96385074", "ean8")).status).toBe("match");
  });

  it("rejects a different eight-digit provider value", async () => {
    configure();
    vi.stubGlobal("fetch", fakeFetch({ status: "match", foods: [remoteFetchedFood({ gtinUpc: "01234558" })] }));
    expect((await lookupBarcode("96385074", "ean8")).status).toBe("not-found");
  });
});

describe("lookupBarcode — explicit connectivity failures", () => {
  it("maps a rejected fetch to unavailable", async () => {
    configure();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect((await lookupBarcode("077034085228")).status).toBe("unavailable");
  });

  it("maps HTTP 503 and 500 to unavailable", async () => {
    configure();
    for (const status of [503, 500]) {
      vi.stubGlobal("fetch", fakeFetch({ status: "unavailable", message: "down" }, status));
      expect((await lookupBarcode("077034085228")).status).toBe("unavailable");
    }
  });

  it("maps an HTTP 400 invalid response to invalid", async () => {
    configure();
    vi.stubGlobal("fetch", fakeFetch({ status: "invalid", reason: "check_digit_invalid", message: "bad" }, 400));
    const result = await lookupBarcode("077034085228");
    expect(result.status).toBe("invalid");
    if (result.status === "invalid") expect(result.reason).toBe("check_digit_invalid");
  });

  it("maps an unreadable success body to unavailable", async () => {
    configure();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => { throw new Error("bad json"); } })) as unknown as typeof fetch);
    expect((await lookupBarcode("077034085228")).status).toBe("unavailable");
  });
});

describe("rememberBarcodeFood — durable cache and getFoodResolver", () => {
  const scanned: Food = {
    id: "usda-888888",
    fdcId: 888888,
    name: "SCANNED FOOD",
    source: "usda",
    dataset: "branded",
    gtinUpc: "036000291452",
    per100g: { energy: 200, iron: 0, protein: 10 },
    servings: [{ label: "1 serving (50 g)", grams: 50 }, { label: "100 g", grams: 100 }],
  };

  it("stores a food so getFoodResolver resolves it", () => {
    expect(rememberBarcodeFood(scanned)).toBe(true);
    const resolved = getFoodResolver([])("usda-888888");
    expect(resolved?.name).toBe("SCANNED FOOD");
    expect(resolved?.per100g.iron).toBe(0);
  });

  it("re-reads the durable cache after a simulated reload", () => {
    expect(rememberBarcodeFood(scanned)).toBe(true);
    reloadRememberedFoods();
    expect(getFoodResolver([])("usda-888888")?.name).toBe("SCANNED FOOD");
  });

  it("feeds lookupBarcode for a scanned code that is not bundled", async () => {
    configure();
    expect(rememberBarcodeFood(scanned)).toBe(true);
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("must not fetch"); }));
    const result = await lookupBarcode("036000291452");
    expect(result.status).toBe("match");
    if (result.status === "match") expect(result.foods[0].id).toBe("usda-888888");
  });

  it("guard: malformed cache content degrades to empty without throwing", () => {
    localStorage.setItem("bloom:barcode-foods:v1", "{ not json");
    reloadRememberedFoods();
    expect(getFoodResolver([])("usda-888888")).toBeUndefined();
    expect(() => getRememberedFood("anything")).not.toThrow();
  });

  it("guard: partial nutrient units and zero vs unknown are preserved correctly", () => {
    const partial = {
      ...scanned,
      per100g: { energy: 100, iron: 0, protein: "oops", calcium: NaN, fiber: null },
    };
    expect(rememberBarcodeFood(partial as unknown as Food)).toBe(true);
    reloadRememberedFoods();
    const resolved = getFoodResolver([])("usda-888888");
    expect(resolved?.per100g).toEqual({ energy: 100, iron: 0 });
  });

  it("guard: servings without a known gram weight are dropped", () => {
    const badServings = {
      ...scanned,
      servings: [{ label: "unknown grams" }, { label: "zero", grams: 0 }, { label: "100 g", grams: 100 }],
    };
    expect(rememberBarcodeFood(badServings as unknown as Food)).toBe(true);
    reloadRememberedFoods();
    expect(getFoodResolver([])("usda-888888")?.servings).toEqual([{ label: "100 g", grams: 100 }]);
  });

  it("guard: a failing write returns false and does not claim success", () => {
    const spy = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("quota"); });
    expect(rememberBarcodeFood(scanned)).toBe(false);
    spy.mockRestore();
  });

  it("guard: an untrusted non-food value is refused", () => {
    expect(rememberBarcodeFood({ name: "no id" } as unknown as Food)).toBe(false);
  });

  it("skips the durable write for a bundled id but still reports success", () => {
    const bundled = BRANDED_FOODS[0];
    const setItem = vi.spyOn(localStorage, "setItem");
    expect(rememberBarcodeFood({ ...bundled })).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
    expect(getRememberedFood(bundled.id)).toBeUndefined();
    setItem.mockRestore();
  });

  it("drops unknown nutrient keys and negative amounts from the durable cache", () => {
    const tainted = {
      ...scanned,
      per100g: { energy: 100, iron: 0, protein: -5, madeUpNutrient: 7 },
    };
    expect(rememberBarcodeFood(tainted as unknown as Food)).toBe(true);
    reloadRememberedFoods();
    expect(getFoodResolver([])("usda-888888")?.per100g).toEqual({ energy: 100, iron: 0 });
  });
});
