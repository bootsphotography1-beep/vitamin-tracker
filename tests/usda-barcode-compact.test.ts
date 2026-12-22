// @vitest-environment node
import { describe, expect, it } from "vitest";
import { resolveBarcode, type Deps, type UsdaAnswer } from "../supabase/functions/usda-barcode/core.ts";
import { handleRequest, type FetchLike } from "../supabase/functions/usda-barcode/index.ts";
import {
  FOUND_TTL_MS,
  cacheRowFor,
  decideCache,
  compactItem as compactCacheItem,
  exactMatches,
  hasUsableNutrients,
  readCachedItem,
  type CacheRow,
} from "../supabase/functions/usda-barcode/logic.ts";
import { mapFdcSearchItem } from "../src/lib/onlineFoodSearch";

/* Shape B ("compact") rows come from the bulk import: `n` maps a USDA nutrient number to a value.
 * The reader must turn them into real nutrients, keep legacy array rows working, and NEVER treat an item
 * without any nutrient the app can show as a cache hit. No network, no secrets (all keys are fakes). */

const UPC = "070847811169";
const GTIN_14 = "00070847811169";
const NOW = Date.parse("2026-12-12T00:00:00.000Z");
const PUBLISHABLE_KEY = "sb_publishable_test_key_000000";

const compactItem = {
  fdcId: 2041772,
  description: "RALEY'S, MILK CHOCOLATE BUTTER CRUNCH TOFFEE",
  dataType: "Branded",
  brandName: "RALEY'S",
  brandOwner: "Raley's",
  gtinUpc: "070847811169",
  servingSize: 34,
  servingSizeUnit: "g",
  ingredients: "TOFFEE CENTER (SUGAR, CORN SYRUP), MILK CHOCOLATE",
  householdServingFullText: "2 PIECES",
  n: { "203": 5.88, "204": 29.4, "205": 58.8, "208": 529, "291": 2.9, "301": 0, "307": 59 },
};

const legacyItem = {
  fdcId: 2041772,
  description: compactItem.description,
  dataType: "Branded",
  brandName: "RALEY'S",
  brandOwner: "Raley's",
  gtinUpc: "070847811169",
  servingSize: 34,
  servingSizeUnit: "g",
  ingredients: compactItem.ingredients,
  householdServingFullText: "2 PIECES",
  foodNutrients: [
    { nutrientNumber: "203", value: 5.88, unitName: "g" },
    { nutrientNumber: "204", value: 29.4, unitName: "g" },
    { nutrientNumber: "205", value: 58.8, unitName: "g" },
    { nutrientNumber: "208", value: 529, unitName: "kcal" },
    { nutrientNumber: "291", value: 2.9, unitName: "g" },
    { nutrientNumber: "301", value: 0, unitName: "mg" },
    { nutrientNumber: "307", value: 59, unitName: "mg" },
  ],
  foodMeasures: [],
};

const row = (foods: unknown, over: Partial<CacheRow> = {}): CacheRow => ({
  gtin: GTIN_14,
  foods,
  not_found: false,
  fetched_at: new Date(NOW - 1000).toISOString(),
  expires_at: new Date(NOW + FOUND_TTL_MS).toISOString(),
  ...over,
});

describe("readCachedItem", () => {
  it("expands a compact row into nutrients the app can use", () => {
    const item = readCachedItem(compactItem);
    expect(item).not.toBeNull();
    expect(item!.foodNutrients.map((n) => n.nutrientNumber).sort()).toEqual(["203", "204", "205", "208", "291", "301", "307"]);
    expect(item!.foodNutrients.find((n) => n.nutrientNumber === "208")).toEqual({ nutrientNumber: "208", value: 529, unitName: "KCAL" });
    expect(item!.foodNutrients.find((n) => n.nutrientNumber === "301")?.value).toBe(0); // an explicit zero stays a zero
    expect(item).not.toHaveProperty("n");
    expect(item!.ingredients).toContain("TOFFEE");
    expect(item!.householdServingFullText).toBe("2 PIECES");
  });

  it("keeps a legacy array row working", () => {
    const item = readCachedItem(legacyItem);
    expect(item?.foodNutrients).toHaveLength(7);
    expect(item?.fdcId).toBe(2041772);
  });

  it("returns null for an item with no nutrients, in either shape", () => {
    expect(readCachedItem({ ...compactItem, n: {} })).toBeNull();
    expect(readCachedItem({ ...legacyItem, foodNutrients: [] })).toBeNull();
    expect(readCachedItem({ fdcId: 1, description: "Bare item" })).toBeNull();
  });

  it("returns null when only micronutrients are present (the app's mapper would drop the record)", () => {
    expect(readCachedItem({ ...compactItem, n: { "301": 120, "303": 2 } })).toBeNull();
    expect(readCachedItem({ ...legacyItem, foodNutrients: [{ nutrientNumber: "301", value: 120, unitName: "mg" }] })).toBeNull();
  });

  it("drops negative and non-numeric compact values, and unreadable items", () => {
    const item = readCachedItem({ ...compactItem, n: { "208": 100, "203": -1, "204": "x", "205": Number.NaN } });
    expect(item?.foodNutrients).toEqual([{ nutrientNumber: "208", value: 100, unitName: "KCAL" }]);
    expect(readCachedItem({ ...compactItem, fdcId: undefined })).toBeNull();
    expect(readCachedItem("nope")).toBeNull();
    expect(readCachedItem(null)).toBeNull();
  });

  it("a single usable macro is enough", () => {
    expect(hasUsableNutrients(readCachedItem({ ...compactItem, n: { "203": 4 } })!)).toBe(true);
  });
});

