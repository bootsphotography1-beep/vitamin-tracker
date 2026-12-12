// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  FOUND_TTL_MS,
  NOT_FOUND_TTL_MS,
  cacheRowFor,
  createRateLimiter,
  decideCache,
  exactMatches,
  normalizeCode,
  searchSpellings,
  sameGtin,
  slimFdcItem,
  type CacheRow,
} from "../supabase/functions/usda-barcode/logic.ts";

const UPC_A = "070847811169"; // valid GS1 check digit, 12 digits
const EAN_13_FORM = "0070847811169";
const GTIN_14_FORM = "00070847811169";
const UPC_A_2 = "038000138416";
const UPC_A_3 = "021130163502";
const BAD_CHECK = "070847811160";
const EAN_8 = "96385074"; // valid EAN-8 check digit

const NOW = Date.parse("2026-12-12T00:00:00.000Z");

function okCode(raw: string) {
  const code = normalizeCode(raw);
  if (!code.ok) throw new Error(`expected ${raw} to normalize`);
  return code;
}

describe("normalizeCode", () => {
  it("gives the same 14-digit key for the 12, 13 and 14 digit spellings of one UPC-A", () => {
    expect(okCode(UPC_A).gtin14).toBe(GTIN_14_FORM);
    expect(okCode(EAN_13_FORM).gtin14).toBe(GTIN_14_FORM);
    expect(okCode(GTIN_14_FORM).gtin14).toBe(GTIN_14_FORM);
  });

  it("keeps the digits as sent, leading zeros included", () => {
    const code = okCode(EAN_13_FORM);
    expect(code.original).toBe(EAN_13_FORM);
    expect(code.isEan8).toBe(false);
    expect(okCode(UPC_A).original.startsWith("0")).toBe(true);
  });

  it("strips spaces and dashes before validating", () => {
    const code = normalizeCode("0708 4781-1169");
    expect(code).toEqual({ ok: true, original: UPC_A, gtin14: GTIN_14_FORM, isEan8: false });
  });

  it("accepts an EAN-8 and marks it as such", () => {
    const code = okCode(EAN_8);
    expect(code.isEan8).toBe(true);
    expect(code.gtin14).toBe("00000096385074");
  });

  it("rejects an empty string, and a string of only separators, as empty", () => {
    expect(normalizeCode("")).toEqual({ ok: false, reason: "empty" });
    expect(normalizeCode("  -  ")).toEqual({ ok: false, reason: "empty" });
  });

  it("rejects a number, because it would lose leading zeros", () => {
    expect(normalizeCode(70847811169)).toEqual({ ok: false, reason: "non_digit" });
  });

  it("rejects non-digit characters", () => {
    expect(normalizeCode("07084781116X")).toEqual({ ok: false, reason: "non_digit" });
    expect(normalizeCode("0708478.1169")).toEqual({ ok: false, reason: "non_digit" });
  });

  it("rejects lengths other than 8, 12, 13 or 14", () => {
    expect(normalizeCode("1234567")).toEqual({ ok: false, reason: "unsupported_length" });
    expect(normalizeCode("12345678901")).toEqual({ ok: false, reason: "unsupported_length" });
    expect(normalizeCode("123456789012345")).toEqual({ ok: false, reason: "unsupported_length" });
  });

  it("rejects a bad check digit", () => {
    expect(normalizeCode(BAD_CHECK)).toEqual({ ok: false, reason: "check_digit_invalid" });
  });

  it("accepts the other real codes used in the tests", () => {
    expect(okCode(UPC_A_2).gtin14).toBe("00038000138416");
    expect(okCode(UPC_A_3).gtin14).toBe("00021130163502");
  });
});

describe("searchSpellings", () => {
  it("puts the scanned spelling first, then the 14-digit form", () => {
    const spellings = searchSpellings(okCode(UPC_A));
    expect(spellings[0]).toBe(UPC_A);
    expect(spellings[1]).toBe(GTIN_14_FORM);
  });

  it("gives [12-digit, 14-digit, 13-digit] for a UPC-A", () => {
    expect(searchSpellings(okCode(UPC_A))).toEqual([UPC_A, GTIN_14_FORM, EAN_13_FORM]);
  });

  it("gives only [8-digit, 14-digit] for an EAN-8", () => {
    expect(searchSpellings(okCode(EAN_8))).toEqual([EAN_8, "00000096385074"]);
  });
});

