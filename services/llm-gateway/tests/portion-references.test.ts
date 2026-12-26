import { expect, it } from "vitest";
import { portionGuidance } from "../../../references/food-portions/portionWeightReferences";
import { visionSystemPrompt } from "../src/shared/vision";

it("includes one compact, attributed scale guide in both framing modes", () => {
  for (const framed of [false, true]) {
    expect(visionSystemPrompt(framed).split(portionGuidance)).toHaveLength(2);
  }
  expect(portionGuidance.length).toBeLessThan(1400);
  expect(portionGuidance.split("\n")).toHaveLength(3);
  for (const cue of ["NCI ASA24", "plate 26 cm", "quarter", "palm", "fork", "USDA", "Nutrition5k", "apple 142g", "examples only"]) {
    expect(portionGuidance).toContain(cue);
  }
  expect(portionGuidance).not.toMatch(/https?:|undefined|NaN/);
});
