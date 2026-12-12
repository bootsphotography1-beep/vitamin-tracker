import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG_FOODS, CATALOG_MAP } from "../src/data/catalog";
import { filterFoods } from "../src/lib/search";
import { evaluateIntent, type IntentFixture, type SearchFn } from "../scripts/searchIntentEval";

const fixture = JSON.parse(
  readFileSync(join(__dirname, "fixtures/search-intent-queries.json"), "utf8"),
) as IntentFixture;
const catalog = [...CATALOG_FOODS];
const search = filterFoods as unknown as SearchFn;

describe("intent fixture", () => {
  it("names real catalogue records, by their current names", () => {
    const named = [
      ...fixture.queries.flatMap((q) => [...q.top1, ...(q.top3 ?? [])]),
      ...Object.values(fixture.history.overrides).flat(),
    ];
    for (const { id, name } of named) {
      expect(CATALOG_MAP[id]?.name, id).toBe(name);
    }
    for (const id of [...Object.keys(fixture.history.frequency), ...fixture.history.favourites]) {
      expect(CATALOG_MAP[id], id).toBeDefined();
    }
  });

  it("holds at least 40 queries with a held-out set of about 10", () => {
    expect(fixture.queries.length).toBeGreaterThanOrEqual(40);
    const heldOut = fixture.queries.filter((q) => q.heldOut).length;
    expect(heldOut).toBeGreaterThanOrEqual(8);
  });
});

describe("intent accuracy on the real catalogue", () => {
  // Floors sit below the measured accuracy (see docs/search/eval-results.md)
  // so a regression fails while the fixture itself stays untouched.
  it("puts the intended food first and in the top 3 without history", () => {
    const report = evaluateIntent(search, catalog, fixture, false);
    const misses = report.outcomes.filter((o) => !o.top1Hit).map((o) => `${o.q} -> ${o.got[0]?.name}`);
    expect(report.all.top1, misses.join("\n")).toBeGreaterThanOrEqual(0.9);
    expect(report.all.top3).toBeGreaterThanOrEqual(0.98);
    expect(report.heldOut.top1).toBeGreaterThanOrEqual(0.7);
    expect(report.heldOut.top3).toBeGreaterThanOrEqual(0.9);
  });

  it("puts the person's own food first among equally good matches with a seeded history", () => {
    const report = evaluateIntent(search, catalog, fixture, true);
    expect(report.all.top1).toBeGreaterThanOrEqual(0.9);
    expect(report.all.top3).toBeGreaterThanOrEqual(0.98);
  });

  it("answers Fin's 'greek yog' with plain Greek yogurt", () => {
    const outcome = evaluateIntent(search, catalog, fixture, false).outcomes.find((o) => o.q === "greek yog");
    expect(outcome?.top1Hit).toBe(true);
  });
});
