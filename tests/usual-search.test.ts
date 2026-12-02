import { beforeEach, describe, expect, it } from "vitest";
import type { Food } from "../src/data/foodTypes";
import { FOODS, FOOD_MAP } from "../src/data/foods";
import { filterFoods } from "../src/lib/search";
import {
  decayWeight,
  getUsualFoodsForMeal,
  normalizeUsualQuery,
  recordUsualPick,
  resolveUsualForQuery,
  USUAL_PICKS_STORAGE_KEY,
  usualExplanation,
  usualStandingsForQuery,
  usualWeightsForQuery,
} from "../src/lib/usualFoods";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 30, 12);

/* Three foods that all answer "guac": the generic USDA entry, a curated staple
 * whose id is in the everyday picks list, and the Kirkland cups the user buys. */
const GENERIC: Food = {
  id: "usda-guac-generic",
  name: "Guacamole",
  source: "usda",
  per100g: { energy: 160 },
  servings: [],
  custom: false,
};
const STAPLE: Food = { ...FOOD_MAP["usda-173904"], name: "Guacamole, chunky" };
const KIRKLAND: Food = {
  id: "kirkland-guac-cups",
  name: "Guacamole cups",
  brand: "Kirkland Signature",
  qualifier: "1 cup (71 g)",
  source: "usda",
  per100g: { energy: 155 },
  servings: [],
  custom: false,
};
const GUAC_FOODS: Food[] = [GENERIC, STAPLE, KIRKLAND];

/** An online-sourced food, persisted on-device the way rememberBarcodeFood keeps it. */
const ONLINE: Food = {
  id: "off-3017620422003",
  name: "Hazelnut cocoa spread",
  brand: "Corner Market",
  source: "usda",
  per100g: { energy: 539 },
  servings: [],
  custom: false,
};

beforeEach(() => {
  window.localStorage.clear();
});

describe("normalizing a query", () => {
  it("lower-cases and flattens punctuation and spacing", () => {
    expect(normalizeUsualQuery("  Guac!!  ")).toBe("guac");
    expect(normalizeUsualQuery("Peanut   Butter")).toBe("peanut butter");
  });

  it("does not remember a blank query", () => {
    expect(recordUsualPick("   ", KIRKLAND.id, { now: NOW })).toBe(false);
    expect(window.localStorage.getItem(USUAL_PICKS_STORAGE_KEY)).toBeNull();
  });

  it("stores picks under the normalized query", () => {
    recordUsualPick("  GUAC! ", KIRKLAND.id, { now: NOW });
    const stored = JSON.parse(window.localStorage.getItem(USUAL_PICKS_STORAGE_KEY) ?? "[]");
    expect(stored).toHaveLength(1);
    expect(stored[0].query).toBe("guac");
  });
});

describe("guac resolves to the Kirkland cups after repeated picks", () => {
  it("ranks the repeatedly picked food first, ahead of the generic and staple matches", () => {
    for (let i = 0; i < 3; i += 1) {
      recordUsualPick("guac", KIRKLAND.id, { meal: "snacks", now: NOW - (i + 1) * DAY });
    }

    const ranked = filterFoods(GUAC_FOODS, "guac", "all", {
      usual: usualWeightsForQuery("guac", NOW),
    });
    expect(ranked[0].id).toBe(KIRKLAND.id);
    expect(ranked.map((f) => f.id)).toContain(GENERIC.id);
    expect(ranked.map((f) => f.id)).toContain(STAPLE.id);
  });

  it("resolves the usual food with its pick count and a plain explanation line", () => {
    for (let i = 0; i < 3; i += 1) {
      recordUsualPick("guac", KIRKLAND.id, { now: NOW - i * DAY });
    }
    const usual = resolveUsualForQuery("guac", GUAC_FOODS, NOW);
    expect(usual?.food.id).toBe(KIRKLAND.id);
    expect(usual?.count).toBe(3);
    expect(usualExplanation("guac", usual?.count ?? 0)).toBe('Picked 3 times for "guac"');
  });

  it("does not call a food usual after a single pick", () => {
    recordUsualPick("guac", KIRKLAND.id, { now: NOW });
    expect(resolveUsualForQuery("guac", GUAC_FOODS, NOW)).toBeNull();
  });
});

