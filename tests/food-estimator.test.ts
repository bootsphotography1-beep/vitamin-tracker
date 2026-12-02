import { describe, expect, it } from "vitest";
import { CATALOG_MAP } from "../src/data/catalog";
import { FOOD_MAP } from "../src/data/foods";
import {
  estimateFoodGrams,
  estimateNutrientsForFood,
  mapSubjectAreaToPortion,
  matchAppleVisionLabelsToFoods,
  PREP_DENSITY_FACTORS,
  QUICK_ESTIMATE_FOOD_IDS,
  VISUAL_PORTION_ANCHORS,
} from "../src/lib/foodEstimator";
import { CATALOG_FOODS } from "../src/data/catalog";

const banana = FOOD_MAP["usda-173944"]; // 1 medium (118 g) is servings[0]
const oats = FOOD_MAP["usda-173904"]; // Serving (40 g) is servings[0]
const tuna = FOOD_MAP["usda-171986"]; // vitamin D is NOT reported for this food

describe("visual portion anchors and preparation factors", () => {
  it("defines the five anchors with the documented multipliers", () => {
    expect(VISUAL_PORTION_ANCHORS.map((a) => a.id)).toEqual([
      "thumb", "palm", "cupped-hand", "fist", "plate",
    ]);
    expect(VISUAL_PORTION_ANCHORS.map((a) => a.multiplier)).toEqual([
      0.25, 0.85, 1.0, 1.45, 2.2,
    ]);
    expect(VISUAL_PORTION_ANCHORS.map((a) => a.label)).toEqual([
      "Thumb / 1 tbsp",
      "Palm / deck of cards",
      "Cupped hand / medium",
      "Fist / 1 cup",
      "Full bowl / plate",
    ]);
  });

  it("defines the four preparation/density factors", () => {
    expect(PREP_DENSITY_FACTORS.map((p) => p.id)).toEqual([
      "fresh", "cooked", "dense", "light",
    ]);
    expect(PREP_DENSITY_FACTORS.map((p) => p.factor)).toEqual([1.0, 1.15, 1.3, 0.75]);
  });
});

describe("estimateFoodGrams", () => {
  it("uses the food's own first serving as the reference portion", () => {
    const result = estimateFoodGrams({
      food: banana, anchorId: "cupped-hand", prepId: "fresh",
    });
    // 118 g × 1.0 × 1.0 = 118 g, ±15% -> 100..136
    expect(result.grams).toBe(118);
    expect(result.minGrams).toBe(100);
    expect(result.maxGrams).toBe(136);
  });

  it("scales by the anchor multiplier and the preparation factor", () => {
    expect(estimateFoodGrams({ food: banana, anchorId: "thumb", prepId: "fresh" }).grams).toBe(30); // 118 × 0.25
    expect(estimateFoodGrams({ food: oats, anchorId: "plate", prepId: "fresh" }).grams).toBe(88); // 40 × 2.2
    expect(estimateFoodGrams({ food: banana, anchorId: "thumb", prepId: "fresh" }).minGrams).toBe(26);
    expect(estimateFoodGrams({ food: banana, anchorId: "thumb", prepId: "fresh" }).maxGrams).toBe(35);
  });

  it("applies a fine-tune percent and multiplies all three factors together", () => {
    // 118 × 2.2 × 1.3 × 1.6 = 539.968 -> 540
    const result = estimateFoodGrams({
      food: banana, anchorId: "plate", prepId: "dense", fineTunePercent: 60,
    });
    expect(result.grams).toBe(540);
    expect(result.minGrams).toBe(Math.round(540 * 0.85));
    expect(result.maxGrams).toBe(Math.round(540 * 1.15));

    const light = estimateFoodGrams({
      food: oats, anchorId: "palm", prepId: "light", fineTunePercent: -40,
    });
    // 40 × 0.85 × 0.75 × 0.6 = 15.3 -> 15
    expect(light.grams).toBe(15);
  });

  it("clamps the fine-tune to -40..+60 and treats NaN as no adjustment", () => {
    const base = estimateFoodGrams({ food: banana, anchorId: "cupped-hand", prepId: "fresh" }).grams;
    expect(estimateFoodGrams({
      food: banana, anchorId: "cupped-hand", prepId: "fresh", fineTunePercent: 200,
    }).grams).toBe(Math.round(base * 1.6));
    expect(estimateFoodGrams({
      food: banana, anchorId: "cupped-hand", prepId: "fresh", fineTunePercent: -200,
    }).grams).toBe(Math.round(base * 0.6));
    expect(estimateFoodGrams({
      food: banana, anchorId: "cupped-hand", prepId: "fresh", fineTunePercent: Number.NaN,
    }).grams).toBe(base);
  });

  it("clamps the final grams to 5..2500 and keeps the range non-negative", () => {
    const tiny = estimateFoodGrams({
      food: { servings: [{ label: "tiny", grams: 1 }] },
      anchorId: "thumb", prepId: "light", fineTunePercent: -40,
    });
    expect(tiny.grams).toBe(5);
    expect(tiny.minGrams).toBe(5);

    const huge = estimateFoodGrams({
      food: { servings: [{ label: "huge", grams: 2000 }] },
      anchorId: "plate", prepId: "dense", fineTunePercent: 60,
    });
    expect(huge.grams).toBe(2500);
    expect(huge.maxGrams).toBe(Math.round(2500 * 1.15));
  });

  it("falls back to a 100 g reference when a food has no servings", () => {
    const result = estimateFoodGrams({
      food: { servings: [] }, anchorId: "cupped-hand", prepId: "fresh",
    });
    expect(result.grams).toBe(100);
    expect(result.basisSummary).toContain("100 g default reference");
  });

  it("discloses the basis and the honest uncertainty", () => {
    const result = estimateFoodGrams({
      food: banana, anchorId: "fist", prepId: "cooked", fineTunePercent: 10,
    });
    expect(result.basisSummary).toContain("1 medium (118 g)");
    expect(result.basisSummary).toContain("Fist / 1 cup");
    expect(result.basisSummary).toContain("Cooked / steamed");
    expect(result.basisSummary).toContain("+10%");
    expect(result.confidenceNote).toMatch(/estimate/i);
    expect(result.confidenceNote).toMatch(/range/i);
    expect(result.confidenceNote).toMatch(/refine/i);
  });
});

