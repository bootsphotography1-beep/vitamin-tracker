import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { rememberBarcodeFood, rememberedBarcodeFoods } from "../src/lib/barcodeLookup";
import { clearOnlineSearchCache, queryRetryWords, searchOnlineFoods } from "../src/lib/onlineFoodSearch";
import { filterFoods } from "../src/lib/search";

/** A branded record as the barcode and Open Food Facts paths build it. */
function branded(id: string, name: string, brand?: string): Food {
  return {
    id,
    name,
    source: "label",
    dataset: "openfoodfacts",
    ...(brand ? { brand } : {}),
    gtinUpc: null,
    per100g: { energy: 18, carbohydrates: 3.9, protein: 0.7 },
    servings: [{ label: "100 g", grams: 100 }],
  };
}

const KIRKLAND_SIGNATURE = branded(
  "off-0096619000001",
  "Kirkland Signature Coconut Water",
  "Kirkland Signature",
);

/** A small pool that mixes the target with plausible decoys. */
const POOL: Food[] = [
  KIRKLAND_SIGNATURE,
  branded("off-0096602206599", "Kirkland Organic Coconut Water", "Kirkland"),
  branded("off-0096619011111", "Kirkland Signature Mayonnaise", "Kirkland Signature"),
  branded("off-0011110019479", "Coconut water", "Simple Truth Organic"),
  branded("off-0099999000002", "Coconut oil", "Nature's Way"),
  branded("off-0088888000003", "Orange juice", "Tropicana"),
];

function idsFor(query: string, pool: Food[] = POOL): string[] {
  return filterFoods(pool, query, "all").map((food) => food.id);
}

function topFor(query: string, pool: Food[] = POOL): Food | undefined {
  return filterFoods(pool, query, "all")[0];
}

describe("food search: the Kirkland case", () => {
  it("finds 'Kirkland Signature Coconut Water' for the query the user typed", () => {
    expect(idsFor("kirkland coconut water")).toContain(KIRKLAND_SIGNATURE.id);
  });

  it("ranks it first for that query (the name is the answer)", () => {
    expect(topFor("kirkland coconut water")?.id).toBe(KIRKLAND_SIGNATURE.id);
  });

  it("does not return unrelated foods for that query", () => {
    const ids = idsFor("kirkland coconut water");
    expect(ids).not.toContain("off-0088888000003");
    expect(ids).not.toContain("off-0099999000002");
  });
});

describe("food search: word order does not matter", () => {
  it.each([
    "coconut kirkland",
    "water coconut kirkland",
    "kirkland water coconut",
    "water kirkland coconut",
  ])("finds the Kirkland record for %j", (query) => {
    expect(idsFor(query)).toContain(KIRKLAND_SIGNATURE.id);
  });
});

describe("food search: partial words", () => {
  it.each([
    "kirk coco",
    "kirkl coconut",
    "kirk coco wat",
    "kir coc wate",
  ])("finds the Kirkland record for the partial query %j", (query) => {
    expect(idsFor(query)).toContain(KIRKLAND_SIGNATURE.id);
  });
});

describe("food search: typos", () => {
  // Fin's own examples first: both must put the Signature record at the top.
  it.each([
    "kirkand cocnut water",
    "coconut watr kirkland",
  ])("ranks the Kirkland Signature record first for %j", (query) => {
    expect(topFor(query)?.id).toBe(KIRKLAND_SIGNATURE.id);
  });

  // Missing letters.
  it.each([
    "kirkand coconut water",
    "kirkland cocnut water",
    "kirkland coconut watr",
    "kirkand cocnut watr",
  ])("finds the Kirkland record through a missing letter in %j", (query) => {
    expect(idsFor(query)).toContain(KIRKLAND_SIGNATURE.id);
  });

  // Swapped letters.
  it.each([
    "kirklnad coconut water",
    "kirlkand coconut water",
    "kirkland coconut watre",
    "kirkland cocnut wtaer",
  ])("finds the Kirkland record through swapped letters in %j", (query) => {
    expect(idsFor(query)).toContain(KIRKLAND_SIGNATURE.id);
  });

  // Typos in a reordered query.
  it.each([
    "coconut watr kirkland",
    "water cocunut kirkland",
  ])("finds the Kirkland record for the reordered typo query %j", (query) => {
    expect(idsFor(query)).toContain(KIRKLAND_SIGNATURE.id);
  });

  it("still ranks a true exact name above a typo match", () => {
    // "Coconut oil" is a decoy that shares no word with the typo; the plain
    // "Coconut water" must lead the typo query, ahead of longer branded names.
    expect(topFor("cocunut water")?.name).toBe("Coconut water");
  });

  it("does not invent matches for three-letter words", () => {
    // "oat" is three letters: a one-letter slip ("oak") must not find it.
    const pool = [branded("oat", "Oat bran, raw")];
    expect(filterFoods(pool, "oak", "all")).toEqual([]);
    expect(filterFoods(pool, "oat", "all").map((f) => f.id)).toEqual(["oat"]);
  });
});

