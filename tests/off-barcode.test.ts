import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalizeProductBarcode } from "../backend/food-data/gtin";
import { handleRequest } from "../supabase/functions/off-barcode/index";
import { mapOffProduct } from "../supabase/functions/off-barcode/off";
import { normalizeCode } from "../supabase/functions/_shared/gtin";
import { clearBarcodeLookupCache, clearRememberedFoods, lookupBarcode } from "../src/lib/barcodeLookup";
import { mapMobileProduct } from "../src/lib/onlineFoodSearch";

// Public OFF Canada API, 2026-12-21. Selected fields, Open Food Facts, ODbL 1.0.
const beans = {
  code: "0628110454447", product_name: "Haricots au four", brands: "Eat Wholesome Food Co.",
  countries_tags: ["en:canada"], serving_size: "0.5 Cup (130 g)", serving_quantity: 130, serving_quantity_unit: "ml",
  nutriments: { "energy-kcal_100g": 84.6153846153846, "energy-kcal_serving": 110,
    carbohydrates_100g: 16.1538461538462, fat_100g: 0, fiber_100g: 4.61538461538461, sodium_serving: 0.36 },
};
const gtin = "00628110454447";
const env = { SUPABASE_URL: "https://local.test", SUPABASE_ANON_KEY: "test", SUPABASE_SERVICE_ROLE_KEY: "test-service" };
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
function fixture(answer: (url: string, signal: AbortSignal) => Promise<Response>) {
  const calls: string[] = [];
  const cache = new Map<string, unknown>();
  const scan = async (code: string) => {
    const req = new Request("https://local.test", { method: "POST", headers: { apikey: "test" }, body: JSON.stringify({ code }) });
    return (await handleRequest(req, { env, limiter: { allow: () => true }, fetch: async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === "world.openfoodfacts.org") {
        calls.push(url.pathname);
        const headers = new Headers(init?.headers);
        expect(headers.get("user-agent")).toMatch(/Mike\/.*https:/);
        expect(headers.has("authorization") || headers.has("apikey")).toBe(false);
        return answer(url.pathname, init!.signal!);
      }
      expect(url.pathname).toBe("/rest/v1/off_barcode_cache");
      if (init?.method === "POST") {
        const row = JSON.parse(String(init.body));
        cache.set(row.gtin, row);
        return new Response(null, { status: 201 });
      }
      const row = cache.get(url.searchParams.get("gtin")!.slice(3));
      return response(row ? [row] : []);
    } })).json();
  };
  return { scan, calls, cache };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  clearBarcodeLookupCache();
  clearRememberedFoods();
});

describe("international barcode identity", () => {
  it.each([
    ["060383082284", "0060383082284"], // President's Choice Maple Syrup
    ["628110454447", beans.code],
    ["627735256627", "0627735256627"], // Great Value Seafood Sauce
  ])("normalizes Canadian UPC %s and iOS EAN %s to one cache key", (upc, ean) => {
    for (const spelling of [upc, ean, "0" + ean]) {
      expect(canonicalizeProductBarcode(spelling)).toMatchObject({ ok: true, canonicalGtin14: "0" + ean });
      expect(normalizeCode(spelling)).toMatchObject({ ok: true, gtin14: "0" + ean });
    }
  });
  it("uses the expanded UPC-E, preserves EAN-8 and rejects a changed check digit", async () => {
    expect(canonicalizeProductBarcode("01234558", { format: "upc_e" })).toMatchObject({ searchTerm: "012345000058" });
    const w = fixture(async () => response({ status: 0 }));
    expect((await w.scan("0628110454448")).status).toBe("invalid");
    expect(w.calls).toHaveLength(0);
    await w.scan("96385074");
    expect(w.calls).toEqual(["/api/v2/product/96385074.json", "/api/v2/product/00000096385074.json"]);
  });
});