describe("estimateNutrientsForFood", () => {
  it("scales only reported nutrients and never invents an unreported one", () => {
    const scaled = estimateNutrientsForFood(banana, 118);
    // banana per 100 g: energy 89, fiber 2.6, vitaminC 8.7, magnesium 27
    expect(scaled.energy).toBeCloseTo(105.02, 2);
    expect(scaled.fiber).toBeCloseTo(3.07, 2);
    expect(scaled.vitaminC).toBeCloseTo(10.27, 2);
    expect(scaled.magnesium).toBeCloseTo(31.86, 2);

    const tunaScaled = estimateNutrientsForFood(tuna, 85);
    expect(tunaScaled.energy).toBeCloseTo(98.6, 2);
    // Light tuna has no vitamin D row in the source -> unknown, never zero.
    expect(tuna.per100g.vitaminD).toBeUndefined();
    expect(tunaScaled.vitaminD).toBeNull();
  });
});

describe("QUICK_ESTIMATE_FOOD_IDS", () => {
  it("contains 6-8 verified catalog foods", () => {
    expect(QUICK_ESTIMATE_FOOD_IDS.length).toBeGreaterThanOrEqual(6);
    expect(QUICK_ESTIMATE_FOOD_IDS.length).toBeLessThanOrEqual(8);
    expect(new Set(QUICK_ESTIMATE_FOOD_IDS).size).toBe(QUICK_ESTIMATE_FOOD_IDS.length);
    for (const id of QUICK_ESTIMATE_FOOD_IDS) {
      expect(CATALOG_MAP[id], id).toBeDefined();
      expect(CATALOG_MAP[id].name.length, id).toBeGreaterThan(0);
    }
  });
});