describe("decay lets a newer habit overtake an older one", () => {
  it("halves a pick's weight every half-life", () => {
    expect(decayWeight(0)).toBe(1);
    expect(decayWeight(14 * DAY)).toBeCloseTo(0.5, 6);
    expect(decayWeight(28 * DAY)).toBeCloseTo(0.25, 6);
  });

  it("a recent repeated habit beats an older, heavier one", () => {
    // Six picks a month ago still outweigh a single pick today, but not three recent ones.
    for (let i = 0; i < 6; i += 1) {
      recordUsualPick("guac", GENERIC.id, { now: NOW - 30 * DAY });
    }
    for (let i = 0; i < 3; i += 1) {
      recordUsualPick("guac", KIRKLAND.id, { now: NOW - 2 * DAY });
    }

    const standings = usualStandingsForQuery("guac", NOW);
    // The old habit still qualifies, so the overtake is about weight, not removal.
    expect(standings.map((s) => s.foodId)).toEqual([KIRKLAND.id, GENERIC.id]);
    expect(standings[0].weight).toBeGreaterThan(standings[1].weight);

    const ranked = filterFoods(GUAC_FOODS, "guac", "all", {
      usual: usualWeightsForQuery("guac", NOW),
    });
    expect(ranked[0].id).toBe(KIRKLAND.id);
  });

  it("a stale habit stops being usual once its weight has faded", () => {
    for (let i = 0; i < 4; i += 1) {
      recordUsualPick("guac", GENERIC.id, { now: NOW - 120 * DAY });
    }
    expect(usualStandingsForQuery("guac", NOW)).toEqual([]);
    expect(resolveUsualForQuery("guac", GUAC_FOODS, NOW)).toBeNull();
  });
});

describe("unrelated queries are unaffected", () => {
  it("picks for one query never change the ranking of another", () => {
    for (let i = 0; i < 3; i += 1) {
      recordUsualPick("guac", KIRKLAND.id, { now: NOW - i * DAY });
    }
    expect(usualWeightsForQuery("oats", NOW).size).toBe(0);
    expect(resolveUsualForQuery("oats", FOODS, NOW)).toBeNull();

    const plain = filterFoods(FOODS, "oats", "all").map((f) => f.id);
    const withHistory = filterFoods(FOODS, "oats", "all", {
      usual: usualWeightsForQuery("oats", NOW),
    }).map((f) => f.id);
    expect(withHistory).toEqual(plain);
  });
});

describe("online-sourced foods persisted on-device", () => {
  it("ranks an online food the user picked for a query, once it is among the candidates", () => {
    for (let i = 0; i < 2; i += 1) {
      recordUsualPick("cocoa spread", ONLINE.id, { now: NOW - i * DAY });
    }
    const candidates = [...FOODS.slice(0, 5), ONLINE];
    const usual = resolveUsualForQuery("cocoa spread", candidates, NOW);
    expect(usual?.food.id).toBe(ONLINE.id);

    const ranked = filterFoods(candidates, "cocoa spread", "all", {
      usual: usualWeightsForQuery("cocoa spread", NOW),
    });
    expect(ranked[0].id).toBe(ONLINE.id);
  });

  it("keeps the pick when the online food is not in the current results", () => {
    recordUsualPick("cocoa spread", ONLINE.id, { now: NOW });
    recordUsualPick("cocoa spread", ONLINE.id, { now: NOW });
    // Nothing in the candidate list can answer for it, so no usual is shown here.
    expect(resolveUsualForQuery("cocoa spread", FOODS, NOW)).toBeNull();
    // The memory itself still holds the pick for when the food is offered again.
    expect(usualStandingsForQuery("cocoa spread", NOW).map((s) => s.foodId)).toEqual([ONLINE.id]);
  });
});

describe("usual foods for a meal", () => {
  it("lists the foods logged to that meal most often, across queries", () => {
    for (let i = 0; i < 2; i += 1) {
      recordUsualPick("guac", KIRKLAND.id, { meal: "snacks", now: NOW - i * DAY });
      recordUsualPick("cocoa spread", ONLINE.id, { meal: "breakfast", now: NOW - i * DAY });
    }
    const candidates = [...GUAC_FOODS, ONLINE];
    expect(getUsualFoodsForMeal(candidates, "snacks", 5, NOW).map((f) => f.id)).toEqual([KIRKLAND.id]);
    expect(getUsualFoodsForMeal(candidates, "breakfast", 5, NOW).map((f) => f.id)).toEqual([ONLINE.id]);
    expect(getUsualFoodsForMeal(candidates, "dinner", 5, NOW)).toEqual([]);
  });
});
