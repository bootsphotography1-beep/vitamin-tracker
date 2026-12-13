import { describe, expect, it } from "vitest";
import { CATALOG_FOODS, CATALOG_MAP, EXPANDED_FOODS, sourceLineFor } from "../src/data/catalog";
import { FOODS } from "../src/data/foods";
import { BRANDED_FOODS } from "../src/data/brandedFoods";
import { SR_LEGACY_BLOB } from "../src/data/srLegacyCatalog";
import { getFoodResolver } from "../src/lib/foods";
import {
  filterFoods,
  foodRatio,
  MAX_SEARCH_RESULTS,
  parseRatioHint,
} from "../src/lib/search";
import { NUTRIENTS } from "../src/data/nutrients";

const SIGNATURE_FARMS = "usda-2378255";
const IBP = "usda-2618266";

/** Read one generated SR Legacy row back out of the shipped blob. */
function srLegacyRow(fdcId: number) {
  const line = SR_LEGACY_BLOB.split("\n").find((row) => row.startsWith(`${fdcId}|`));
  if (!line) throw new Error(`no SR Legacy row for ${fdcId}`);
  const [, , , , values] = line.split("|");
  const cells = values.split(",");
  const per100g: Record<string, number> = {};
  NUTRIENTS.forEach((nutrient, index) => {
    const cell = cells[index];
    if (cell !== undefined && cell !== "") per100g[nutrient.id] = Number(cell);
  });
  return { values: cells, per100g };
}

describe("the offline catalogue", () => {
  it("keeps the curated picks exactly as they were", () => {
    expect(FOODS.length).toBe(30);
    expect(FOODS.map((f) => f.id)).toContain("usda-173904");
    expect(FOODS.map((f) => f.id)).toContain("usda-1999630");
  });

  it("keeps the expanded records out of the curated list", () => {
    const curatedIds = new Set(FOODS.map((f) => f.id));
    for (const food of EXPANDED_FOODS) {
      expect(curatedIds.has(food.id)).toBe(false);
    }
    expect(EXPANDED_FOODS.length).toBeGreaterThan(8000);
    expect(CATALOG_FOODS.length).toBe(FOODS.length + EXPANDED_FOODS.length);
  });

  it("gives every catalogue record a unique id and a resolvable food", () => {
    const ids = CATALOG_FOODS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    const resolve = getFoodResolver([]);
    for (const food of CATALOG_FOODS) {
      expect(resolve(food.id)).toBeDefined();
    }
  });

  it("resolves a curated food, a branded record and an expanded record", () => {
    const resolve = getFoodResolver([]);
    expect(resolve("usda-173904")?.name).toBe("Rolled oats, dry");
    expect(resolve(SIGNATURE_FARMS)?.fdcId).toBe(2378255);
    expect(resolve("usda-171790")?.name).toBe("Beef, ground, 95% lean meat / 5% fat, raw");
  });

  it("keeps the curated values identical to the same SR Legacy source row", () => {
    // The curated catalogue and the generated catalogue are two readings of
    // one release. Every curated SR Legacy value must still be the source
    // value. (The two curated Foundation records come from that release.)
    for (const food of FOODS) {
      if (food.fdcId === undefined) continue;
      if (food.fdcId === 1999630 || food.fdcId === 2346384) continue;
      const row = srLegacyRow(food.fdcId);
      for (const [nutrient, amount] of Object.entries(food.per100g)) {
        expect(row.per100g[nutrient]).toBe(amount);
      }
    }
  });
});

describe("the 40-column registry join", () => {
  it("keeps an explicit source zero as zero", () => {
    const oats = CATALOG_MAP["usda-173904"];
    expect(oats.per100g.vitaminC).toBe(0);
    expect(oats.per100g.vitaminD).toBe(0);
  });

  it("keeps a nutrient the source does not report as unknown, not zero", () => {
    const tuna = CATALOG_MAP["usda-171986"];
    expect(tuna.per100g.vitaminD).toBeUndefined();
    const row = srLegacyRow(171986);
    expect(row.values[NUTRIENTS.findIndex((n) => n.id === "vitaminD")]).toBe("");
  });

  it("never substitutes another form for a registry nutrient", () => {
    // The branded records report vitamin D in IU (nutrient 324). The
    // registry carries mcg (nutrient 328), so vitamin D stays unknown.
    for (const food of BRANDED_FOODS) {
      expect(food.per100g.vitaminD).toBeUndefined();
    }
    // Folate is only ever carried as DFE (nutrient 435).
    const foundation = EXPANDED_FOODS.filter((f) => f.dataset === "foundation");
    expect(foundation.length).toBeGreaterThan(400);
    for (const food of foundation) {
      expect(food.per100g.folateDfe).toBeUndefined();
    }
  });

  it("joins every registry nutrient by its own source row", () => {
    const record = srLegacyRow(173735); // black beans, cooked
    expect(record.per100g.energy).toBe(132);
    expect(record.per100g.protein).toBe(8.86);
    expect(record.per100g.choline).toBe(32.6);
    const beans = CATALOG_MAP["usda-173735"];
    expect(beans.per100g.energy).toBe(132);
    expect(beans.per100g.choline).toBe(32.6);
  });
});

