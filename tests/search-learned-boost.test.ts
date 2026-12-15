import { beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG_FOODS } from "../src/data/catalog";
import type { Food } from "../src/data/foodTypes";
import { filterFoods, isExactNameMatch } from "../src/lib/search";
import {
  isQueryPrefix,
  learnedStandingsForQuery,
  recordUsualPick,
  USUAL_PICKS_STORAGE_KEY,
  usualExplanation,
  usualStandingsForQuery,
} from "../src/lib/usualFoods";
import { eraseDeviceData } from "../src/components/DeleteAccountSheet";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 14, 16);

/* Fin's example: the cooked 93% lean ground beef he logs, and the ground
 * turkey that leads "93 lean" for everyone else. */
const BEEF_93_COOKED = "usda-174755"; // Beef, ground, 93% lean meat / 7% fat, crumbles, cooked, pan-browned
const TURKEY_93_RAW = "usda-172850"; // Turkey, ground, 93% lean, 7% fat, raw

const catalog = (): Food[] => [...CATALOG_FOODS];

/** The ranking the search screen asks for: related queries count, usual foods lead. */
function rank(foods: Food[], query: string, now = NOW): Food[] {
  const learned = learnedStandingsForQuery(query, now, { includeRelated: true });
  return filterFoods(foods, query, "all", {
    learned: new Map(learned.map((s) => [s.foodId, s.weight])),
    usual: new Map(learned.filter((s) => s.usual).map((s) => [s.foodId, s.weight])),
  });
}
const positionOf = (foods: Food[], id: string) => foods.findIndex((food) => food.id === id);
const pick = (query: string, foodId: string, daysAgo = 0) => recordUsualPick(query, foodId, { now: NOW - daysAgo * DAY });

beforeEach(() => {
  window.localStorage.clear();
});

describe('"93 lean" learns Fin\'s cooked 93% lean ground beef', () => {
  it("starts below the ground turkey for everyone", () => {
    const ranked = rank(catalog(), "93 lean");
    expect(ranked[0].name).toMatch(/^Turkey, ground, 93% lean/);
    expect(positionOf(ranked, BEEF_93_COOKED)).toBeGreaterThan(2);
  });

  it("ranks first after a few picks, above ground turkey and the other generic matches", () => {
    pick("93 lean", BEEF_93_COOKED, 6);
    pick("93 le", BEEF_93_COOKED, 3); // picked before the word was finished
    pick("93 lean", BEEF_93_COOKED, 1);
    const ranked = rank(catalog(), "93 lean");
    expect(ranked[0].id).toBe(BEEF_93_COOKED);
    expect(positionOf(ranked, BEEF_93_COOKED)).toBeLessThan(positionOf(ranked, TURKEY_93_RAW));
    // Every other 93% lean match is still offered, in the same order as before.
    const before = filterFoods(catalog(), "93 lean", "all").filter((food) => food.id !== BEEF_93_COOKED);
    expect(ranked.slice(1).map((f) => f.id)).toEqual(before.map((f) => f.id));
  });

  it("leads the partial and longer queries on the way to the same pick", () => {
    pick("93 lean", BEEF_93_COOKED, 2);
    pick("93 lean", BEEF_93_COOKED, 1);
    for (const typed of ["93", "93 l", "93 le", "93 lea", "93 lean", "93% lean", "93 lean beef"]) {
      expect(rank(catalog(), typed)[0].id, typed).toBe(BEEF_93_COOKED);
    }
  });

  it("explains the badge with the query the food was picked for", () => {
    pick("93 lean", BEEF_93_COOKED, 2);
    pick("93 lean", BEEF_93_COOKED, 1);
    const [standing] = usualStandingsForQuery("93 le", NOW, { includeRelated: true });
    expect(standing.foodId).toBe(BEEF_93_COOKED);
    expect(usualExplanation(standing.query, standing.count, standing)).toBe('Picked 2 times for "93 lean"');

    pick("93 le", BEEF_93_COOKED, 0);
    const [mixed] = usualStandingsForQuery("93 lean", NOW, { includeRelated: true });
    expect(usualExplanation(mixed.query, mixed.count, mixed)).toBe('Picked 3 times for searches like "93 lean"');
  });
});

