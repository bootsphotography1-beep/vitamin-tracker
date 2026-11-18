import { describe, expect, it } from "vitest";
import { computeRecommendations, foodRole, matchesPreferences } from "../src/lib/recommendations";
import { FOOD_MAP, FOODS } from "../src/data/foods";
import { NUTRIENT_MAP } from "../src/data/nutrients";
import type { DietPattern, ExclusionTag, Food } from "../src/data/foodTypes";

const getFood = (id: string) => FOOD_MAP[id];
const emptyCustom: Food[] = [];

/** Minimal custom food for fixtures: 100 g per serving, no preference tags. */
function customFood(over: Partial<Food>): Food {
  return {
    id: "custom-fixture",
    name: "Fixture food",
    source: "label",
    servings: [{ label: "Serving (100 g)", grams: 100 }],
    per100g: {},
    ...over,
  } as Food;
}

describe("recommendations are diary-driven", () => {
  it("an empty diary produces no suggestions and no gap claims", () => {
    const recs = computeRecommendations([], getFood, emptyCustom, "none", []);
    expect(recs.additions).toEqual([]);
    expect(recs.swaps).toEqual([]);
  });

  it("recommendations change when logged foods change", () => {
    // Day A: oats + banana → the two lowest reference nutrients are
    // vitamin C (0% known) and B12 (0% known), so a B12 addition appears.
    const dayA = [
      { foodId: "usda-173904", grams: 40, meal: "breakfast" as const },
      { foodId: "usda-173944", grams: 118, meal: "snacks" as const },
    ];
    // Day B: the same day plus tuna → B12 coverage jumps past the
    // low-coverage threshold, so the B12 suggestion disappears and the next
    // lowest focus (vitamin D) takes its place.
    const dayB = [...dayA, { foodId: "usda-171986", grams: 85, meal: "lunch" as const }];

    const recsA = computeRecommendations(dayA, getFood, emptyCustom, "none", []);
    const recsB = computeRecommendations(dayB, getFood, emptyCustom, "none", []);

    expect(recsA.additions.some((a) => a.focusNutrient === "vitaminB12")).toBe(true);
    expect(recsB.additions.some((a) => a.focusNutrient === "vitaminB12")).toBe(false);
    // Vitamin D's day sum is incomplete, so it cannot support a gap claim;
    // calcium (complete/known) is comparatively low instead.
    expect(recsB.additions.some((a) => a.focusNutrient === "calcium")).toBe(true);
    // Foods already logged are never suggested again.
    expect(recsB.additions.every((a) => a.food.id !== "usda-171986")).toBe(true);
  });

  it("already-logged foods are never suggested again", () => {
    const entries = [{ foodId: "usda-170886", grams: 170, meal: "breakfast" as const }];
    const recs = computeRecommendations(entries, getFood, emptyCustom, "none", []);
    for (const a of recs.additions) expect(a.food.id).not.toBe("usda-170886");
  });

  it("an incomplete nutrient sum never supports a gap claim, even when its known part ranks lowest", () => {
    // Discriminating fixture. The shake reports calcium, iron, magnesium,
    // vitamin D, vitamin B12 and folate but NOT vitamin C, so the day's
    // vitamin C total is a partial (lower-bound) figure. The banana supplies
    // a known vitamin C, so the known part of the vitamin C sum is enough to
    // rank vitamin C among the two lowest coverages — i.e. WITHOUT the
    // completeness gate the engine would pick vitamin C as a focus and claim
    // a gap. With the gate, vitamin C cannot be claimed, while the complete
    // fiber sum still can (so this test is not vacuous).
    const shake = {
      id: "custom-shake",
      name: "No-C shake",
      qualifier: "240 ml",
      source: "label" as const,
      servings: [{ label: "1 cup", grams: 100 }],
      per100g: {
        energy: 250, protein: 12, fiber: 8, calcium: 900, iron: 15, magnesium: 500,
        vitaminC: null, vitaminD: 15, vitaminB12: 5, folateDfe: 600,
      },
      tags: [],
    };
    const customFoods = [shake as unknown as Food];
    const getFood2 = (id: string) => (id === "custom-shake" ? (shake as unknown as Food) : FOOD_MAP[id]);
    const entries = [
      { foodId: "custom-shake", grams: 100, meal: "breakfast" as const },
      { foodId: "usda-173944", grams: 118, meal: "snacks" as const }, // banana: known vitamin C
    ];

    const recs = computeRecommendations(entries, getFood2, customFoods, "none", []);

    // The incomplete vitamin C sum must not produce a "comparatively low" claim.
    expect(recs.additions.some((a) => a.focusNutrient === "vitaminC")).toBe(false);
    // The complete fiber sum still does, so the assertion above is meaningful.
    expect(recs.additions.some((a) => a.focusNutrient === "fiber")).toBe(true);
  });

  it("suggestions carry a known contribution (never fabricated)", () => {
    const day = [{ foodId: "usda-173904", grams: 40, meal: "breakfast" as const }];
    const recs = computeRecommendations(day, getFood, emptyCustom, "none", []);
    for (const a of recs.additions) {
      expect(a.contribution).toBeGreaterThan(0);
      expect(a.contributionPct).toBeGreaterThanOrEqual(10);
    }
  });
});

