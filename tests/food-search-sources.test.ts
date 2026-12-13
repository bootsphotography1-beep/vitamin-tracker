import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { registerCatalog } from "../src/data/catalogAccess";
import {
  clearOnlineSearchCache,
  mapFdcSearchItem,
  mergeSearchFoods,
  searchOnlineFoods,
} from "../src/lib/onlineFoodSearch";
import { correctTypos, filterFoods, foodWordsOf } from "../src/lib/search";

afterEach(() => {
  clearOnlineSearchCache();
  // The online cache also persists to session storage, which survives a memory
  // clear; without this a later test would read an earlier test's answer.
  try {
    sessionStorage.clear();
  } catch {
    // Storage unavailable: nothing persisted to clear.
  }
  registerCatalog([], {});
  vi.restoreAllMocks();
});

function branded(id: string, name: string, brand?: string, gtinUpc?: string): Food {
  return {
    id,
    name,
    source: "label",
    dataset: "openfoodfacts",
    ...(brand ? { brand } : {}),
    ...(gtinUpc ? { gtinUpc } : {}),
    per100g: { energy: 18 },
    servings: [{ label: "100 g", grams: 100 }],
  };
}

/** A USDA FoodData Central branded search item, shaped as the API returns it. */
const FDC_KIRKLAND = {
  fdcId: 2412345,
  description: "KIRKLAND SIGNATURE COCONUT WATER",
  dataType: "Branded",
  brandOwner: "Costco Wholesale",
  brandName: "KIRKLAND SIGNATURE",
  gtinUpc: "096619000001",
  servingSize: 330,
  servingSizeUnit: "g",
  householdServingFullText: "1 can",
  foodNutrients: [
    { nutrientNumber: "208", unitName: "KCAL", value: 18 },
    { nutrientNumber: "203", unitName: "G", value: 0.7 },
    { nutrientNumber: "205", unitName: "G", value: 3.9 },
    { nutrientNumber: "401", unitName: "MG", value: 4.5 },
    { nutrientNumber: "301", unitName: "MG", value: 24 },
    { nutrientNumber: "306", unitName: "MG", value: 250 },
  ],
};

describe("USDA branded source: mapping", () => {
  it("maps a branded record, its brand and its micronutrients", () => {
    const food = mapFdcSearchItem(FDC_KIRKLAND);
    expect(food).not.toBeNull();
    expect(food!.id).toBe("usda-2412345");
    expect(food!.brand).toBe("Kirkland Signature");
    expect(food!.dataset).toBe("branded");
    expect(food!.gtinUpc).toBe("096619000001");
    expect(food!.per100g.vitaminC).toBe(4.5);
    expect(food!.per100g.calcium).toBe(24);
    expect(food!.per100g.potassium).toBe(250);
  });

  it("keeps a micronutrient the record does not report as unknown, never 0", () => {
    const food = mapFdcSearchItem(FDC_KIRKLAND);
    expect(food!.per100g.vitaminD).toBeUndefined();
    expect(food!.per100g.iron).toBeUndefined();
    expect(food!.per100g.zinc).toBeUndefined();
    expect("vitaminD" in food!.per100g).toBe(false);
  });

  it("maps a reported zero micronutrient as 0", () => {
    const food = mapFdcSearchItem({
      ...FDC_KIRKLAND,
      foodNutrients: [...FDC_KIRKLAND.foodNutrients, { nutrientNumber: "303", unitName: "MG", value: 0 }],
    });
    expect(food!.per100g.iron).toBe(0);
  });
});

describe("typo correction before the remote calls", () => {
  const WORDS = foodWordsOf([
    branded("c1", "Coconut water", "Generic"),
    branded("c2", "Coconut oil"),
    branded("o1", "Orange juice"),
  ]);

  it("corrects 'kirkand cocnut water' to 'kirkland coconut water'", () => {
    expect(correctTypos("kirkand cocnut water", WORDS)).toBe("kirkland coconut water");
  });

  it("corrects 'kirkland cocnut' to 'kirkland coconut'", () => {
    expect(correctTypos("kirkland cocnut", WORDS)).toBe("kirkland coconut");
  });

  it("leaves correct words and short words untouched", () => {
    expect(correctTypos("kirkland coconut water", WORDS)).toBe("kirkland coconut water");
    // Four letters are too short to correct safely; the local matcher handles them.
    expect(correctTypos("coconut watr kirkland", WORDS)).toBe("coconut watr kirkland");
  });

  it("leaves an ambiguous word as typed", () => {
    // "tanks" is one edit from both "tanks" neighbours "thanks" and "tacks".
    const words = new Set(["thanks", "tacks", "water"]);
    expect(correctTypos("tanks water", words)).toBe("tanks water");
  });

  it("returns the query unchanged when the catalogue is not loaded", () => {
    expect(correctTypos("kirkand cocnut water", undefined)).toBe("kirkand cocnut water");
  });
});

/** The USDA name search is the project's usda-search Edge Function (the key lives there). */
const USDA_SEARCH_URL = "/functions/v1/usda-search";
function useSupabaseProject() {
  beforeEach(() => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_abc123");
  });
}