describe("the boost grows with each pick", () => {
  it("one pick lifts the food among close matches, two make it first", () => {
    const start = positionOf(rank(catalog(), "93 lean"), BEEF_93_COOKED);

    pick("93 lean", BEEF_93_COOKED, 0);
    const afterOne = positionOf(rank(catalog(), "93 lean"), BEEF_93_COOKED);
    expect(afterOne).toBeLessThan(start);
    expect(afterOne).toBeGreaterThan(0);
    expect(learnedStandingsForQuery("93 lean", NOW)[0]).toMatchObject({ foodId: BEEF_93_COOKED, count: 1, usual: false });

    pick("93 lean", BEEF_93_COOKED, 0);
    expect(positionOf(rank(catalog(), "93 lean"), BEEF_93_COOKED)).toBe(0);
  });

  it("each pick adds to the food's weight", () => {
    const weights: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      pick("93 lean", BEEF_93_COOKED, 0);
      weights.push(learnedStandingsForQuery("93 lean", NOW)[0].weight);
    }
    for (let i = 1; i < weights.length; i += 1) expect(weights[i]).toBeGreaterThan(weights[i - 1]);
    expect(weights[4]).toBeCloseTo(5, 6);
  });

  it("a stronger habit leads a weaker one when both are usual", () => {
    for (let i = 0; i < 2; i += 1) pick("93 lean", TURKEY_93_RAW, 1);
    for (let i = 0; i < 4; i += 1) pick("93 lean", BEEF_93_COOKED, 1);
    const ranked = rank(catalog(), "93 lean");
    expect(ranked.slice(0, 2).map((f) => f.id)).toEqual([BEEF_93_COOKED, TURKEY_93_RAW]);
  });
});

describe("the boost decays over time and with disuse", () => {
  it("a habit left alone for a month is no longer usual, and is forgotten after a few months", () => {
    pick("93 lean", BEEF_93_COOKED, 31);
    pick("93 lean", BEEF_93_COOKED, 30);
    // Two picks a month ago weigh about 0.45 now: lifted a little, no longer first.
    const [faded] = learnedStandingsForQuery("93 lean", NOW, { includeRelated: true });
    expect(faded.weight).toBeLessThan(0.5);
    expect(faded.usual).toBe(false);
    expect(rank(catalog(), "93 lean")[0].id).not.toBe(BEEF_93_COOKED);

    // Five months later nothing is left of it, and the search is back to its plain order.
    const later = NOW + 150 * DAY;
    expect(learnedStandingsForQuery("93 lean", later, { includeRelated: true })).toEqual([]);
    expect(rank(catalog(), "93 lean", later).map((f) => f.id)).toEqual(filterFoods(catalog(), "93 lean", "all").map((f) => f.id));
  });

  it("a newer habit overtakes an older, heavier one", () => {
    for (let i = 0; i < 6; i += 1) pick("93 lean", BEEF_93_COOKED, 40);
    pick("93 lean", TURKEY_93_RAW, 2);
    pick("93 lean", TURKEY_93_RAW, 1);
    const ranked = rank(catalog(), "93 lean");
    expect(ranked[0].id).toBe(TURKEY_93_RAW);
  });
});

/* A generic "Guacamole", the cups the user buys, and the user's own recipe. */
const GUACAMOLE: Food = { id: "usda-guac", name: "Guacamole", source: "usda", per100g: { energy: 160 }, servings: [], custom: false };
const GUAC_CUPS: Food = {
  id: "usda-guac-cups",
  name: "Guacamole cups",
  brand: "Kirkland Signature",
  source: "usda",
  per100g: { energy: 155 },
  servings: [],
  custom: false,
};
const GUAC_FOODS = [GUAC_CUPS, GUACAMOLE];

describe("an exact name match is never pushed below a learned food", () => {
  it("knows an exact name match: the same complete words, in any order", () => {
    expect(isExactNameMatch(GUACAMOLE, "guacamole")).toBe(true);
    expect(isExactNameMatch(GUACAMOLE, "  Guacamole! ")).toBe(true);
    expect(isExactNameMatch(GUACAMOLE, "guac")).toBe(false);
    expect(isExactNameMatch(GUAC_CUPS, "kirkland signature guacamole cups")).toBe(true);
    const beef = catalog().find((food) => food.id === BEEF_93_COOKED)!;
    expect(isExactNameMatch(beef, "93 lean")).toBe(false);
    const groundBeef: Food = { id: "custom-gb", name: "Beef, ground", source: "label", per100g: {}, servings: [], custom: true };
    expect(isExactNameMatch(groundBeef, "ground beef")).toBe(true);
  });

  it("keeps the exact match first and puts the usual food right after it", () => {
    for (let i = 0; i < 4; i += 1) pick("guacamole", GUAC_CUPS.id, i);
    expect(filterFoods(GUAC_FOODS, "guacamole", "all").map((f) => f.id)).toEqual([GUACAMOLE.id, GUAC_CUPS.id]);
    expect(rank(GUAC_FOODS, "guacamole").map((f) => f.id)).toEqual([GUACAMOLE.id, GUAC_CUPS.id]);
  });

  it("lets the usual food lead once the query is not an exact name", () => {
    for (let i = 0; i < 4; i += 1) pick("guacamole", GUAC_CUPS.id, i);
    // "guac" is still being typed: no food is named exactly that.
    expect(rank(GUAC_FOODS, "guac").map((f) => f.id)).toEqual([GUAC_CUPS.id, GUACAMOLE.id]);
  });

  it("holds the learned food below the exact match even in a large result list", () => {
    const exact: Food = { id: "custom-93", name: "93 lean", source: "label", per100g: { energy: 150 }, servings: [], custom: true };
    for (let i = 0; i < 4; i += 1) pick("93 lean", BEEF_93_COOKED, i);
    const ranked = rank([...catalog(), exact], "93 lean");
    expect(ranked[0].id).toBe(exact.id);
    expect(ranked[1].id).toBe(BEEF_93_COOKED);
  });

  it("an exact match the user picks is the one that leads", () => {
    for (let i = 0; i < 3; i += 1) pick("guacamole", GUACAMOLE.id, i);
    for (let i = 0; i < 6; i += 1) pick("guac", GUAC_CUPS.id, i);
    expect(rank(GUAC_FOODS, "guacamole")[0].id).toBe(GUACAMOLE.id);
  });
});