describe("decideCache never turns an empty-nutrient row into a hit", () => {
  it("compact row with nutrients is a hit with expanded foodNutrients", () => {
    const decision = decideCache(row([compactItem]), NOW);
    expect(decision.kind).toBe("hit");
    if (decision.kind === "hit") expect(decision.foods[0].foodNutrients.length).toBeGreaterThan(0);
  });

  it("legacy row with nutrients is still a hit", () => {
    expect(decideCache(row([legacyItem]), NOW).kind).toBe("hit");
  });

  it.each([
    ["compact with empty n", [{ ...compactItem, n: {} }]],
    ["compact with micronutrients only", [{ ...compactItem, n: { "301": 5 } }]],
    ["legacy with empty foodNutrients", [{ ...legacyItem, foodNutrients: [] }]],
    ["legacy with no foodNutrients key", [{ fdcId: 1, description: "Cola" }]],
    ["a mix of only unusable items", [{ ...compactItem, n: {} }, { ...legacyItem, foodNutrients: [] }]],
  ])("%s is a miss, so USDA is asked again", (_name, foods) => {
    expect(decideCache(row(foods), NOW)).toEqual({ kind: "miss", reason: "unreadable" });
  });

  it("a row mixing a usable item and a hollow one is a hit with only the usable item", () => {
    const decision = decideCache(row([{ ...compactItem, n: {} }, legacyItem]), NOW);
    expect(decision.kind).toBe("hit");
    if (decision.kind === "hit") {
      expect(decision.foods).toHaveLength(1);
      expect(decision.foods.every(hasUsableNutrients)).toBe(true);
    }
  });
});

describe("fresh USDA answers: hollow items are never cached", () => {
  it("exactMatches drops an exact-GTIN item that has no usable nutrients", () => {
    const payload = {
      foods: [
        { fdcId: 1, description: "No nutrients", gtinUpc: UPC, foodNutrients: [] },
        { fdcId: 2, description: "Has energy", gtinUpc: UPC, foodNutrients: [{ nutrientNumber: "208", value: 90, unitName: "KCAL" }] },
      ],
    };
    expect(exactMatches(GTIN_14, payload).map((f) => f.fdcId)).toEqual([2]);
  });

  it("cacheRowFor of what exactMatches kept always reads back as a hit", () => {
    const kept = exactMatches(GTIN_14, { foods: [{ ...legacyItem }] });
    expect(decideCache(cacheRowFor(GTIN_14, kept, NOW), NOW + 1000).kind).toBe("hit");
  });
});

function coreWith(rowInCache: CacheRow | null, usda: (term: string) => UsdaAnswer) {
  const store = new Map<string, CacheRow>();
  if (rowInCache) store.set(GTIN_14, rowInCache);
  const calls: string[] = [];
  const scheduled: Promise<unknown>[] = [];
  const deps: Deps = {
    searchUsda: async (term) => {
      calls.push(term);
      return usda(term);
    },
    cache: { get: async (g) => store.get(g) ?? null, put: async (r) => void store.set(r.gtin, r) },
    now: () => NOW,
    schedule: (work) => void scheduled.push(work),
  };
  return { deps, store, calls, scheduled };
}

const usdaOk = (): UsdaAnswer => ({
  kind: "ok",
  payload: { foods: [{ ...legacyItem, description: "FRESH FROM USDA" }] },
});