describe("food search: synonyms and brand aliases", () => {
  it("finds a record by a Costco alias of its Kirkland brand", () => {
    expect(idsFor("costco coconut water")).toContain(KIRKLAND_SIGNATURE.id);
  });

  it("finds 'Kirkland' as the brand prefix of 'Kirkland Signature'", () => {
    expect(idsFor("kirkland")).toContain(KIRKLAND_SIGNATURE.id);
  });

  it("treats a spelling variant as the same food", () => {
    const pool = [branded("yog", "Yogurt, plain, low fat")];
    expect(idsFor("yoghurt plain", pool)).toEqual(["yog"]);
    expect(idsFor("yogurt", pool)).toEqual(["yog"]);
  });

  it("finds a catsup record as ketchup", () => {
    const pool = [branded("ket", "Ketchup, tomato")];
    expect(idsFor("catsup", pool)).toEqual(["ket"]);
  });
});

describe("food search: relevance tiers", () => {
  it("ranks an exact name above a record that only has every word", () => {
    const pool = [
      branded("a", "Kirkland Signature Coconut Water", "Kirkland Signature"),
      branded("b", "Coconut Water", "Generic"),
    ];
    const ids = idsFor("coconut water", pool);
    expect(ids[0]).toBe("b");
    expect(ids).toContain("a");
  });

  it("ranks an all-words match above a typo match", () => {
    const pool = [
      branded("typo", "Cocunut Water Spring", "Other"),
      branded("exact", "Coconut Water Spring", "Other"),
    ];
    expect(idsFor("coconut water", pool)).toEqual(["exact", "typo"]);
  });
});

describe("food search: a scanned product is searchable by name", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("finds a remembered barcode scan by a typo of its name", () => {
    // The barcode path caches the scan; name search must read that cache too.
    const scanned: Food = {
      id: "off-0096619000002",
      name: "Kirkland Signature Coconut Water",
      source: "label",
      dataset: "openfoodfacts",
      brand: "Kirkland Signature",
      gtinUpc: "0096619000002",
      per100g: { energy: 18, carbohydrates: 3.9 },
      servings: [{ label: "100 g", grams: 100 }],
    };
    expect(rememberBarcodeFood(scanned)).toBe(true);
    const remembered = rememberedBarcodeFoods().map((food) => food.id);
    expect(remembered).toContain(scanned.id);

    const pool = [...rememberedBarcodeFoods(), ...POOL.slice(3)];
    expect(topFor("kirkand cocnut water", pool)?.id).toBe(scanned.id);
    expect(topFor("coconut watr kirkland", pool)?.id).toBe(scanned.id);
  });
});

describe("food search: the remote per-word re-query", () => {
  afterEach(() => {
    clearOnlineSearchCache();
    vi.restoreAllMocks();
  });

  /** Open Food Facts answers by its own word rules: the full phrase finds
   *  only a thin hit, the single word "kirkland" finds the Signature record. */
  function routeOff(url: string): unknown {
    const q = new URL(url).searchParams.get("q");
    if (url.startsWith("https://search.openfoodfacts.org/search")) {
      if (q === "kirkland") {
        return {
          hits: [
            {
              code: "0096619000001",
              product_name: "Coconut Water",
              brands: "Kirkland Signature",
              nutriments: { "energy-kcal_100g": 18, carbohydrates_100g: 3.9 },
            },
          ],
        };
      }
      if (q === "kirkland coconut water") {
        return {
          hits: [
            {
              code: "0096602206599",
              product_name: "Kirkland Organic Coconut Water",
              nutriments: { "energy-kcal_100g": 14 },
            },
          ],
        };
      }
      return { hits: [] };
    }
    return { foods: [] }; // USDA FDC: nothing useful for this query.
  }

  it("finds the Signature record through a leading word when the phrase is thin", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => ({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => routeOff(String(input)),
      })),
    );

    const outcome = await searchOnlineFoods("kirkland coconut water");
    expect(outcome.foods.map((food) => food.name)).toContain("Kirkland Signature Coconut Water");
    expect(topFor("kirkland coconut water", outcome.foods)?.name).toBe(
      "Kirkland Signature Coconut Water",
    );
  });

  it("picks the most distinctive words of a query, longest first, skipping filler", () => {
    expect(queryRetryWords("kirkland coconut water")).toEqual(["kirkland", "coconut", "water"]);
    expect(queryRetryWords("coconut watr kirkland")).toEqual(["kirkland", "coconut", "watr"]);
    expect(queryRetryWords("kirk coco")).toEqual(["kirk", "coco"]);
    expect(queryRetryWords("egg")).toEqual([]);
  });
});