describe("sameGtin", () => {
  it("treats a 12-digit and a 14-digit spelling of one trade item as equal", () => {
    expect(sameGtin(GTIN_14_FORM, UPC_A)).toBe(true);
    expect(sameGtin(GTIN_14_FORM, GTIN_14_FORM)).toBe(true);
  });

  it("is false for a different code", () => {
    expect(sameGtin(GTIN_14_FORM, UPC_A_2)).toBe(false);
  });

  it("is false for a non-string value", () => {
    expect(sameGtin(GTIN_14_FORM, undefined)).toBe(false);
    expect(sameGtin(GTIN_14_FORM, 70847811169)).toBe(false);
    expect(sameGtin(GTIN_14_FORM, null)).toBe(false);
  });
});

describe("slimFdcItem", () => {
  it("drops a hollow record", () => {
    expect(slimFdcItem(null)).toBeNull();
    expect(slimFdcItem("food")).toBeNull();
    expect(slimFdcItem([1, 2])).toBeNull();
    expect(slimFdcItem({ description: "no id" })).toBeNull();
    expect(slimFdcItem({ fdcId: "123", description: "string id" })).toBeNull();
    expect(slimFdcItem({ fdcId: 0, description: "zero id" })).toBeNull();
    expect(slimFdcItem({ fdcId: 1.5, description: "fraction" })).toBeNull();
    expect(slimFdcItem({ fdcId: 7 })).toBeNull();
    expect(slimFdcItem({ fdcId: 7, description: "   " })).toBeNull();
  });

  it("keeps only the fields the app reads", () => {
    const item = slimFdcItem({
      fdcId: 42,
      description: "  Cola  ",
      dataType: "Branded",
      brandOwner: "Example Owner",
      gtinUpc: UPC_A,
      score: 999,
      foodAttributes: [{ id: 1 }],
      labelNutrients: { fat: { value: 1 } },
      foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL", nutrientId: 1008, extra: "x" }],
      foodMeasures: [{ disseminationText: "1 can", gramWeight: 355, measureUnitName: "can" }],
    });
    expect(item).toEqual({
      fdcId: 42,
      description: "Cola",
      dataType: "Branded",
      brandOwner: "Example Owner",
      gtinUpc: UPC_A,
      foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }],
      foodMeasures: [{ disseminationText: "1 can", gramWeight: 355 }],
    });
  });

  it("drops negative, NaN and infinite nutrient values", () => {
    const item = slimFdcItem({
      fdcId: 1,
      description: "Snack",
      foodNutrients: [
        { nutrientNumber: "203", value: 5 },
        { nutrientNumber: "204", value: -1 },
        { nutrientNumber: "205", value: Number.NaN },
        { nutrientNumber: "206", value: Number.POSITIVE_INFINITY },
        { nutrientNumber: "207", value: "3" },
      ],
    });
    expect(item?.foodNutrients).toEqual([{ nutrientNumber: "203", value: 5 }]);
  });

  it("caps foodMeasures at 6", () => {
    const measures = Array.from({ length: 10 }, (_, i) => ({ disseminationText: `m${i}`, gramWeight: i + 1 }));
    const item = slimFdcItem({ fdcId: 1, description: "Bar", foodMeasures: measures });
    expect(item?.foodMeasures).toHaveLength(6);
    expect(item?.foodMeasures[5]).toEqual({ disseminationText: "m5", gramWeight: 6 });
  });
});

describe("exactMatches", () => {
  it("drops keyword hits whose GTIN is a different code", () => {
    const payload = {
      foods: [
        { fdcId: 1, description: "Exact", gtinUpc: UPC_A, foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }] },
        { fdcId: 2, description: "Keyword hit", gtinUpc: UPC_A_2, foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }] },
      ],
    };
    expect(exactMatches(GTIN_14_FORM, payload).map((f) => f.fdcId)).toEqual([1]);
  });

  it("dedupes by fdcId", () => {
    const payload = {
      foods: [
        { fdcId: 5, description: "First", gtinUpc: UPC_A, foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }] },
        { fdcId: 5, description: "Second copy", gtinUpc: EAN_13_FORM, foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }] },
      ],
    };
    const hits = exactMatches(GTIN_14_FORM, payload);
    expect(hits).toHaveLength(1);
    expect(hits[0].description).toBe("First");
  });

  it("returns nothing for a payload without a foods array", () => {
    expect(exactMatches(GTIN_14_FORM, null)).toEqual([]);
    expect(exactMatches(GTIN_14_FORM, { foods: "nope" })).toEqual([]);
  });
});