describe("resolveBarcode with compact and hollow cache rows", () => {
  it("answers a compact row from the cache with expanded nutrients and no USDA call", async () => {
    const t = coreWith(row([compactItem], { source: "usda-bulk" } as Partial<CacheRow>), usdaOk);
    const result = await resolveBarcode(t.deps, UPC);
    expect(t.calls).toEqual([]);
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.source).toBe("cache");
      expect(result.foods[0].foodNutrients.length).toBeGreaterThan(0);
    }
  });

  it("refetches from USDA, and rewrites the row, when the cached compact row has no nutrients", async () => {
    const t = coreWith(row([{ ...compactItem, n: {} }]), usdaOk);
    const result = await resolveBarcode(t.deps, UPC);
    expect(t.calls.length).toBeGreaterThan(0);
    expect(result.status).toBe("match");
    if (result.status === "match") {
      expect(result.source).toBe("usda");
      expect(result.foods[0].description).toBe("FRESH FROM USDA");
    }
    await Promise.all(t.scheduled);
    expect(decideCache(t.store.get(GTIN_14), NOW + 1).kind).toBe("hit");
  });

  it("refetches when a legacy cached row has no nutrients", async () => {
    const t = coreWith(row([{ ...legacyItem, foodNutrients: [] }]), usdaOk);
    const result = await resolveBarcode(t.deps, UPC);
    expect(t.calls.length).toBeGreaterThan(0);
    expect(result.status === "match" && result.source === "usda").toBe(true);
  });

  it("when the refetch is unavailable the answer is unavailable, never an empty hit", async () => {
    const t = coreWith(row([{ ...compactItem, n: {} }]), () => ({ kind: "unavailable", reason: "rate_limited" }));
    const result = await resolveBarcode(t.deps, UPC);
    expect(result).toEqual({ status: "unavailable", reason: "rate_limited" });
    expect(t.scheduled).toHaveLength(0);
  });

  it("USDA returning only an item without nutrients is not-found, not a hit", async () => {
    const t = coreWith(null, () => ({
      kind: "ok",
      payload: { foods: [{ fdcId: 7, description: "Hollow", gtinUpc: UPC, foodNutrients: [] }] },
    }));
    const result = await resolveBarcode(t.deps, UPC);
    expect(result.status).toBe("not-found");
  });
});