describe("the verified branded records", () => {
  it("keeps both 96% lean ground beef labels as separate records", () => {
    const farms = CATALOG_MAP[SIGNATURE_FARMS];
    const ibp = CATALOG_MAP[IBP];
    expect(farms.fdcId).toBe(2378255);
    expect(ibp.fdcId).toBe(2618266);
    expect(farms.per100g.energy).toBe(133);
    expect(ibp.per100g.energy).toBe(125);
    expect(farms.name).not.toBe(ibp.name === "" ? "" : "x");
  });

  it("shows the brand and the record type under the name", () => {
    expect(sourceLineFor(CATALOG_MAP[SIGNATURE_FARMS])).toBe(
      "Signature Farms \u00b7 USDA branded label",
    );
    expect(sourceLineFor(CATALOG_MAP[IBP])).toBe("IBP \u00b7 USDA branded label");
    expect(sourceLineFor(CATALOG_MAP["usda-173904"])).toBe("USDA \u00b7 SR Legacy");
    expect(sourceLineFor(CATALOG_MAP["usda-1999630"])).toBe("USDA \u00b7 Foundation Foods");
  });

  it("keeps the raw source description of a branded label", () => {
    expect(CATALOG_MAP[SIGNATURE_FARMS].description).toBe("96% LEAN/4% FAT GROUND BEEF");
    expect(CATALOG_MAP[IBP].description).toBe("96% LEAN/4% FAT GROUND BEEF");
  });
});