describe("decideCache", () => {
  const found: CacheRow = {
    gtin: GTIN_14_FORM,
    foods: [{ fdcId: 1, description: "Cola", foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }], foodMeasures: [] }],
    not_found: false,
    fetched_at: new Date(NOW).toISOString(),
    expires_at: new Date(NOW + FOUND_TTL_MS).toISOString(),
  };

  it("is a miss when there is no row", () => {
    expect(decideCache(null, NOW)).toEqual({ kind: "miss", reason: "no-row" });
    expect(decideCache(undefined, NOW)).toEqual({ kind: "miss", reason: "no-row" });
  });

  it("is a miss when the row has expired", () => {
    expect(decideCache({ ...found, expires_at: new Date(NOW - 1).toISOString() }, NOW)).toEqual({
      kind: "miss",
      reason: "expired",
    });
    expect(decideCache(found, NOW + FOUND_TTL_MS)).toEqual({ kind: "miss", reason: "expired" });
  });

  it("is a miss, not an error, when expires_at cannot be parsed", () => {
    expect(decideCache({ ...found, expires_at: "not a date" }, NOW)).toEqual({
      kind: "miss",
      reason: "unreadable",
    });
  });

  it("is a hit for a fresh found row, with the foods slimmed", () => {
    const decision = decideCache(found, NOW);
    expect(decision.kind).toBe("hit");
    if (decision.kind === "hit") expect(decision.foods.map((f) => f.fdcId)).toEqual([1]);
  });

  it("is a negative-hit for a fresh not-found row", () => {
    const row: CacheRow = { ...found, foods: null, not_found: true, expires_at: new Date(NOW + NOT_FOUND_TTL_MS).toISOString() };
    expect(decideCache(row, NOW)).toEqual({ kind: "negative-hit" });
  });

  it("is a miss when a found row has empty or garbage foods", () => {
    expect(decideCache({ ...found, foods: [] }, NOW)).toEqual({ kind: "miss", reason: "unreadable" });
    expect(decideCache({ ...found, foods: "garbage" }, NOW)).toEqual({ kind: "miss", reason: "unreadable" });
    expect(decideCache({ ...found, foods: [{ nope: 1 }, null] }, NOW)).toEqual({ kind: "miss", reason: "unreadable" });
  });
});

describe("cacheRowFor", () => {
  it("writes a found row with the 30-day TTL", () => {
    const foods = [{ fdcId: 1, description: "Cola", foodNutrients: [{ nutrientNumber: "208", value: 140, unitName: "KCAL" }], foodMeasures: [] }];
    const row = cacheRowFor(GTIN_14_FORM, foods, NOW);
    expect(FOUND_TTL_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(row).toEqual({
      gtin: GTIN_14_FORM,
      foods: [{ fdcId: 1, description: "Cola", n: { "208": 140 } }],
      not_found: false,
      fetched_at: new Date(NOW).toISOString(),
      expires_at: new Date(NOW + FOUND_TTL_MS).toISOString(),
    });
  });

  it("writes a not-found row with foods null and the 1-day TTL", () => {
    const row = cacheRowFor(GTIN_14_FORM, [], NOW);
    expect(row.foods).toBeNull();
    expect(row.not_found).toBe(true);
    expect(row.expires_at).toBe(new Date(NOW + NOT_FOUND_TTL_MS).toISOString());
    expect(NOT_FOUND_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(NOT_FOUND_TTL_MS).toBeLessThan(FOUND_TTL_MS);
  });
});

describe("createRateLimiter", () => {
  it("allows `limit` calls in the window and blocks the next", () => {
    const limiter = createRateLimiter(2, 60_000);
    expect(limiter.allow("a", NOW)).toBe(true);
    expect(limiter.allow("a", NOW + 1)).toBe(true);
    expect(limiter.allow("a", NOW + 2)).toBe(false);
  });

  it("allows again once the window has passed", () => {
    const limiter = createRateLimiter(2, 60_000);
    expect(limiter.allow("a", NOW)).toBe(true);
    expect(limiter.allow("a", NOW)).toBe(true);
    expect(limiter.allow("a", NOW + 1_000)).toBe(false);
    expect(limiter.allow("a", NOW + 60_000)).toBe(true);
  });

  it("keeps keys independent", () => {
    const limiter = createRateLimiter(1, 60_000);
    expect(limiter.allow("a", NOW)).toBe(true);
    expect(limiter.allow("a", NOW)).toBe(false);
    expect(limiter.allow("b", NOW)).toBe(true);
  });
});
