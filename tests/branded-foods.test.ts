import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRANDED_FOODS } from "../src/data/brandedFoods";
import { CATALOG_FOODS, CATALOG_MAP, sourceLineFor } from "../src/data/catalog";
import { clearRememberedFoods, lookupBarcode } from "../src/lib/barcodeLookup";
import { filterFoods } from "../src/lib/search";

/**
 * The offline branded catalogue: real USDA FoodData Central Branded records,
 * verified against the source release. These tests guard the provenance and
 * the offline search / barcode contract, not the nutrient values themselves
 * (those live verbatim in the generated file).
 */

const ORIGINALS = [
  {
    id: "usda-2378255",
    fdcId: 2378255,
    brand: "Signature Farms",
    owner: "Safeway, Inc.",
    upc: "021130163502",
    energy: 133,
    serving: { label: "4 ONZ (113 g)", grams: 113 },
  },
  {
    id: "usda-2618266",
    fdcId: 2618266,
    brand: "IBP",
    owner: "Ibp, Inc.",
    upc: "027182558082",
    energy: 125,
    serving: { label: "Serving (112 g)", grams: 112 },
  },
];

beforeEach(() => clearRememberedFoods());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the offline branded catalogue", () => {
  it("ships at least 30 distinct verified USDA branded packaged foods", () => {
    expect(BRANDED_FOODS.length).toBeGreaterThanOrEqual(30);
    expect(new Set(BRANDED_FOODS.map((f) => f.id)).size).toBe(BRANDED_FOODS.length);

    const ids = new Set(CATALOG_FOODS.map((f) => f.id));
    for (const food of BRANDED_FOODS) {
      expect(ids.has(food.id)).toBe(true);
      expect(CATALOG_MAP[food.id]).toBe(food);
    }
    // Every record keeps the provenance of a real branded label.
    for (const food of BRANDED_FOODS) {
      expect(food.source).toBe("usda");
      expect(food.dataset).toBe("branded");
      expect(food.fdcId).toBeGreaterThan(0);
      expect(typeof food.brand).toBe("string");
      expect(typeof food.description).toBe("string");
      expect(food.description!.length).toBeGreaterThan(0);
      expect(typeof food.ingredients).toBe("string");
      expect(typeof food.gtinUpc).toBe("string");
      expect(typeof food.publicationDate).toBe("string");
      // A nutrient the label does not report stays unknown, never invented.
      expect(Object.keys(food.per100g).length).toBeGreaterThan(0);
      for (const amount of Object.values(food.per100g)) {
        expect(Number.isFinite(amount)).toBe(true);
        expect(amount).toBeGreaterThanOrEqual(0);
      }
      expect(food.servings.length).toBeGreaterThan(0);
      for (const serving of food.servings) {
        expect(Number.isFinite(serving.grams)).toBe(true);
        expect(serving.grams).toBeGreaterThan(0);
      }
    }
  });

  it("covers the everyday packaged-food groups", () => {
    const brands = new Set(BRANDED_FOODS.map((f) => f.brand));
    for (const brand of [
      "Cheerios", "Quaker", "Kellogg's", "Nature's Path",
      "Chobani", "Fage", "Siggi's", "Fairlife", "Sargento",
      "Oatly", "Silk", "Califia Farms",
      "KIND", "Clif Bar", "Quest", "RXBAR", "Nature Valley",
      "Dave's Killer Bread", "Barilla", "Kodiak Cakes", "Triscuit", "Siete",
      "Skippy", "Justin's", "Sabra",
      "Rao's", "Amy's", "Annie's", "Campbell's",
      "Gatorade", "LaCroix", "Vita Coco",
    ]) {
      expect(brands, brand).toContain(brand);
    }
    // A real packaged fish label carries the fish exclusion tag.
    expect(BRANDED_FOODS.some((f) => f.tags?.includes("fish"))).toBe(true);
    // Nuts, dairy, eggs and gluten are inferred from real ingredient lists.
    for (const tag of ["dairy", "eggs", "peanuts", "treeNuts", "gluten"] as const) {
      expect(BRANDED_FOODS.some((f) => f.tags?.includes(tag)), tag).toBe(true);
    }
  });

  it("keeps both original ground-beef records exactly intact", () => {
    for (const expected of ORIGINALS) {
      const food = CATALOG_MAP[expected.id];
      expect(food).toBeDefined();
      expect(food.fdcId).toBe(expected.fdcId);
      expect(food.name).toBe("Ground beef · 96% lean / 4% fat");
      expect(food.brand).toBe(expected.brand);
      expect(food.brandOwner).toBe(expected.owner);
      expect(food.gtinUpc).toBe(expected.upc);
      expect(food.description).toBe("96% LEAN/4% FAT GROUND BEEF");
      expect(food.per100g.energy).toBe(expected.energy);
      expect(food.servings).toEqual([expected.serving]);
      expect(food.tags).toEqual(["meat"]);
      expect(sourceLineFor(food)).toBe(`${expected.brand} \u00b7 USDA branded label`);
    }
  });

  it("never reports vitamin D mcg for a branded record (only IU #324 exists)", () => {
    for (const food of BRANDED_FOODS) expect(food.per100g.vitaminD).toBeUndefined();
  });
});