describe("Apple Vision on-device portion & label mapping", () => {
  it("maps foreground frame area ratios across all five calibrated portion anchors", () => {
    expect(mapSubjectAreaToPortion(0.06).anchorId).toBe("thumb");
    expect(mapSubjectAreaToPortion(0.16).anchorId).toBe("palm");
    expect(mapSubjectAreaToPortion(0.30).anchorId).toBe("cupped-hand");
    // Real smartphone framing (36–45% coverage) stays cupped-hand (~1x) instead of inflating to fist (1.45x)
    expect(mapSubjectAreaToPortion(0.42).anchorId).toBe("cupped-hand");
    expect(mapSubjectAreaToPortion(0.58).anchorId).toBe("fist");
    expect(mapSubjectAreaToPortion(0.74).anchorId).toBe("plate");
  });

  it("matches sourdough explicitly and via pale-crumb/crust visual cues instead of misclassifying as whole wheat", () => {
    const explicit = matchAppleVisionLabelsToFoods(
      [
        { identifier: "bread", confidence: 0.91 },
        { identifier: "sourdough", confidence: 0.28 },
      ],
      CATALOG_FOODS,
      4,
    );
    expect(explicit[0].food.id).toBe("usda-172675");
    expect(explicit[0].food.name.toLowerCase()).toContain("sourdough");

    // Generic "bread" label with pale open crumb + golden crust cues -> sourdough first, alternatives offered
    const byVisualCues = matchAppleVisionLabelsToFoods(
      [{ identifier: "bread", confidence: 0.88 }],
      CATALOG_FOODS,
      4,
      {
        meanLuminance: 0.64,
        centerLuminance: 0.72,
        edgeLuminance: 0.44,
        warmBrownRatio: 0.18,
        paleCrumbRatio: 0.56,
        greenRatio: 0.01,
        crustContrast: 0.28,
      },
    );
    expect(byVisualCues[0].food.id).toBe("usda-172675");
    expect(byVisualCues.length).toBeGreaterThanOrEqual(3);

    // Dark brown uniform crumb -> whole-wheat bread wins
    const wholeWheatCues = matchAppleVisionLabelsToFoods(
      [{ identifier: "bread", confidence: 0.88 }],
      CATALOG_FOODS,
      4,
      {
        meanLuminance: 0.41,
        centerLuminance: 0.44,
        edgeLuminance: 0.36,
        warmBrownRatio: 0.62,
        paleCrumbRatio: 0.05,
        greenRatio: 0.0,
        crustContrast: 0.08,
      },
    );
    expect(wholeWheatCues[0].food.id).toBe("usda-172688");
  });

  it("uses realistic 50 g slice baseline for sourdough photo estimates and real USDA IDs for salmon/pasta/tomato", () => {
    const sourdough = CATALOG_MAP["usda-172675"];
    expect(sourdough).toBeDefined();
    const est = estimateFoodGrams({
      food: sourdough,
      anchorId: "cupped-hand",
      prepId: "fresh",
      visionContext: {
        model: "Apple Vision (on-device)",
        subjectAreaRatio: 0.36,
        segmentationMethod: "foreground_mask",
        matchedLabel: "sourdough",
        confidence: 0.85,
      },
    });
    expect(est.grams).toBe(50);

    // Manual Cal AI sourdough pick (without Apple Vision context) also starts at 50 g medium slice
    const manualEst = estimateFoodGrams({
      food: sourdough,
      anchorId: "cupped-hand",
      prepId: "fresh",
    });
    expect(manualEst.grams).toBe(50);
    expect(manualEst.minGrams).toBe(43);
    expect(manualEst.maxGrams).toBe(58);

    const salmon = matchAppleVisionLabelsToFoods([{ identifier: "salmon", confidence: 0.9 }], CATALOG_FOODS, 2);
    expect(salmon[0].food.id).toBe("usda-175168");
    expect(salmon[0].food.name.toLowerCase()).toContain("salmon");

    const tomato = matchAppleVisionLabelsToFoods([{ identifier: "tomato", confidence: 0.9 }], CATALOG_FOODS, 2);
    expect(tomato[0].food.id).toBe("usda-170457");
    expect(tomato[0].food.name.toLowerCase()).toContain("tomato");

    const pasta = matchAppleVisionLabelsToFoods([{ identifier: "pasta", confidence: 0.9 }], CATALOG_FOODS, 2);
    expect(pasta[0].food.id).toBe("usda-169737");
    expect(pasta[0].food.name.toLowerCase()).toContain("pasta");
  });

  it("matches Apple Vision food labels to verified USDA foods while skipping generic tags", () => {
    const matches = matchAppleVisionLabelsToFoods(
      [
        { identifier: "plate", confidence: 0.99 },
        { identifier: "food", confidence: 0.97 },
        { identifier: "banana", confidence: 0.92 },
        { identifier: "oatmeal", confidence: 0.41 },
      ],
      CATALOG_FOODS,
      3,
    );
    expect(matches.length).toBeGreaterThanOrEqual(2);
    expect(matches[0].food.id).toBe("usda-173944");
    expect(matches[0].label).toBe("banana");
    expect(matches.some((m) => m.food.id === "usda-173905")).toBe(true);
  });

  it("includes Apple Vision provenance in basisSummary when visionContext is supplied", () => {
    const result = estimateFoodGrams({
      food: banana,
      anchorId: "cupped-hand",
      prepId: "fresh",
      visionContext: {
        model: "Apple Vision (on-device)",
        subjectAreaRatio: 0.31,
        segmentationMethod: "foreground_mask",
        matchedLabel: "banana",
        confidence: 0.94,
      },
    });
    expect(result.basisSummary).toContain("Apple Vision (on-device)");
    expect(result.basisSummary).toContain("31% foreground frame area");
    expect(result.confidenceNote).toContain("Apple Vision");
  });
});