describe("diet and exclusion filtering", () => {
  const dietCases: { diet: DietPattern; banned: string[] }[] = [
    { diet: "none", banned: [] },
    { diet: "vegetarian", banned: ["meat", "fish"] },
    { diet: "vegan", banned: ["meat", "fish", "dairy", "eggs"] },
  ];

  for (const { diet, banned } of dietCases) {
    it(`diet=${diet} excludes ${banned.join("/") || "nothing"}`, () => {
      for (const f of FOODS) {
        const tags = f.tags ?? [];
        if (tags.some((t) => banned.includes(t))) {
          expect(matchesPreferences(f, diet, []), `${f.name} (${diet})`).toBe(false);
        }
      }
      // Vegan-safe foods always pass under every pattern.
      const lentils = FOOD_MAP["usda-172421"];
      expect(matchesPreferences(lentils, diet, [])).toBe(true);
    });
  }

  it("explicit exclusions filter tagged foods", () => {
    const exclusions: ExclusionTag[] = ["gluten"];
    expect(matchesPreferences(FOOD_MAP["usda-172688"], "none", exclusions)).toBe(false); // whole-wheat bread
    expect(matchesPreferences(FOOD_MAP["usda-173904"], "none", exclusions)).toBe(true); // oats carry no gluten tag
  });

  it("tree nuts and peanuts exclusions work independently", () => {
    expect(matchesPreferences(FOOD_MAP["usda-170567"], "none", ["treeNuts"])).toBe(false);
    expect(matchesPreferences(FOOD_MAP["usda-172470"], "none", ["peanuts"])).toBe(false);
    expect(matchesPreferences(FOOD_MAP["usda-170562"], "none", ["treeNuts"])).toBe(true); // sunflower seeds are not tagged tree nuts
  });
});

