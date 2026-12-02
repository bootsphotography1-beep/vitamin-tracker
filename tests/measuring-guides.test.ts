// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FOOD_SCALE_GUIDE,
  FOOD_SCALE_STEPS,
  MEASURING_GUIDES,
  MEASURING_TOOLS_GUIDE,
  MEASURING_TOOLS_STEPS,
  consumePendingHelpAnchor,
  getMeasuringGuide,
  guideForUnit,
  isMeasuringGuideAnchor,
  setPendingHelpAnchor,
} from "../src/data/measuringGuides";
import { GRAMS_UNIT_VALUE, UNIVERSAL_UNITS } from "../src/lib/portionUnits";

const PENDING_HELP_ANCHOR_KEY = "mike:pending-help-anchor";

const MEDICAL_CLAIM_PATTERN =
  /\b(cure|cures|treat|treats|treatment|prevent|prevents|diagnose|diagnosis|disease|illness|therapy|prescription|clinical|symptom|deficiency|supplement|dosage)\b/i;

const JUDGMENTAL_LANGUAGE_PATTERN =
  /\b(bad|wrong|lazy|cheat|cheating|guilt|guilty|failure|fail|ruin|terrible)\b/i;

describe("measuringGuides structure & copy guards", () => {
  it("exports both guides in MEASURING_GUIDES with stable anchors", () => {
    expect(MEASURING_GUIDES).toHaveLength(2);
    expect(MEASURING_GUIDES[0]).toBe(FOOD_SCALE_GUIDE);
    expect(MEASURING_GUIDES[1]).toBe(MEASURING_TOOLS_GUIDE);

    expect(FOOD_SCALE_GUIDE.id).toBe("food-scale");
    expect(FOOD_SCALE_GUIDE.anchorId).toBe("help-food-scale");
    expect(MEASURING_TOOLS_GUIDE.id).toBe("measuring-tools");
    expect(MEASURING_TOOLS_GUIDE.anchorId).toBe("help-measuring-tools");
  });

  it("keeps a single source of truth for 4 non-empty steps per guide", () => {
    expect(FOOD_SCALE_STEPS).toBe(FOOD_SCALE_GUIDE.steps);
    expect(MEASURING_TOOLS_STEPS).toBe(MEASURING_TOOLS_GUIDE.steps);

    for (const guide of MEASURING_GUIDES) {
      expect(guide.tabLabel.trim().length).toBeGreaterThan(0);
      expect(guide.title.trim().length).toBeGreaterThan(0);
      expect(guide.subtitle.trim().length).toBeGreaterThan(0);
      expect(guide.steps).toHaveLength(4);

      for (const step of guide.steps) {
        expect(step.title.trim().length).toBeGreaterThan(0);
        expect(step.body.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("enforces short, single-sentence step copy without medical claims", () => {
    for (const guide of MEASURING_GUIDES) {
      for (const step of guide.steps) {
        expect(step.body.length).toBeLessThanOrEqual(140);
        expect(step.body).not.toMatch(/[\r\n]/);
        // Single sentence: ends with terminal punctuation and has no mid-body sentence breaks.
        expect(step.body.trim()).toMatch(/[.!?]$/);
        const sentenceTerminators = step.body.match(/[.!?](?:\s|$)/g) ?? [];
        expect(sentenceTerminators).toHaveLength(1);
        expect(step.title).not.toMatch(MEDICAL_CLAIM_PATTERN);
        expect(step.body).not.toMatch(MEDICAL_CLAIM_PATTERN);
      }
      expect(guide.subtitle).not.toMatch(MEDICAL_CLAIM_PATTERN);
    }
  });

  it("covers accurate, non-judgmental kitchen practices in the measuring tools guide", () => {
    const combinedText = MEASURING_TOOLS_GUIDE.steps
      .map((s) => `${s.title} ${s.body}`)
      .join(" ");

    expect(combinedText).toMatch(/level/i);
    expect(combinedText).toMatch(/eye level/i);
    expect(combinedText).toMatch(/pack/i);
    expect(combinedText).toMatch(/brown sugar/i);
    expect(combinedText).toMatch(/scale.*more accurate|more accurate.*scale/i);

    for (const step of MEASURING_TOOLS_GUIDE.steps) {
      expect(step.title).not.toMatch(JUDGMENTAL_LANGUAGE_PATTERN);
      expect(step.body).not.toMatch(JUDGMENTAL_LANGUAGE_PATTERN);
    }
  });

  it("includes verified short YouTube tutorial metadata on both guides", () => {
    for (const guide of MEASURING_GUIDES) {
      expect(guide.video.source).toBe("YouTube");
      expect(guide.video.url).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]+$/);
      expect(guide.video.title.trim().length).toBeGreaterThan(0);
      expect(guide.video.duration.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("getMeasuringGuide", () => {
  it("returns the matching guide for each MeasuringGuideId", () => {
    expect(getMeasuringGuide("food-scale")).toBe(FOOD_SCALE_GUIDE);
    expect(getMeasuringGuide("measuring-tools")).toBe(MEASURING_TOOLS_GUIDE);
  });
});

describe("guideForUnit", () => {
  it("maps weight universal IDs and weight strings to food-scale", () => {
    const weightInputs = [
      GRAMS_UNIT_VALUE,
      "__grams__",
      "g",
      "g (grams)",
      "grams",
      "__unit:oz__",
      "oz",
      "oz (ounces)",
      "__unit:lb__",
      "lb",
      "100g",
      "kg",
    ];

    for (const input of weightInputs) {
      expect(guideForUnit(input).id, `unit "${input}"`).toBe("food-scale");
    }
  });

  it("maps volume universal IDs and volume strings to measuring-tools", () => {
    const volumeInputs = [
      "__unit:cup__",
      "cup",
      "1/2 cup",
      "1 cup (80 g)",
      "__unit:tbsp__",
      "2 tbsp",
      "1 tablespoon",
      "__unit:tsp__",
      "1 tsp",
      "teaspoon",
      "__unit:ml__",
      "250 ml",
      "__unit:fl_oz__",
      "8 fl oz",
      "fl. oz",
      "fluid ounces",
      "1 L",
      "1 liter",
    ];

    for (const input of volumeInputs) {
      expect(guideForUnit(input).id, `unit "${input}"`).toBe("measuring-tools");
    }
  });

  it("matches all UNIVERSAL_UNITS according to their mass vs. volume kind", () => {
    for (const unit of UNIVERSAL_UNITS) {
      const expected = unit.kind === "volume" ? "measuring-tools" : "food-scale";
      expect(guideForUnit(unit.id).id).toBe(expected);
      expect(guideForUnit(unit.label).id).toBe(expected);
      expect(guideForUnit(unit.shortLabel).id).toBe(expected);
    }
  });

  it("disambiguates fluid ounces (measuring-tools) from weight ounces (food-scale)", () => {
    expect(guideForUnit("fl oz").id).toBe("measuring-tools");
    expect(guideForUnit("__unit:fl_oz__").id).toBe("measuring-tools");
    expect(guideForUnit("fl. oz").id).toBe("measuring-tools");
    expect(guideForUnit("8 fl oz").id).toBe("measuring-tools");
    expect(guideForUnit("fluid ounces").id).toBe("measuring-tools");

    expect(guideForUnit("oz").id).toBe("food-scale");
    expect(guideForUnit("__unit:oz__").id).toBe("food-scale");
    expect(guideForUnit("oz (ounces)").id).toBe("food-scale");
    expect(guideForUnit("4 oz").id).toBe("food-scale");
  });

  it("falls back to food-scale for empty, nullish, and countable unit strings", () => {
    const fallbacks = [
      null,
      undefined,
      "",
      "   ",
      "1 medium",
      "1 slice",
      "1 scoop",
      "1 large egg",
      "1 bowl",
    ];

    for (const input of fallbacks) {
      expect(guideForUnit(input).id, `fallback "${String(input)}"`).toBe("food-scale");
    }
  });
});

describe("pending Help anchor helpers", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    consumePendingHelpAnchor();
  });

  afterEach(() => {
    window.sessionStorage.clear();
    consumePendingHelpAnchor();
  });

  it("isMeasuringGuideAnchor accepts only the two guide anchors", () => {
    expect(isMeasuringGuideAnchor("help-food-scale")).toBe(true);
    expect(isMeasuringGuideAnchor("help-measuring-tools")).toBe(true);

    expect(isMeasuringGuideAnchor("food-scale")).toBe(false);
    expect(isMeasuringGuideAnchor("measuring-tools")).toBe(false);
    expect(isMeasuringGuideAnchor("help-other")).toBe(false);
    expect(isMeasuringGuideAnchor("help-food-scale ")).toBe(false);
    expect(isMeasuringGuideAnchor("")).toBe(false);
    expect(isMeasuringGuideAnchor(null)).toBe(false);
    expect(isMeasuringGuideAnchor(undefined)).toBe(false);
  });

  it("setPendingHelpAnchor + consumePendingHelpAnchor is one-shot", () => {
    expect(consumePendingHelpAnchor()).toBeNull();

    setPendingHelpAnchor("help-measuring-tools");
    expect(window.sessionStorage.getItem(PENDING_HELP_ANCHOR_KEY)).toBe("help-measuring-tools");

    expect(consumePendingHelpAnchor()).toBe("help-measuring-tools");
    expect(window.sessionStorage.getItem(PENDING_HELP_ANCHOR_KEY)).toBeNull();
    expect(consumePendingHelpAnchor()).toBeNull();

    setPendingHelpAnchor("help-food-scale");
    expect(consumePendingHelpAnchor()).toBe("help-food-scale");
    expect(consumePendingHelpAnchor()).toBeNull();
  });

  it("recovers a valid pending anchor from sessionStorage when memory is empty", () => {
    window.sessionStorage.setItem(PENDING_HELP_ANCHOR_KEY, "help-measuring-tools");
    expect(consumePendingHelpAnchor()).toBe("help-measuring-tools");
    expect(consumePendingHelpAnchor()).toBeNull();

    window.sessionStorage.setItem(PENDING_HELP_ANCHOR_KEY, "unexpected-anchor");
    expect(consumePendingHelpAnchor()).toBeNull();
    expect(window.sessionStorage.getItem(PENDING_HELP_ANCHOR_KEY)).toBeNull();
  });
});
