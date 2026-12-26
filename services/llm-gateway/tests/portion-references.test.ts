import { expect, it } from "vitest";
import { portionGuidance } from "../../../references/food-portions/portionWeightReferences";
import { visionSystemPrompt } from "../src/shared/vision";
import { createHash } from "node:crypto";
import { referenceImage, referenceLegend, weighedPortions } from "../../../references/food-portions/visualReferences";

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

it("pins the reviewed contact sheet and bounds the per-request payload", () => {
  const jpeg = Buffer.from(referenceImage.base64, "base64");
  expect(createHash("sha256").update(jpeg).digest("hex")).toBe("fffa9c1dd02ab8a2d5a05593e07576fd8de191d5cb90f57f191e60641b6c83ff");
  expect(jpeg.length).toBeLessThan(24 * 1024);
  expect(referenceLegend.length).toBeLessThan(500);
  expect(weighedPortions.map(p => [p.position, p.food, p.grams])).toEqual([
    ["top left", "chicken", 167], ["top right", "white rice", 75],
    ["bottom left", "scrambled eggs", 112], ["bottom right", "broccoli", 112],
  ]);
});

it("checks each tile against 4P + 4C + 9F and USDA fiber per 100 g", () => {
  const fiberPer100 = [0, 0.4, 0, 3.3];
  for (const [i, p] of weighedPortions.entries()) {
    expect(p.fiber_g).toBeCloseTo(fiberPer100[i] * p.grams / 100, 3);
    expect(p.fiber_g).toBeLessThanOrEqual(p.carbs_g);
    const energy = 4 * (p.protein_g + p.carbs_g) + 9 * p.fat_g;
    // Total carbohydrate includes fiber. Allow for food-specific Atwater factors and rounding.
    expect(Math.abs(energy - p.kcal), p.food).toBeLessThanOrEqual(Math.max(2 * p.fiber_g, 0.06 * p.kcal));
    expect(referenceLegend).toContain(`${p.position}: ${p.food} ${p.grams}g | ${p.kcal}, ${p.protein_g}, ${p.carbs_g}, ${p.fat_g}, ${p.fiber_g}`);
  }
});