describe("swap safety", () => {
  it("never swaps a grain for a vegetable", () => {
    const grains = FOODS.filter((f) => foodRole(f) === "grain");
    const vegetables = FOODS.filter((f) => foodRole(f) === "vegetable");
    // The catalogue really does contain both roles, and they are distinct —
    // otherwise the guard below would have nothing to protect.
    expect(grains.length).toBeGreaterThan(0);
    expect(vegetables.length).toBeGreaterThan(0);
    expect(foodRole(grains[0])).not.toBe(foodRole(vegetables[0]));
    expect(foodRole(FOOD_MAP["usda-173904"])).toBe("grain"); // oats
    expect(foodRole(FOOD_MAP["usda-169967"])).toBe("vegetable"); // broccoli

    // Catalogue sweep: every swap the engine can produce keeps the food role.
    let swapCount = 0;
    for (const f of FOODS) {
      const recs = computeRecommendations(
        [{ foodId: f.id, grams: f.servings[0]?.grams ?? 100, meal: "breakfast" as const }],
        getFood,
        emptyCustom,
        "none",
        [],
      );
      for (const s of recs.swaps) {
        swapCount += 1;
        expect(foodRole(s.from)).toBe(foodRole(s.to));
        expect(foodRole(s.to)).not.toBe("vegetable");
      }
    }
    // The sweep above is not vacuous: the engine does produce swaps.
    expect(swapCount).toBeGreaterThan(0);

    // Discriminating case: a grain is logged and the best nutrient match in
    // the pool is a vegetable. Only the comparable grain may be proposed.
    const loaf = customFood({
      id: "custom-loaf",
      name: "Comparison oat loaf",
      per100g: {
        energy: 200, protein: 10, fiber: 5, calcium: 100, iron: 2, magnesium: 40,
        vitaminC: 5, vitaminD: 0.5, vitaminB12: 0.3, folateDfe: 40,
      },
    });
    const oatCake = customFood({
      id: "custom-oat-cake",
      name: "Zeta oat bran cake",
      per100g: {
        energy: 300, protein: 12, fiber: 15, calcium: 200, iron: 5, magnesium: 90,
        vitaminC: 60, vitaminD: 5, vitaminB12: 2, folateDfe: 150,
      },
    });
    const broccoliCake = customFood({
      id: "custom-broccoli-cake",
      name: "Yeta broccoli cake",
      per100g: {
        energy: 300, protein: 12, fiber: 15, calcium: 200, iron: 5, magnesium: 90,
        vitaminC: 200, vitaminD: 20, vitaminB12: 2, folateDfe: 150,
      },
    });
    const customs = [loaf, oatCake, broccoliCake];
    const getFood2 = (id: string) => customs.find((c) => c.id === id) ?? FOOD_MAP[id];

    const recs = computeRecommendations(
      [{ foodId: loaf.id, grams: 100, meal: "breakfast" as const }],
      getFood2,
      customs,
      "none",
      [],
    );

    expect(recs.swaps.length).toBe(1);
    expect(foodRole(recs.swaps[0].from)).toBe("grain");
    expect(foodRole(recs.swaps[0].to)).toBe("grain");
    expect(recs.swaps[0].to.id).toBe(oatCake.id);
  });

  it("scores swap candidates against their Daily Value so mg and mcg compare fairly", () => {
    // The focus pair spans two different units.
    expect(NUTRIENT_MAP.vitaminC.unit).toBe("mg");
    expect(NUTRIENT_MAP.vitaminB12.unit).toBe("mcg");
    expect(NUTRIENT_MAP.vitaminC.dailyValue).toBe(90);
    expect(NUTRIENT_MAP.vitaminB12.dailyValue).toBe(2.4);

    // Only vitamin C and vitamin B12 are below half their reference on this
    // day, so they are the two focus nutrients the swap is scored on.
    const baseline = customFood({
      id: "custom-baseline",
      name: "Baseline oat porridge",
      per100g: {
        energy: 200, protein: 10, fiber: 28, calcium: 1300, iron: 18, magnesium: 420,
        vitaminC: 1, vitaminD: 20, vitaminB12: 0.1, folateDfe: 400,
      },
    });
    const b12Candidate = customFood({
      id: "custom-b12-candidate",
      name: "Zeta oat cake",
      per100g: {
        energy: 300, protein: 12, fiber: 28, calcium: 1300, iron: 18, magnesium: 420,
        vitaminC: 2, vitaminD: 20, vitaminB12: 1.1, folateDfe: 400,
      },
    });
    const cCandidate = customFood({
      id: "custom-c-candidate",
      name: "Yeta oat bar",
      per100g: {
        energy: 300, protein: 12, fiber: 28, calcium: 1300, iron: 18, magnesium: 420,
        vitaminC: 6, vitaminD: 20, vitaminB12: 0.2, folateDfe: 400,
      },
    });
    const customs = [baseline, b12Candidate, cCandidate];
    const getFood2 = (id: string) => customs.find((c) => c.id === id) ?? FOOD_MAP[id];

    const recs = computeRecommendations(
      [{ foodId: baseline.id, grams: 100, meal: "breakfast" as const }],
      getFood2,
      customs,
      "none",
      [],
    );

    expect(recs.swaps.length).toBe(1);
    // The B12 candidate adds 1 mcg of B12 (42% of its 2.4 mcg reference) but
    // only 1 mg of vitamin C (1% of its 90 mg reference). The vitamin C
    // candidate adds 5 mg of C but only 0.1 mcg of B12. Normalized by Daily
    // Value the B12 candidate wins; comparing raw mg against raw mcg would
    // flip the result to the wrong food.
    expect(recs.swaps[0].to.id).toBe(b12Candidate.id);
    expect(recs.swaps[0].focusNutrients).toEqual(["vitaminC", "vitaminB12"]);
  });
});
