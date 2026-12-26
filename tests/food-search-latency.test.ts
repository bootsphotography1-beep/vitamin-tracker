import { expect, it } from "vitest";
import { CATALOG_FOODS } from "../src/data/catalog";
import { mergeSearchFoods } from "../src/lib/onlineFoodSearch";
import { filterFoods, matchFoods, warmSearchIndex } from "../src/lib/search";
import { LruMap } from "../src/lib/searchCache";

/* Timing record for docs/perf/food-search-latency-build-180.md, over the real offline catalogue. */

const KEYSTROKES = ["c", "ch", "chi", "chic", "chick", "chicke", "chicken", "chicken b", "chicken br", "chicken bre"];
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const time = (run: () => unknown) => median(Array.from({ length: 5 }, () => {
  const start = performance.now();
  run();
  return performance.now() - start;
}));

it("an online merge and a repeated text no longer cost a pass over the whole catalogue", async () => {
  await warmSearchIndex(CATALOG_FOODS);
  const online = CATALOG_FOODS.slice(0, 30).map((food, i) => ({ ...food, id: `off-${i}`, fdcId: undefined, brand: "Acme" }));
  const cache = new LruMap<typeof CATALOG_FOODS>(24);
  const totals = { keyBefore: 0, keyAfter: 0, mergeBefore: 0, mergeAfter: 0, backBefore: 0, backAfter: 0 };
  for (const query of KEYSTROKES) {
    const matches = matchFoods(CATALOG_FOODS, query);
    // The cheaper pass keeps exactly what the full search keeps.
    expect(filterFoods(matches, query, "all")).toEqual(filterFoods(CATALOG_FOODS, query, "all"));
    cache.set(query, matches);
    const scores = new WeakMap<(typeof matches)[number], number | null>();
    const hot = filterFoods(matches, query, "all", { scores });
    expect(hot).toEqual(filterFoods(matches, query, "all"));
    const merged = mergeSearchFoods(matches, online);
    expect(filterFoods(merged, query, "all", { scores })).toEqual(filterFoods(merged, query, "all"));
    totals.keyBefore += time(() => filterFoods(CATALOG_FOODS, query, "all"));
    totals.keyAfter += time(() => filterFoods(mergeSearchFoods(matchFoods(CATALOG_FOODS, query), []), query, "all"));
    totals.mergeBefore += time(() => filterFoods(mergeSearchFoods(CATALOG_FOODS, online), query, "all"));
    totals.mergeAfter += time(() => filterFoods(mergeSearchFoods(matches, online), query, "all", { scores }));
    totals.backBefore += time(() => filterFoods(CATALOG_FOODS, query, "all"));
    totals.backAfter += time(() => filterFoods(cache.get(query)!, query, "all", { scores }));
  }
  const mean = Object.fromEntries(Object.entries(totals).map(([key, total]) => [key, Number((total / KEYSTROKES.length).toFixed(1))]));
  console.log(`food search, ${CATALOG_FOODS.length} foods, mean ms per text:`, JSON.stringify(mean));
  expect(mean.keyAfter!).toBeLessThan(mean.keyBefore!);
  expect(mean.mergeAfter!).toBeLessThan(mean.mergeBefore!);
  expect(mean.backAfter!).toBeLessThan(mean.backBefore!);
}, 120_000);
