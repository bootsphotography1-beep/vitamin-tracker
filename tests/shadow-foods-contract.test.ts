/* Shadow foods · the Blood Buddy ↔ Mike contract fixture (docs/contracts/food_suggestions.v1.json).
 * The fixture is byte-identical in the Blood Buddy and Mike repos; its SHA-256 is in the sidecar. Synthetic data only. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SHADOW_FOOD_MEALS,
  SHADOW_FOOD_SOURCE,
  SHADOW_FOOD_STATUSES,
  shadowFoodFromRow,
  type ShadowFood,
  type ShadowFoodRow,
} from "../src/lib/shadowFoods/types";

// Repo root is the working directory, as in the other tests under tests/ (`npx vitest run` from the repo root).
const CONTRACTS_DIR = join(process.cwd(), "docs/contracts");
const FIXTURE_NAME = "food_suggestions.v1.json";
const FIXTURE_PATH = join(CONTRACTS_DIR, FIXTURE_NAME);

type UpsertItem = Record<string, unknown>;
type Fixture = {
  _meta: { contract: string; version: number; equality_note: string };
  rows: ShadowFoodRow[];
  ignored_rows: unknown[];
  upsert_payload: UpsertItem[];
  expected_shadow_foods: ShadowFood[];
};

const fixtureBytes = readFileSync(FIXTURE_PATH);
const fixture = JSON.parse(fixtureBytes.toString("utf8")) as Fixture;

/** The only keys Blood Buddy may send in an upsert (see BloodBuddyKit FoodSuggestion.swift). */
const UPSERT_KEYS = new Set([
  "for_date",
  "meal",
  "food_name",
  "search_term",
  "fdc_id",
  "replaces_food_name",
  "reason",
  "source",
]);
/** Fragments no key in the contract may contain: no serving, grams, portion, quantity, blood type or health field. */
const FORBIDDEN_KEY_WORD = /gram|serving|portion|quantity|blood|abo|health/i;

function allKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(allKeys);
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, child]) => [key, ...allKeys(child)]);
  }
  return [];
}

describe("food_suggestions.v1.json · sidecar and README", () => {
  it("the fixture's SHA-256 equals the sidecar hash, and the sidecar names the fixture", () => {
    const [hash, name] = readFileSync(join(CONTRACTS_DIR, `${FIXTURE_NAME}.sha256`), "utf8").trim().split(/\s+/);
    expect(name).toBe(FIXTURE_NAME);
    expect(createHash("sha256").update(fixtureBytes).digest("hex")).toBe(hash);
  });

  it("the README and the sidecar exist", () => {
    expect(existsSync(join(CONTRACTS_DIR, "README.md"))).toBe(true);
    expect(existsSync(join(CONTRACTS_DIR, `${FIXTURE_NAME}.sha256`))).toBe(true);
  });

  it("the equality note names the sidecar", () => {
    expect(fixture._meta.equality_note).toBe(
      "This file must be byte-for-byte identical in the Blood Buddy and Mike repos; SHA-256 is in food_suggestions.v1.json.sha256",
    );
  });
});

describe("rows · PostgREST rows map to shadow foods", () => {
  it("there is one expected shadow food per row", () => {
    expect(fixture.expected_shadow_foods).toHaveLength(fixture.rows.length);
  });

  fixture.rows.forEach((row, index) => {
    it(`rows[${index}] maps to expected_shadow_foods[${index}]`, () => {
      expect(shadowFoodFromRow(row)).toStrictEqual(fixture.expected_shadow_foods[index]);
    });
  });

  it("the rows cover every status, every meal and null, a numeric and a null fdc_id, and null and set optionals", () => {
    const rows = fixture.rows;
    for (const status of SHADOW_FOOD_STATUSES) expect(rows.some((r) => r.status === status)).toBe(true);
    for (const meal of [...SHADOW_FOOD_MEALS, null]) expect(rows.some((r) => r.meal === meal)).toBe(true);
    expect(rows.some((r) => typeof r.fdc_id === "number")).toBe(true);
    expect(rows.some((r) => r.fdc_id === null)).toBe(true);
    expect(rows.some((r) => r.replaces_food_name === null)).toBe(true);
    expect(rows.some((r) => typeof r.replaces_food_name === "string")).toBe(true);
    expect(rows.some((r) => r.reason === null)).toBe(true);
    expect(rows.some((r) => typeof r.reason === "string")).toBe(true);
  });
});

describe("ignored_rows · Mike drops these", () => {
  fixture.ignored_rows.forEach((row, index) => {
    it(`ignored_rows[${index}] gives null`, () => {
      expect(shadowFoodFromRow(row as ShadowFoodRow)).toBeNull();
    });
  });
});

describe("upsert_payload · what Blood Buddy sends", () => {
  fixture.upsert_payload.forEach((item, index) => {
    it(`upsert_payload[${index}] has only allowed keys, a known meal or null, the blood-buddy source and no portion-like key`, () => {
      for (const key of Object.keys(item)) {
        expect(UPSERT_KEYS.has(key), `unexpected key ${key}`).toBe(true);
        expect(FORBIDDEN_KEY_WORD.test(key), `key ${key} is portion-like`).toBe(false);
      }
      const meal = item.meal ?? null;
      expect(meal === null || (SHADOW_FOOD_MEALS as readonly unknown[]).includes(meal)).toBe(true);
      expect(item.source).toBe(SHADOW_FOOD_SOURCE);
      // The key is always present, null when the id is not a canonical id in int4 range, so a bulk upsert never unions keys.
      expect("fdc_id" in item).toBe(true);
      const fdc = item.fdc_id;
      expect(fdc === null || (Number.isSafeInteger(fdc) && (fdc as number) >= 1 && (fdc as number) <= 2147483647)).toBe(true);
    });
  });
});

describe("upsert_payload · one key set for the whole batch", () => {
  it("every item has exactly the same keys", () => {
    const keySets = new Set(fixture.upsert_payload.map((item) => Object.keys(item).sort().join(",")));
    expect(keySets.size).toBe(1);
  });

  it("covers a null fdc_id, the largest int4 id as a number, and an out-of-range id sent as null", () => {
    const ids = fixture.upsert_payload.map((item) => item.fdc_id);
    expect(ids).toContain(null);
    expect(ids).toContain(2147483647);
    expect(ids.every((id) => id === null || typeof id === "number")).toBe(true);
    expect(ids).not.toContain(2147483648);
    expect(ids).not.toContain(0);
  });
});

describe("the whole fixture · no portion-like key", () => {
  it("no key anywhere contains a serving, gram, portion, quantity, blood or health word", () => {
    const keys = allKeys(fixture);
    expect(keys.length).toBeGreaterThan(20);
    expect(keys.filter((key) => FORBIDDEN_KEY_WORD.test(key))).toEqual([]);
  });
});
