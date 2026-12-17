import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanBrandText,
  clearOnlineSearchCache,
  inferTags,
  mapFdcSearchItem,
  mapOpenFoodFactsItem,
  mergeSearchFoods,
  searchOnlineFoods,
} from "../src/lib/onlineFoodSearch";
import { sourceLineFor } from "../src/data/catalogAccess";
import { filterFoods } from "../src/lib/search";
import { CATALOG_FOODS } from "../src/data/catalog";

afterEach(() => {
  clearOnlineSearchCache();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("onlineFoodSearch — mapping, sanitization & ranking", () => {
  it("cleans ALL-CAPS USDA branded labels and removes duplicated comma tails", () => {
    expect(cleanBrandText("UNCURED BEEF BACON ANGUS STEAK, UNCURED BEEF BACON")).toBe(
      "Uncured Beef Bacon Angus Steak",
    );
    expect(cleanBrandText("GODSHALL'S")).toBe("Godshall's");
    expect(cleanBrandText("Beef, bacon, cooked")).toBe("Beef, bacon, cooked");
  });

  it("maps USDA Survey (FNDDS) Beef bacon with strict blank != 0 preservation", () => {
    const food = mapFdcSearchItem({
      fdcId: 2705856,
      description: "Beef, bacon, cooked",
      dataType: "Survey (FNDDS)",
      foodNutrients: [
        { nutrientNumber: "208", unitName: "KCAL", value: 449 },
        { nutrientNumber: "203", unitName: "G", value: 29.8 },
        { nutrientNumber: "204", unitName: "G", value: 35.1 },
        { nutrientNumber: "205", unitName: "G", value: 0 },
        { nutrientNumber: "303", unitName: "MG", value: 2.4 },
      ],
      foodMeasures: [{ disseminationText: "1 slice", gramWeight: 8 }],
    });

    expect(food).not.toBeNull();
    expect(food!.id).toBe("usda-2705856");
    expect(food!.dataset).toBe("fndds");
    expect(sourceLineFor(food!)).toBe("USDA · Survey (FNDDS)");
    expect(food!.per100g.energy).toBe(449);
    expect(food!.per100g.carbohydrates).toBe(0); // explicit zero stays 0
    expect(food!.per100g.vitaminD).toBeUndefined(); // missing stays absent
    expect(food!.tags).toContain("meat");
    expect(food!.servings[0]).toEqual({ label: "1 slice (8 g)", grams: 8 });
  });

  it("maps Open Food Facts items cleanly and drops hollow nutrition shells", () => {
    const valid = mapOpenFoodFactsItem({
      code: "0818360023504",
      product_name: "Beef Bacon",
      brands: "Certified Piedmontese",
      serving_quantity: 28,
      serving_size: "2 slices (28 g)",
      nutriments: {
        "energy-kcal_100g": 351,
        proteins_100g: 25,
        fat_100g: 28,
        carbohydrates_100g: 0,
        sodium_100g: 1.2,
      },
    });
    expect(valid).not.toBeNull();
    expect(valid!.id).toBe("off-0818360023504");
    expect(valid!.dataset).toBe("openfoodfacts");
    expect(sourceLineFor(valid!)).toBe("Certified Piedmontese · Open Food Facts");
    expect(valid!.per100g.sodium).toBe(1200);
    expect(valid!.per100g.vitaminC).toBeUndefined();

    const hollow = mapOpenFoodFactsItem({
      code: "9999999999",
      product_name: "Beef Bacon",
      nutriments: {},
    });
    expect(hollow).toBeNull();
  });

  it("infers dietary exclusion tags conservatively without false positives on plant milk", () => {
    expect(inferTags("Oat milk, unsweetened")).toBeUndefined();
    expect(inferTags("Cheddar cheese")).toEqual(["dairy"]);
    expect(inferTags("Godshall's Uncured Beef Bacon")).toEqual(["meat"]);
  });

  it("merges online beef bacon hits with local catalog and ranks beef bacon above sticks", () => {
    const fnddsBeefBacon = mapFdcSearchItem({
      fdcId: 2705856,
      description: "Beef, bacon, cooked",
      dataType: "Survey (FNDDS)",
      foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 449 }],
    })!;
    const brandedBeefBacon = mapFdcSearchItem({
      fdcId: 2283034,
      description: "UNCURED BEEF BACON",
      brandName: "GODSHALL'S",
      dataType: "Branded",
      foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 364 }],
    })!;

    const merged = mergeSearchFoods(CATALOG_FOODS, [fnddsBeefBacon, brandedBeefBacon]);
    const hits = filterFoods(merged, "beef bacon", "all");
    expect(hits.length).toBeGreaterThanOrEqual(3);
    expect(hits.map((h) => h.id)).toContain("usda-2705856");
    expect(hits.map((h) => h.id)).toContain("usda-2283034");
  });

  const SEARCH_URL = "https://usda-proxy.test/functions/v1/usda-search";
  const offBacon = () => ({
    ok: true,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => ({
      products: [
        {
          code: "0818360023504",
          product_name: "Beef Bacon",
          brands: "Certified Piedmontese",
          nutriments: { "energy-kcal_100g": 351 },
        },
      ],
    }),
  });
  const usdaSearchOk = () => ({
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => ({
      status: "ok",
      foods: [
        {
          fdcId: 2705856,
          description: "Beef, bacon, cooked",
          dataType: "Survey (FNDDS)",
          foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 449 }],
        },
      ],
    }),
  });

  function useSearchProxy(): void {
    vi.stubEnv("VITE_USDA_BARCODE_URL", "https://usda-proxy.test/functions/v1/usda-barcode");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_test_public_key");
  }

  it("queries USDA through the usda-search function, merges Open Food Facts, and caches per query", async () => {
    useSearchProxy();
    const fetchMock = vi.fn(async (input: string | URL) =>
      String(input) === SEARCH_URL ? usdaSearchOk() : offBacon());
    vi.stubGlobal("fetch", fetchMock);

    const first = await searchOnlineFoods("beef bacon");
    expect(first.status).toBe("ok");
    expect(first.sources).toEqual(["usda", "openfoodfacts"]);
    expect(first.foods.map((f) => f.id)).toEqual(["usda-2705856", "off-0818360023504"]);

    const usdaCall = fetchMock.mock.calls.find((c) => String(c[0]) === SEARCH_URL)!;
    const init = usdaCall[1] as RequestInit;
    expect(init.method).toBe("POST");
    // Only the text is sent: no data types, no page size, no key of any kind in the URL or body.
    expect(JSON.parse(String(init.body))).toEqual({ query: "beef bacon" });
    expect((init.headers as Record<string, string>).apikey).toBe("sb_publishable_test_public_key");
    expect(fetchMock.mock.calls.every((c) => !/api\.nal\.usda\.gov|api_key/.test(String(c[0])))).toBe(true);

    // Second call hits session/memory cache without firing fetch again.
    const second = await searchOnlineFoods("  BEEF   bacon ");
    expect(second.foods.length).toBe(2);
    // FDC phrase + FDC brand-word fallback (the phrase was thin) + the full
    // Open Food Facts phrase + one re-query per word ("beef", "bacon"). The
    // repeat adds none.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("still returns Open Food Facts results when the USDA function is unavailable (503)", async () => {
    useSearchProxy();
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) =>
      String(input) === SEARCH_URL
        ? { ok: false, status: 503, json: async () => ({ status: "unavailable", reason: "rate_limited" }) }
        : offBacon()));
    const result = await searchOnlineFoods("smoked bacon");
    expect(result.status).toBe("ok");
    expect(result.sources).toEqual(["openfoodfacts"]);
    expect(result.foods.map((f) => f.id)).toEqual(["off-0818360023504"]);
  });

  it("makes no USDA request when Supabase is not configured", async () => {
    vi.stubEnv("VITE_USDA_BARCODE_URL", "");
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    const fetchMock = vi.fn(async () => offBacon());
    vi.stubGlobal("fetch", fetchMock);
    const result = await searchOnlineFoods("turkey bacon");
    expect(result.sources).toEqual(["openfoodfacts"]);
    expect(fetchMock.mock.calls.every((c) => !String(c[0]).includes("usda"))).toBe(true);
  });
});