describe("handleRequest: the response carries foodNutrients, never the compact map", () => {
  it("expands a compact cached row in the HTTP answer", async () => {
    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.startsWith("https://proj.test/rest/v1/usda_barcode_cache")) {
        return new Response(JSON.stringify([row([compactItem])]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`unexpected fetch ${url}`);
    };
    const response = await handleRequest(
      new Request("https://f.test/usda-barcode", {
        method: "POST",
        headers: { apikey: PUBLISHABLE_KEY, "content-type": "application/json" },
        body: JSON.stringify({ code: UPC }),
      }),
      {
        env: {
          SUPABASE_URL: "https://proj.test",
          SUPABASE_SERVICE_ROLE_KEY: "fake-service-role-for-tests",
          SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
          USDA_FDC_API_KEY: "fake-usda-key-for-tests",
        },
        fetch: fakeFetch,
        now: () => NOW,
      },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("match");
    expect(body.source).toBe("cache");
    expect(body.foods[0].n).toBeUndefined();
    expect(body.foods[0].foodNutrients.length).toBeGreaterThan(0);
  });
});

describe("the app maps a compact item to the same Food as the legacy item", () => {
  it("mapFdcSearchItem(compact) equals mapFdcSearchItem(legacy)", () => {
    const fromCompact = mapFdcSearchItem(compactItem as never);
    const fromLegacy = mapFdcSearchItem(legacyItem as never);
    expect(fromCompact).not.toBeNull();
    expect(fromCompact).toEqual(fromLegacy);
    expect(fromCompact!.per100g.energy).toBe(529);
    expect(fromCompact!.per100g.sodium).toBe(59);
  });

  it("the function's expansion and the app's compact reading agree", () => {
    const expanded = readCachedItem(compactItem)!;
    expect(mapFdcSearchItem(expanded as never)).toEqual(mapFdcSearchItem(compactItem as never));
  });

  it("a compact item with no nutrients maps to nothing (never an empty food)", () => {
    expect(mapFdcSearchItem({ ...compactItem, n: {} } as never)).toBeNull();
    expect(mapFdcSearchItem({ ...compactItem, n: { "301": 100 } } as never)).toBeNull();
  });
});

/* ---- live lookups write the compact shape ---- */

// A live USDA answer: more nutrients than the app maps (84 for Cheerios), a kJ row, a vitamin D in IU row.
const liveItem = {
  fdcId: 2517161,
  description: "Cheerios Cereal",
  dataType: "Branded",
  brandName: "Cheerios",
  brandOwner: "General Mills",
  gtinUpc: "016000275287",
  ingredients: "WHOLE GRAIN OATS, CORN STARCH",
  householdServingFullText: "3/4 cup",
  servingSize: 28,
  servingSizeUnit: "g",
  foodNutrients: [
    { nutrientNumber: "208", value: 359, unitName: "KCAL" },
    { nutrientNumber: "268", value: 1502, unitName: "kJ" },
    { nutrientNumber: "203", value: 12.8, unitName: "G" },
    { nutrientNumber: "204", value: 6.41, unitName: "G" },
    { nutrientNumber: "205", value: 74.4, unitName: "G" },
    { nutrientNumber: "301", value: 333, unitName: "MG" },
    { nutrientNumber: "324", value: 80, unitName: "IU" },
    { nutrientNumber: "328", value: 120, unitName: "IU" },
    { nutrientNumber: "269", value: 4, unitName: "G" },
    { nutrientNumber: "2000", value: 4, unitName: "G" },
  ],
  foodMeasures: [],
};

function liveCore(cached: CacheRow | null = null) {
  const store = new Map<string, CacheRow>();
  if (cached) store.set(cached.gtin, cached);
  const scheduled: Promise<unknown>[] = [];
  const deps: Deps = {
    searchUsda: async () => ({ kind: "ok", payload: { foods: [liveItem] } }),
    cache: { get: async (g) => store.get(g) ?? null, put: async (r) => void store.set(r.gtin, r) },
    now: () => NOW,
    schedule: (w) => void scheduled.push(w),
  };
  return { deps, store, scheduled };
}

describe("live lookups write compact rows", () => {
  it("writes the live item as shape B: mapped nutrients only, ingredients and household text kept", async () => {
    const t = liveCore();
    const result = await resolveBarcode(t.deps, "016000275287");
    await Promise.all(t.scheduled);
    expect(result.status).toBe("match");
    const written = t.store.get("00016000275287")!;
    const item = (written.foods as Array<Record<string, unknown>>)[0];
    expect(item.foodNutrients).toBeUndefined();
    expect(item.foodMeasures).toBeUndefined();
    expect(item.ingredients).toBe(liveItem.ingredients);
    expect(item.householdServingFullText).toBe("3/4 cup");
    // 268 (kJ), 324, 269 and 2000 are not mapped by the app and are not stored; vitamin D IU became mcg.
    expect(item.n).toEqual({ "208": 359, "203": 12.8, "204": 6.41, "205": 74.4, "301": 333, "328": 3 });
  });

  it("the compact write reads back (readCachedItem) into the same app result as the uncompacted item", () => {
    const row = cacheRowFor("00016000275287", [liveItem as never], NOW);
    const back = readCachedItem((row.foods as unknown[])[0])!;
    const viaCompact = mapFdcSearchItem(back as never);
    const direct = mapFdcSearchItem(liveItem as never);
    expect(viaCompact).not.toBeNull();
    expect(viaCompact!.per100g).toEqual(direct!.per100g);
    expect(viaCompact!.name).toBe(direct!.name);
    expect(viaCompact!.servings).toEqual(direct!.servings);
    expect(viaCompact!.ingredients).toBe(direct!.ingredients);
    expect(viaCompact!.tags).toEqual(direct!.tags);
  });

  it("the caller's answer for a live lookup still carries the item's nutrients", async () => {
    const t = liveCore();
    const result = await resolveBarcode(t.deps, "016000275287");
    expect(result.status === "match" && result.source === "usda").toBe(true);
    if (result.status === "match") expect(result.foods[0].foodNutrients.length).toBe(liveItem.foodNutrients.length);
  });

  it("a second scan is a cache hit on the compact row with the same app result", async () => {
    const t = liveCore();
    const first = await resolveBarcode(t.deps, "016000275287");
    await Promise.all(t.scheduled);
    const second = await resolveBarcode(t.deps, "016000275287");
    expect(second.status === "match" && second.source === "cache").toBe(true);
    if (first.status === "match" && second.status === "match") {
      expect(mapFdcSearchItem(second.foods[0] as never)!.per100g).toEqual(mapFdcSearchItem(first.foods[0] as never)!.per100g);
    }
  });

  it("never writes a row without usable nutrients", () => {
    expect(compactCacheItem({ ...liveItem, foodNutrients: [{ nutrientNumber: "301", value: 5 }] } as never)).toBeNull();
    expect(compactCacheItem({ ...liveItem, foodNutrients: [{ nutrientNumber: "208", value: 900, unitName: "kJ" }] } as never)?.n).toEqual({ "208": 900 / 4.184 });
    expect(() => cacheRowFor("00016000275287", [{ ...liveItem, foodNutrients: [] } as never], NOW)).toThrow();
  });

  it("legacy full rows (all nutrients, array shape) are still read", async () => {
    const legacy = row([{ ...liveItem }], { gtin: "00016000275287" });
    const t = liveCore(legacy);
    const result = await resolveBarcode(t.deps, "016000275287");
    expect(result.status === "match" && result.source === "cache").toBe(true);
    if (result.status === "match") expect(result.foods[0].foodNutrients.length).toBe(liveItem.foodNutrients.length);
  });

  it("a compact row is much smaller than the full one", () => {
    const full = JSON.stringify([liveItem]).length;
    const compact = JSON.stringify(cacheRowFor("00016000275287", [liveItem as never], NOW).foods).length;
    expect(compact).toBeLessThan(full);
  });
});