describe("learning from related queries only", () => {
  it("treats a query as related when it starts or completes the same words", () => {
    expect(isQueryPrefix("93 le", "93 lean")).toBe(true);
    expect(isQueryPrefix("93 lean", "93 lean beef")).toBe(true);
    expect(isQueryPrefix("93", "93 lean")).toBe(true);
    expect(isQueryPrefix("93", "930")).toBe(false);
    expect(isQueryPrefix("9", "93 lean")).toBe(false);
    expect(isQueryPrefix("93 lean", "93 le")).toBe(false);
    expect(isQueryPrefix("lean", "93 lean")).toBe(false);
  });

  it("never shows a learned food that does not match what is typed", () => {
    for (let i = 0; i < 3; i += 1) pick("beef", BEEF_93_COOKED, i);
    const plain = filterFoods(catalog(), "beef jerky", "all").map((f) => f.id);
    const learned = rank(catalog(), "beef jerky").map((f) => f.id);
    expect(learned).not.toContain(BEEF_93_COOKED);
    expect(learned).toEqual(plain);
  });

  it("leaves unrelated queries exactly as they were", () => {
    for (let i = 0; i < 3; i += 1) pick("93 lean", BEEF_93_COOKED, i);
    for (const query of ["turkey", "oats", "lean", "930"]) {
      expect(rank(catalog(), query).map((f) => f.id), query).toEqual(filterFoods(catalog(), query, "all").map((f) => f.id));
    }
  });

  it("other callers still learn from the same query only", () => {
    pick("93 lean", BEEF_93_COOKED, 1);
    pick("93 lean", BEEF_93_COOKED, 0);
    expect(usualStandingsForQuery("93 le", NOW)).toEqual([]);
    expect(usualStandingsForQuery("93 le", NOW, { includeRelated: true }).map((s) => s.foodId)).toEqual([BEEF_93_COOKED]);
  });
});

describe("works for custom, USDA and Open Food Facts foods", () => {
  const custom: Food = {
    id: "custom-mf8k2-abc12",
    name: "Costco ground beef, 93% lean",
    source: "label",
    per100g: { energy: 152 },
    servings: [{ label: "4 oz (112 g)", grams: 112 }],
    custom: true,
  };
  const online: Food = {
    id: "off-0012345678905",
    name: "Lean ground beef 93% lean 7% fat",
    brand: "Corner Market",
    source: "usda",
    dataset: "openfoodfacts",
    per100g: { energy: 152 },
    servings: [],
    custom: false,
  };

  it("ranks a picked custom food first", () => {
    pick("93 lean", custom.id, 1);
    pick("93 lean", custom.id, 0);
    expect(rank([...catalog(), custom], "93 le")[0].id).toBe(custom.id);
  });

  it("ranks a picked Open Food Facts product first when it is among the candidates", () => {
    pick("93 lean", online.id, 1);
    pick("93 lean", online.id, 0);
    expect(rank([...catalog(), online], "93 lean")[0].id).toBe(online.id);
  });
});

describe("the learning stays on this device", () => {
  it("writes only the on-device picks key and makes no network request", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      pick("93 lean", BEEF_93_COOKED, 0);
      const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i));
      expect(keys).toEqual([USUAL_PICKS_STORAGE_KEY]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('is erased with "Erase this device\'s data"', () => {
    pick("93 lean", BEEF_93_COOKED, 0);
    eraseDeviceData(window.localStorage);
    expect(window.localStorage.getItem(USUAL_PICKS_STORAGE_KEY)).toBeNull();
    expect(learnedStandingsForQuery("93 lean", NOW)).toEqual([]);
  });
});