describe("offline branded food search", () => {
  const CASES: [string, string][] = [
    ["cheerios", "Cheerios"],
    ["chobani", "Chobani"],
    ["oatly", "Oatly"],
    ["kind bar", "KIND"],
    ["greek yogurt", "Chobani"],
    ["oatmilk", "Oatly"],
    ["peanut butter", "Skippy"],
    ["hummus", "Sabra"],
    ["gatorade", "Gatorade"],
    ["mac and cheese", "Annie's"],
    ["tuna", "Northern Catch"],
    ["sparkling water", "LaCroix"],
  ];

  it("returns branded hits with the brand provenance line", () => {
    for (const [query, brand] of CASES) {
      const hits = filterFoods(CATALOG_FOODS, query, "all");
      const branded = hits.filter((f) => f.dataset === "branded" && f.brand === brand);
      expect(branded.length, `query: ${query}, brand: ${brand}`).toBeGreaterThan(0);
      expect(sourceLineFor(branded[0])).toBe(`${brand} \u00b7 USDA branded label`);
    }
  });

  it("finds a specific label by its brand alone", () => {
    const hits = filterFoods(CATALOG_FOODS, "rxbar", "all");
    expect(hits.some((f) => f.brand === "RXBAR" && f.dataset === "branded")).toBe(true);
  });
});

describe("offline barcode lookup of packaged foods", () => {
  const CODES: [string, string][] = [
    ["016000275287", "usda-2517161"], // Cheerios, UPC-A
    ["0016000275287", "usda-2517161"], // Cheerios, EAN-13
    ["00016000275287", "usda-2517161"], // Cheerios, GTIN-14
    ["818290012470", "usda-1871560"], // Chobani Greek yogurt
    ["190646640026", "usda-2309560"], // Oatly oatmilk
    ["602652171963", "usda-1864905"], // KIND bar
    ["377463354354", "usda-496362"], // Quest protein bar
    ["00052000328677", "usda-1457178"], // Gatorade, GTIN-14
  ];

  it("resolves multiple packaged GTINs locally with no network", async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("must not fetch"); }));
    for (const [code, id] of CODES) {
      const result = await lookupBarcode(code);
      expect(result.status, code).toBe("match");
      if (result.status === "match") {
        const ids = result.foods.map((f) => f.id);
        expect(ids, code).toContain(id);
        expect(result.foods.every((f) => f.dataset === "branded")).toBe(true);
      }
    }
  });
});

describe("branded exclusion tags", () => {
  it("does not tag non-meat packaged foods as meat", () => {
    const meatIds = new Set(ORIGINALS.map((f) => f.id));
    for (const food of BRANDED_FOODS) {
      if (meatIds.has(food.id)) continue;
      expect(food.tags, `${food.id} ${food.name}`).not.toContain("meat");
    }
  });
});