describe("OFF product and cache", () => {
  it("uses the good kJ field before caching Kirkland's broken kcal field and repairs old cache hits", async () => {
    const product = { code: "0096619053988", product_name: "organic coconut water", serving_size: "330 ml",
      nutriments: { "energy-kcal_100g": 5000, "energy-kcal_serving": 16500, "energy-kj_100g": 66.98,
        carbohydrates_100g: 3.94, proteins_100g: 0, fat_100g: 0, fiber_100g: 0, potassium_100g: 0.1697 } };
    const w = fixture(async () => response({ status: 1, product }));
    const hit = await w.scan(product.code);
    expect(hit.foods[0].per100g.energy).toBeCloseTo(66.98 / 4.184, 5);
    const key = "00096619053988";
    const stored = w.cache.get(key) as { product: { per100g: Record<string, number> } };
    expect(stored.product.per100g.energy).toBe(hit.foods[0].per100g.energy);
    delete stored.product.per100g.energy;
    const old = await w.scan(product.code);
    expect(old.cached).toBe(true);
    expect(old.foods[0].per100g).toMatchObject({ energy: 15.76, potassium: 169.7 });
  });

  it("tries other valid spellings, caches only the hit and retains the original source and serving", async () => {
    const w = fixture(async path => path.endsWith("/628110454447.json") ? response({ status: 1, product: beans }) : response({}, 404));
    const result = await w.scan("628110454447");
    expect(result).toMatchObject({ status: "match", cached: false, gtin, source: "openfoodfacts" });
    expect(result.foods[0]).toMatchObject({ labelRegion: "CA", sourceLicense: "ODbL-1.0", servingSize: 130, servingSizeUnit: "g",
      per100g: { totalFat: 0 } });
    expect(result.foods[0].per100g.sodium).toBeCloseTo(276.923);
    expect(result.foods[0].per100g.energy * 1.3).toBeCloseTo(110);
    const before = w.calls.length;
    expect(before).toBeGreaterThan(1);
    expect((await w.scan(beans.code)).cached).toBe(true);
    expect(w.calls).toHaveLength(before);
    expect(w.cache.size).toBe(1);
  });
  it.each([429, 503, 404])("degrades on HTTP %i without caching a miss", async status => {
    const w = fixture(async () => response({}, status));
    expect((await w.scan(gtin)).status).toBe("not-found");
    expect(w.cache.size).toBe(0);
    if (status !== 404) expect(w.calls).toHaveLength(1);
  });
  it("bounds request time and rejects hollow, malformed or wrong-code products", async () => {
    vi.useFakeTimers();
    const w = fixture(async (_, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error()))));
    const pending = w.scan(gtin);
    await vi.advanceTimersByTimeAsync(4000);
    expect((await pending).status).toBe("not-found");
    expect(w.cache.size).toBe(0);
    for (const product of [null, {}, { ...beans, code: "060383082284" }, { ...beans, code: 628110454447 },
      { ...beans, nutriments: { proteins_100g: -2, fat_100g: "NaN", energy_100g: true } }]) {
      expect(mapOffProduct(product, gtin)).toBeNull();
    }
  });
  it("normalizes a European serving without double-subtracting fibre", () => {
    const item = mapOffProduct({ ...beans, countries_tags: ["en:united-kingdom"], serving_size: "25 g",
      nutriments: { "energy-kj_serving": "418.4", salt_serving: "0.25", fiber_serving: 2, carbohydrates_serving: 10 } }, gtin);
    expect(item?.per100g).toEqual({ energy: 400, sodium: 400, carbohydrates: 48, fiber: 8 });
  });
  it("keeps vitamin-only records and converts normalized grams and raw D IU exactly once", async () => {
    const product = { ...beans, product_name: "Vitamin D", serving_size: "1 tablet (2 g)", nutrition_data_per: "serving",
      nutriments: { "vitamin-d_unit": "IU", "vitamin-d_value": 1000, magnesium_serving: 0.05, "vitamin-b12_serving": 0.000002 } };
    const w = fixture(async () => response({ status: 1, product }));
    await w.scan(gtin);
    const cached = await w.scan(gtin);
    expect(cached.foods[0]).toMatchObject({ supplement: true, per100g: { magnesium: 2500, vitaminB12: 100, vitaminD: 1250 } });
    const dose = mapOffProduct({ ...product, serving_size: "1 tablet", serving_quantity: 1 }, gtin);
    expect(dose?.servingSize).toBeUndefined();
    expect(dose?.dose?.values).toMatchObject({ vitaminD: 25, magnesium: 50, vitaminB12: 2 });
  });
  it("routes iOS to the OFF function only and rejects mismatched returned GTINs", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", env.SUPABASE_URL);
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test");
    const item = mapOffProduct(beans, gtin)!;
    const nativePromise = vi.fn(async () => ({ status: 200, data: { status: "match", foods: [item] } }));
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", isNativePlatform: () => true, nativePromise });
    vi.stubGlobal("fetch", vi.fn(async () => response([])));
    const hit = await lookupBarcode(beans.code, "ean13");
    expect(hit).toMatchObject({ status: "match", foods: [{ dataset: "openfoodfacts", labelRegion: "CA" }] });
    expect(nativePromise).toHaveBeenCalledTimes(1);
    expect(nativePromise).toHaveBeenCalledWith("CapacitorHttp", "request",
      expect.objectContaining({ url: "https://local.test/functions/v1/off-barcode", data: { code: beans.code } }));
    const other = canonicalizeProductBarcode("060383082284");
    expect(other.ok && mapMobileProduct(item, other)).toBeNull();
  });
});