describe("remote requests use the corrected query", () => {
  useSupabaseProject();
  it("sends the corrected query to USDA and Open Food Facts, with loose branded matching", async () => {
    registerCatalog(
      [branded("c1", "Coconut water", "Generic"), branded("o1", "Orange juice")],
      {},
    );
    const fetchMock = vi.fn(async (input: string, init?: { body?: string }) => {
      const url = String(input);
      if (url.includes(USDA_SEARCH_URL)) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({ status: "ok", foods: [FDC_KIRKLAND] }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({ hits: [] }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await searchOnlineFoods("kirkand cocnut water");

    const usdaCall = fetchMock.mock.calls.find(([url]) => String(url).includes(USDA_SEARCH_URL));
    const usdaBody = JSON.parse(String(usdaCall![1]!.body));
    expect(usdaBody.query).toBe("kirkland coconut water");
    // The usda-search function fixes the data types, page size and word matching; the app sends only the text.
    expect(Object.keys(usdaBody)).toEqual(["query"]);

    const salCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes("search.openfoodfacts.org"));
    expect(salCalls.length).toBeGreaterThan(0);
    // The first call is the full corrected phrase; the rest are its words.
    const queries = salCalls.map(([url]) => new URL(String(url)).searchParams.get("q"));
    expect(queries[0]).toBe("kirkland coconut water");
    for (const q of queries.slice(1)) {
      expect("kirkland coconut water".split(" ")).toContain(q);
    }

    expect(outcome.foods.some((f) => f.fdcId === FDC_KIRKLAND.fdcId)).toBe(true);
  });
});

describe("merge and dedupe across sources", () => {
  it("keeps one record for the same barcode from two sources", () => {
    const local = [branded("local-1", "Kirkland Signature Coconut Water", "Kirkland Signature", "096619000001")];
    const online = [branded("off-0096619000001", "Coconut Water", "Kirkland Signature", "0096619000001")];
    expect(mergeSearchFoods(local, online).map((f) => f.id)).toEqual(["local-1"]);
  });

  it("keeps one record for the same brand and name from two sources", () => {
    const local = [branded("a", "Kirkland Signature Coconut Water", "Kirkland Signature")];
    const online = [branded("b", "kirkland signature coconut water", "Kirkland Signature")];
    expect(mergeSearchFoods(local, online).map((f) => f.id)).toEqual(["a"]);
  });

  it("keeps two products that only share a name with no brand", () => {
    const local = [branded("a", "Coconut water")];
    const online = [branded("b", "Coconut water")];
    expect(mergeSearchFoods(local, online).map((f) => f.id)).toEqual(["a", "b"]);
  });

  it("dedupes the USDA and Open Food Facts copies of one product inside a search", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        const body = url.includes(USDA_SEARCH_URL)
          ? { foods: [FDC_KIRKLAND] }
          : {
              hits: [
                {
                  code: "096619000001",
                  product_name: "Coconut Water",
                  brands: "Kirkland Signature",
                  nutriments: { "energy-kcal_100g": 18 },
                },
              ],
            };
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => body,
        };
      }),
    );
    const outcome = await searchOnlineFoods("kirkland coconut water");
    const matches = outcome.foods.filter((f) => f.gtinUpc?.replace(/^0+/, "") === "96619000001");
    expect(matches.length).toBe(1);
  });

  it("filters the merged list by the typed query and keeps the best match first", () => {
    const merged = mergeSearchFoods(
      [branded("coconut", "Coconut water")],
      [branded("kirkland", "Kirkland Signature Coconut Water", "Kirkland Signature")],
    );
    expect(filterFoods(merged, "kirkand cocnut water", "all")[0].id).toBe("kirkland");
  });
});

describe("USDA brand-word fallback", () => {
  useSupabaseProject();
  const FDC_ORGANIC = {
    fdcId: 2266149,
    description: "ORGANIC COCONUT WATER",
    dataType: "Branded",
    brandOwner: "Costco Companies Inc.",
    brandName: "KIRKLAND SIGNATURE",
    gtinUpc: "096619274833",
    servingSize: 330,
    servingSizeUnit: "ml",
    foodNutrients: [
      { nutrientNumber: "208", unitName: "KCAL", value: 19 },
      { nutrientNumber: "401", unitName: "MG", value: 5.4 },
    ],
  };

  function usdaBodies(fetchMock: ReturnType<typeof vi.fn>) {
    return fetchMock.mock.calls
      .filter(([url]) => String(url).includes(USDA_SEARCH_URL))
      .map(([, init]) => JSON.parse(String((init as { body?: string }).body)));
  }

  it("asks USDA for the brand word alone when the phrase finds too little", async () => {
    const fetchMock = vi.fn(async (input: string, init?: { body?: string }) => {
      const url = String(input);
      const body = url.includes(USDA_SEARCH_URL)
        ? { status: "ok", foods: JSON.parse(String(init?.body)).query === "kirkland" ? [FDC_ORGANIC] : [] }
        : { hits: [] };
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => body,
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await searchOnlineFoods("kirkland coconut water");
    const bodies = usdaBodies(fetchMock);
    const brandCall = bodies.find((b) => b.query === "kirkland");
    expect(brandCall).toBeDefined();
    expect(Object.keys(brandCall)).toEqual(["query"]);
    expect(outcome.foods.map((f) => f.fdcId)).toContain(2266149);
  });

  it("does not add the brand request when the phrase already finds enough", async () => {
    const many = Array.from({ length: 3 }, (_, i) => ({
      ...FDC_ORGANIC,
      fdcId: 3000 + i,
      description: `KIRKLAND SIGNATURE COCONUT WATER ${i}`,
    }));
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      const body = url.includes(USDA_SEARCH_URL) ? { status: "ok", foods: many } : { hits: [] };
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => body,
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    await searchOnlineFoods("kirkland coconut water");
    const bodies = usdaBodies(fetchMock);
    expect(bodies.length).toBe(1);
    expect(bodies[0].query).toBe("kirkland coconut water");
  });
});

