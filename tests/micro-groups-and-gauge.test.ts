import { describe, expect, it } from "vitest";
import {
  buildMicronutrientScore,
  MICRONUTRIENT_RING_SEGMENTS,
  SCORE_NUTRIENT_IDS,
  SCORE_RING_CENTRE,
} from "../src/components/diaryNutrientPreviewModel";
import {
  DEFAULT_GAUGE_GROUPS,
  GAUGE_GROUP_GAP_DEG,
  GAUGE_SIZE,
  GAUGE_START_DEG,
  GAUGE_STROKE,
  GAUGE_SWEEP_DEG,
  gaugeLayout,
  gaugeSegmentAngle,
  groupFill,
} from "../src/components/micronutrientGaugeGeometry";
import { flatSegmentTargetPoint } from "../src/components/ScoreRing3D";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import { toneOf } from "../src/lib/v7Micros";
import type { NutrientTotal } from "../src/lib/nutrition";

const totalsFor = (values: Partial<Record<NutrientId, number>> = {}) => {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) out[id] = { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum: values[id] ?? null, complete: true };
  return out;
};

describe("one grouping of the micronutrients (src/lib/v7Micros toneOf)", () => {
  const ids = (tone: string) => SCORE_NUTRIENT_IDS.filter((id) => toneOf(id) === tone);

  it("puts potassium and chloride in electrolytes, keeps calcium and magnesium in minerals, and counts choline with the vitamins", () => {
    expect(toneOf("potassium")).toBe("electrolyte");
    expect(toneOf("sodium")).toBe("electrolyte");
    expect(toneOf("chloride")).toBe("electrolyte");
    expect(toneOf("calcium")).toBe("mineral");
    expect(toneOf("magnesium")).toBe("mineral");
    expect(toneOf("choline")).toBe("vitamin");
    expect(toneOf("vitaminC")).toBe("vitamin");
  });

  it("keeps the scored total at 28: 14 vitamins, 12 minerals, 2 electrolytes (sodium is a limit, not scored)", () => {
    expect(SCORE_NUTRIENT_IDS).toHaveLength(28);
    expect(SCORE_NUTRIENT_IDS).not.toContain("sodium");
    expect(ids("vitamin")).toHaveLength(14);
    expect(ids("mineral")).toHaveLength(12);
    expect(ids("electrolyte")).toEqual(["potassium", "chloride"]);
  });

  it("is the grouping buildMicronutrientScore, Today's legend and the gauge all read", () => {
    const score = buildMicronutrientScore(totalsFor({ vitaminC: 1000, potassium: 5000, chloride: 4000 }), {}, true);
    expect(score.segments.map((s) => [s.id, s.group])).toEqual(SCORE_NUTRIENT_IDS.map((id) => [id, toneOf(id)]));
    expect(score.vitamins.total).toBe(14);
    expect(score.minerals.total).toBe(12);
    expect(score.electrolytes.total).toBe(2);
    expect(score.vitamins.total + score.minerals.total + score.electrolytes.total).toBe(score.total);
    expect(score.total).toBe(MICRONUTRIENT_RING_SEGMENTS);
    // The electrolyte count moves with potassium and chloride, and only with them.
    expect(score.electrolytes.covered).toBe(2);
    expect(score.minerals.covered).toBe(0);
    expect(DEFAULT_GAUGE_GROUPS.filter((g) => g === "electrolyte")).toHaveLength(2);
    expect(DEFAULT_GAUGE_GROUPS).toHaveLength(28);
  });
});

describe("the 270 degree gauge", () => {
  it("is 88 pt across with a 10 pt stroke, open at the bottom", () => {
    expect(GAUGE_SIZE).toBe(88);
    expect(GAUGE_STROKE).toBe(10);
    expect(GAUGE_SWEEP_DEG).toBe(270);
    // 135 is bottom left, 405 (= 45) is bottom right: the 90 degrees between them, at the bottom, are open.
    expect(GAUGE_START_DEG).toBe(135);
    const arcs = gaugeLayout(DEFAULT_GAUGE_GROUPS);
    expect(arcs[0].startDeg).toBe(GAUGE_START_DEG);
    expect(arcs[arcs.length - 1].endDeg).toBeCloseTo(GAUGE_START_DEG + GAUGE_SWEEP_DEG, 6);
  });

  it("draws one arc per group, widest for the group with the most nutrients, with a small gap between them", () => {
    const arcs = gaugeLayout(DEFAULT_GAUGE_GROUPS);
    expect(arcs.map((a) => a.group)).toEqual(["vitamin", "mineral", "electrolyte"]);
    expect(arcs.map((a) => a.members.length)).toEqual([14, 12, 2]);
    const span = (a: { startDeg: number; endDeg: number }) => a.endDeg - a.startDeg;
    expect(span(arcs[0])).toBeGreaterThan(span(arcs[1]));
    expect(span(arcs[1])).toBeGreaterThan(span(arcs[2]));
    expect(arcs[1].startDeg - arcs[0].endDeg).toBeCloseTo(GAUGE_GROUP_GAP_DEG, 6);
    // The electrolyte arc is no wider than its two nutrients' share.
    expect(span(arcs[2])).toBeCloseTo(((GAUGE_SWEEP_DEG - 2 * GAUGE_GROUP_GAP_DEG) * 2) / 28, 6);
  });

  it("fills each arc with the mean coverage of its nutrients and leaves the rest grey", () => {
    const groups = ["vitamin", "vitamin", "mineral", "electrolyte"] as const;
    expect(groupFill([1, 0.5, 0, 1], groups, "vitamin")).toBeCloseTo(0.75, 6);
    expect(groupFill([1, 0.5, 0, 1], groups, "mineral")).toBe(0);
    expect(groupFill([1, 0.5, 0, 1], groups, "electrolyte")).toBe(1);
    expect(groupFill([], groups, "mineral")).toBe(0);
    expect(groupFill([9, -3, Number.NaN, 2], groups, "vitamin")).toBeCloseTo(0.5, 6);
  });

  it("puts each nutrient at the middle of its slot, in group order, so a landing particle finds its arc", () => {
    const first = gaugeSegmentAngle(0);
    const potassium = gaugeSegmentAngle(SCORE_NUTRIENT_IDS.indexOf("potassium"));
    expect(first).toBeGreaterThan(GAUGE_START_DEG);
    expect(first).toBeLessThan(gaugeLayout(DEFAULT_GAUGE_GROUPS)[0].endDeg);
    expect(potassium).toBeGreaterThan(gaugeLayout(DEFAULT_GAUGE_GROUPS)[2].startDeg);
    const rect = { left: 10, top: 20, width: 88, height: 88 };
    const p = flatSegmentTargetPoint(rect, 0, 28);
    // Segment 0 is on the left of the gauge (vitamins start at bottom left).
    expect(p.x).toBeLessThan(rect.left + 44);
  });

  it("shows the 0 to 100 score in the centre; the covered count is the secondary line", () => {
    expect(SCORE_RING_CENTRE).toBe("score");
  });
});
