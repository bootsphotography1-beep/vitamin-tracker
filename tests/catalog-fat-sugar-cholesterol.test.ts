import { describe, expect, it } from "vitest";
import { CATALOG_MAP, EXPANDED_FOODS } from "../src/data/catalog";
import { FOUNDATION_BLOB } from "../src/data/foundationCatalog";
import { NUTRIENTS } from "../src/data/nutrients";
import { SR_LEGACY_BLOB } from "../src/data/srLegacyCatalog";
import { netCarbsOf } from "../src/lib/netCarbs";

// Source values read from the USDA SR Legacy 2018-04 CSV release
// (nutrient numbers 606, 645, 646, 605, 269, 601), per 100 g.
describe("saturated, mono, poly, trans fat, sugar and cholesterol in the catalogue", () => {
  it("carries the source values for butter, salted", () => {
    expect(CATALOG_MAP["usda-173410"].per100g).toMatchObject({
      saturatedFat: 51.368,
      monounsaturatedFat: 21.021,
      polyunsaturatedFat: 3.043,
      transFat: 3.278,
      sugar: 0.06,
      cholesterol: 215,
    });
  });

  it("carries the source values for whole milk and keeps its missing trans fat unknown", () => {
    const milk = CATALOG_MAP["usda-171265"].per100g;
    expect(milk).toMatchObject({
      saturatedFat: 1.865,
      monounsaturatedFat: 0.812,
      polyunsaturatedFat: 0.195,
      sugar: 5.05,
      cholesterol: 10,
    });
    expect("transFat" in milk).toBe(false);
  });

  it("carries the source values for a raw whole egg", () => {
    expect(CATALOG_MAP["usda-171287"].per100g).toMatchObject({
      saturatedFat: 3.126,
      monounsaturatedFat: 3.658,
      polyunsaturatedFat: 1.911,
      transFat: 0.038,
      sugar: 0.37,
      cholesterol: 372,
    });
  });

  it("stores 40 value columns per blob row and leaves netCarbs out of the blobs", () => {
    for (const blob of [SR_LEGACY_BLOB, FOUNDATION_BLOB]) {
      for (const line of blob.split("\n")) {
        expect(line.split("|")[4].split(",").length).toBe(40);
      }
    }
    expect(NUTRIENTS[40].id).toBe("netCarbs");
  });

  it("populates the new nutrients on Foundation records too", () => {
    const foundation = EXPANDED_FOODS.filter((f) => f.dataset === "foundation");
    for (const id of ["saturatedFat", "monounsaturatedFat", "polyunsaturatedFat", "transFat", "sugar", "cholesterol"] as const) {
      expect(foundation.some((f) => typeof f.per100g[id] === "number"), id).toBe(true);
    }
  });

  it("keeps a source zero as 0 and never turns unknown into 0", () => {
    const zeroes = EXPANDED_FOODS.filter((f) => f.per100g.cholesterol === 0);
    expect(zeroes.length).toBeGreaterThan(0);
    const unknown = EXPANDED_FOODS.filter((f) => f.dataset === "sr-legacy" && f.per100g.transFat === undefined);
    expect(unknown.length).toBeGreaterThan(0);
    for (const f of unknown) expect(Object.prototype.hasOwnProperty.call(f.per100g, "transFat")).toBe(false);
  });
});

describe("net carbs", () => {
  it("is carbohydrates minus fiber, derived at load time", () => {
    // Wheat flour, white, all-purpose, unenriched: carbs 76.31, fiber 2.7.
    expect(CATALOG_MAP["usda-169761"].per100g.netCarbs).toBeCloseTo(73.61, 2);
    // Branded records are static source data, not parsed from the blobs.
    for (const f of EXPANDED_FOODS.filter((x) => x.dataset !== "branded")) {
      const c = f.per100g.carbohydrates;
      if (typeof c !== "number") {
        expect(f.per100g.netCarbs, f.id).toBeUndefined();
      } else {
        expect(f.per100g.netCarbs, f.id).toBe(netCarbsOf(c, f.per100g.fiber));
        expect(f.per100g.netCarbs!, f.id).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("is never negative, counts unknown fiber as zero and is null when carbs are unknown", () => {
    expect(netCarbsOf(10, 12)).toBe(0);
    expect(netCarbsOf(10, undefined)).toBe(10);
    expect(netCarbsOf(undefined, 3)).toBeNull();
    expect(netCarbsOf(null, null)).toBeNull();
  });
});