describe("search normalization", () => {
  it("reads a lean/fat ratio out of every way of writing it", () => {
    expect(parseRatioHint("96 lean ground beef")).toEqual({ lean: 96 });
    expect(parseRatioHint("ground beef 96% lean")).toEqual({ lean: 96 });
    expect(parseRatioHint("96/4 ground beef")).toEqual({ lean: 96, fat: 4 });
    expect(parseRatioHint("ground beef 96 lean")).toEqual({ lean: 96 });
  });

  it("reads the ratio a food states", () => {
    expect(foodRatio("96% lean / 4% fat")).toEqual({ lean: 96, fat: 4 });
    expect(foodRatio("90% lean meat / 10% fat, raw")).toEqual({ lean: 90, fat: 10 });
    expect(foodRatio("Beef, ground, 97% lean meat /3% fat, patty, cooked, broiled")).toEqual({
      lean: 97,
      fat: 3,
    });
    expect(foodRatio("Rolled oats, dry")).toEqual({});
  });

  it("matches in any word order", () => {
    const a = filterFoods(CATALOG_FOODS, "ground beef 96 lean", "all");
    const b = filterFoods(CATALOG_FOODS, "lean 96 beef ground", "all");
    expect(a.slice(0, 2).map((f) => f.id)).toEqual([SIGNATURE_FARMS, IBP]);
    expect(b.slice(0, 2).map((f) => f.id)).toEqual([SIGNATURE_FARMS, IBP]);
  });

  it("finds the exact 96% lean records for every query form", () => {
    for (const query of [
      "96 lean ground beef",
      "ground beef 96% lean",
      "96/4 ground beef",
      "ground beef 96 lean",
    ]) {
      const hits = filterFoods(CATALOG_FOODS, query, "all");
      expect(hits.slice(0, 2).map((f) => f.id)).toEqual([SIGNATURE_FARMS, IBP]);
    }
  });

  it("puts the exact 96% lean records ahead of nearby ratios", () => {
    const hits = filterFoods(CATALOG_FOODS, "96 lean ground beef", "all");
    const ids = hits.map((f) => f.id);
    expect(ids.indexOf(SIGNATURE_FARMS)).toBeLessThan(ids.indexOf("usda-171790")); // 95% lean
    expect(ids.indexOf(SIGNATURE_FARMS)).toBeLessThan(ids.indexOf("usda-173111")); // 97% lean
    // The nearby ratios are still found, they simply come later.
    expect(ids).toContain("usda-171790");
    expect(ids).toContain("usda-173111");
  });

  it("separates raw from cooked ground beef", () => {
    const hits = filterFoods(CATALOG_FOODS, "ground beef 90% lean", "all").map((f) => f.name);
    expect(hits.some((name) => name.endsWith(", raw"))).toBe(true);
    expect(hits.some((name) => name.includes("cooked"))).toBe(true);
    const raw = CATALOG_MAP["usda-174030"];
    const cooked = CATALOG_MAP["usda-174031"];
    expect(raw.name).toBe("Beef, ground, 90% lean meat / 10% fat, raw");
    expect(cooked.name).toBe("Beef, ground, 90% lean meat / 10% fat, patty, cooked, broiled");
    expect(raw.per100g.energy).not.toBe(cooked.per100g.energy);
  });

  it("finds the common foods the design names", () => {
    const cases: [string, string][] = [
      ["oats", "usda-173904"], // Rolled oats, dry
      ["rolled oats", "usda-173904"],
      ["cooked rice", "usda-169704"], // Brown rice, cooked
      ["chicken breast", "usda-171477"], // Chicken breast, roasted
      ["greek yogurt", "usda-170894"], // Yogurt, Greek, plain, nonfat
      ["plain yogurt", "usda-170886"], // Plain yogurt
      ["eggs", "usda-173424"], // Egg, hard-boiled
      ["bananas", "usda-173944"], // Banana
      ["strawberries", "usda-167762"], // Strawberries, raw
      ["broccoli", "usda-169967"], // Broccoli, cooked
      ["black beans", "usda-173735"], // Black beans, cooked
    ];
    for (const [query, id] of cases) {
      const ids = filterFoods(CATALOG_FOODS, query, "all").map((f) => f.id);
      expect(ids, query).toContain(id);
    }
  });

  it("leads every staple query with the food itself", () => {
    // The design's representative searches, each answered by the food the
    // query names and not by a record that merely mentions it.
    const cases: [string, string][] = [
      ["chicken", "usda-171477"], // Chicken breast, roasted
      ["oats", "usda-173904"], // Rolled oats, dry
      ["rolled oats", "usda-173904"],
      ["cooked rice", "usda-169704"], // Brown rice, cooked
      ["chicken breast", "usda-171477"], // Chicken breast, roasted
      ["eggs", "usda-173424"], // Egg, hard-boiled
      ["bananas", "usda-173944"], // Banana
      ["strawberries", "usda-167762"], // Strawberries, raw
      ["broccoli", "usda-169967"], // Broccoli, cooked
      ["black beans", "usda-173735"], // Black beans, cooked
    ];
    for (const [query, id] of cases) {
      const hits = filterFoods(CATALOG_FOODS, query, "all");
      expect(hits[0]?.id, query).toBe(id);
    }
  });

  it("leads beef with plain ground beef, a USDA record before a brand nobody named", () => {
    // Without a brand in the query the USDA reference record comes first;
    // the verified 96% lean labels still lead their ratio and brand queries.
    const top = filterFoods(CATALOG_FOODS, "beef", "all")[0];
    expect(top?.name).toMatch(/^Beef, ground, \d+% lean meat \/ \d+% fat, raw$/);
    expect(top?.brand).toBeUndefined();
    const signature = filterFoods(CATALOG_FOODS, "signature farms beef", "all")[0];
    expect(signature?.id).toBe(SIGNATURE_FARMS);
  });

  it("answers egg and eggs with the egg record", () => {
    for (const query of ["egg", "eggs"]) {
      const hits = filterFoods(CATALOG_FOODS, query, "all");
      expect(hits[0]?.id, query).toBe("usda-173424"); // Egg, hard-boiled
      expect(hits[0]?.name, query).toBe("Egg, hard-boiled");
    }
  });

  it("keeps a record that only mentions eggs below the egg records", () => {
    const ids = filterFoods(CATALOG_FOODS, "eggs", "all").map((f) => f.id);
    // "Fish, whitefish, eggs (Alaska Native)" is a legitimate hit and stays
    // available, but it is not an egg.
    expect(ids).toContain("usda-167643");
    expect(ids.indexOf("usda-167643")).toBeGreaterThan(ids.indexOf("usda-173424"));
  });

  it("answers banana and bananas with the banana record", () => {
    for (const query of ["banana", "bananas"]) {
      const hits = filterFoods(CATALOG_FOODS, query, "all");
      expect(hits[0]?.id, query).toBe("usda-173944"); // Banana
      expect(hits[0]?.name, query).toBe("Banana");
    }
  });

  it("keeps a record that only mentions bananas below the banana record", () => {
    const ids = filterFoods(CATALOG_FOODS, "bananas", "all").map((f) => f.id);
    // "Babyfood, fruit, bananas and pineapple with tapioca, junior" is a
    // legitimate hit and stays available, but it is not a banana.
    expect(ids).toContain("usda-170953");
    expect(ids.indexOf("usda-170953")).toBeGreaterThan(ids.indexOf("usda-173944"));
  });

  it("answers greek yogurt with a plain Greek yogurt", () => {
    const hits = filterFoods(CATALOG_FOODS, "greek yogurt", "all");
    const top = hits[0];
    // A plain record, not a flavoured or branded one.
    expect(top?.name).toMatch(/^Yogurt, Greek, plain/);
    expect(top?.name).not.toMatch(/CHOBANI/);
    // The branded, flavoured record is still found, just further down.
    const ids = hits.map((f) => f.id);
    expect(ids).toContain("usda-170864");
    expect(ids.indexOf("usda-170864")).toBeGreaterThan(0);
  });

  it("returns nothing for a search the catalogue cannot answer", () => {
    expect(filterFoods(CATALOG_FOODS, "96 lean mystery food", "all")).toEqual([]);
    expect(filterFoods(CATALOG_FOODS, "zzzz-not-a-food", "all")).toEqual([]);
  });

  it("keeps My foods to the foods the user entered", () => {
    const custom = {
      id: "custom-test",
      name: "My fortified oat drink",
      source: "label" as const,
      per100g: {},
      servings: [],
      custom: true,
    };
    const catalogue = [...FOODS.slice(0, 5), custom];
    expect(filterFoods(catalogue, "", "my").map((f) => f.id)).toEqual([custom.id]);
    expect(filterFoods(catalogue, "rice", "my")).toEqual([]);
  });

  it("ranks salmon fish ahead of fish oil for 'salmon'", () => {
    const salmon = { id: "salmon", name: "Salmon", source: "usda" as const, per100g: {}, servings: [], custom: false };
    const oil = { id: "fish-oil-salmon", name: "Fish oil, salmon", source: "usda" as const, per100g: {}, servings: [], custom: false };
    const hits = filterFoods([oil, salmon], "salmon", "all");
    expect(hits[0]?.name).toBe("Salmon");
  });

  it("caps the output the screen renders", () => {
    expect(MAX_SEARCH_RESULTS).toBeGreaterThan(0);
    expect(MAX_SEARCH_RESULTS).toBeLessThan(CATALOG_FOODS.length);
  });

  it("promotes the strongest usual food for a query to the top", () => {
    const before = filterFoods(CATALOG_FOODS, "eggs", "all").map((f) => f.id);
    const usualId = before[before.length - 1]; // a match that ranks low on its own
    const after = filterFoods(CATALOG_FOODS, "eggs", "all", {
      usual: new Map([[usualId, 2]]),
    }).map((f) => f.id);
    expect(after[0]).toBe(usualId);
    // Everything else keeps its order.
    expect(after.slice(1)).toEqual(before.filter((id) => id !== usualId));
  });

  it("with no usual picks the ranking is unchanged", () => {
    const plain = filterFoods(CATALOG_FOODS, "eggs", "all").map((f) => f.id);
    const empty = filterFoods(CATALOG_FOODS, "eggs", "all", { usual: new Map() }).map((f) => f.id);
    expect(empty).toEqual(plain);
  });

  it("a usual pick for one query leaves a different query's ranking alone", () => {
    const plain = filterFoods(CATALOG_FOODS, "bananas", "all").map((f) => f.id);
    // The picks belong to the eggs query; passing them to bananas would be wrong,
    // so this checks that only the foods the caller marks as usual move.
    const unmarked = filterFoods(CATALOG_FOODS, "bananas", "all", {
      usual: new Map([["usda-no-such-food", 3]]),
    }).map((f) => f.id);
    expect(unmarked).toEqual(plain);
  });
});
