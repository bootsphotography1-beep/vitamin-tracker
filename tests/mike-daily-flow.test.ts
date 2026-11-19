import { describe, expect, it } from "vitest";
import { NUTRIENT_MAP, type NutrientId } from "../src/data/nutrients";
import type { NutrientTotal } from "../src/lib/nutrition";
import type { NutritionProfile } from "../src/lib/nutrientReference";
import type { FirstMealReceipt } from "../src/lib/firstMeal";
import type { LastLog, LogReward } from "../src/state/AppStateContext";
import {
  buildDiaryNutrientPreview,
  diaryMacroSegment,
  DIARY_PREVIEW_NUTRIENTS,
} from "../src/components/diaryNutrientPreviewModel";
import {
  MIN_LABEL_SEPARATION,
  RING_VIEW_HEIGHT,
  RING_VIEW_WIDTH,
  ringLabels,
  ringSectors,
  smallestGap,
} from "../src/components/macroRingLayout";
import { canUndoReceipt, resolveSaveEvent } from "../src/components/saveConfirmationModel";
import { buildMacroSplit, macroEnergyShares, type MacroTargets } from "../src/components/macroTotalsModel";

/* The daily flow (docs/design/mike-daily-flow/README.md · "Diary,
 * confirmation, and charts").
 *
 *  The load-bearing rules, all pinned here:
 *   - the preview card reads the SELECTED DAY against the ACTIVE
 *     reference, and never invents an amount;
 *   - an amount no food reported is a dash over a neutral track, never a
 *     zero and never a borrowed number;
 *   - the ring's centre stays empty and every label stays outside the
 *     ring, beside its own sector;
 *   - a confirmation belongs to ONE save event, names exactly that save's
 *     rows, and never survives a relaunch. */

function total(id: NutrientId, sum: number | null, complete = true): NutrientTotal {
  return { id, label: NUTRIENT_MAP[id].label, unit: NUTRIENT_MAP[id].unit, sum, complete };
}

function totalsFor(
  values: Partial<Record<NutrientId, number | null>>,
  incomplete: NutrientId[] = [],
): Record<NutrientId, NutrientTotal> {
  const out = {} as Record<NutrientId, NutrientTotal>;
  for (const id of Object.keys(NUTRIENT_MAP) as NutrientId[]) {
    const value = id in values ? values[id] ?? null : null;
    out[id] = total(id, value, !incomplete.includes(id));
  }
  return out;
}

/** The board's day: 1,382 kcal, 86 g protein, 119 g carbs, 32 g fat. */
const BOARD_DAY = {
  energy: 1382,
  protein: 86,
  carbohydrates: 119,
  totalFat: 32,
  fiber: 16,
  iron: 19,
  vitaminC: 76,
};

const BOARD_TARGETS: MacroTargets = { energy: 2250, protein: 112.5, carbohydrates: 281.25, totalFat: 75 };

/** The general FDA Daily Values — the table in force without a profile. */
const GENERAL: NutritionProfile = {};

describe("the Diary's daily-nutrient preview", () => {
  it("reads the day's energy and the grams the day actually carries", () => {
    const preview = buildDiaryNutrientPreview(totalsFor(BOARD_DAY), GENERAL);
    expect(preview.energyText).toBe("1,382 kcal");
    expect(preview.macroLine).toBe("86 g P · 119 g C · 32 g F");
  });

  it("reads the board's three small readings against the active reference", () => {
    const preview = buildDiaryNutrientPreview(totalsFor(BOARD_DAY), GENERAL);
    expect(DIARY_PREVIEW_NUTRIENTS).toEqual(["fiber", "iron", "vitaminC"]);
    expect(preview.readings.map((reading) => reading.label)).toEqual(["Fiber", "Iron", "Vitamin C"]);
    expect(preview.readings.map((reading) => reading.text)).toEqual([
      "16 of 28 g",
      "19 of 18 mg",
      "76 of 90 mg",
    ]);
    // Fiber is below its reference, iron has reached it, vitamin C has not.
    expect(preview.readings.map((reading) => reading.status)).toEqual(["below", "reached", "below"]);
    expect(preview.readings[0].fill).toBeCloseTo(16 / 28, 5);
    expect(preview.readings[1].fill).toBe(1);
    expect(preview.readings[2].fill).toBeCloseTo(76 / 90, 5);
  });

  it("uses a dash and a neutral track for an unknown amount", () => {
    const preview = buildDiaryNutrientPreview(totalsFor({ energy: 900 }), GENERAL);
    expect(preview.energyText).toBe("900 kcal");
    expect(preview.macroLine).toBe("Protein — · Carbs — · Fat —");
    for (const reading of preview.readings) {
      expect(reading.text).toBe("—");
      expect(reading.fill).toBe(0);
      expect(reading.status).toBe("no-data");
    }
  });

  it("keeps a measured zero at zero", () => {
    const preview = buildDiaryNutrientPreview(totalsFor({ ...BOARD_DAY, fiber: 0 }), GENERAL);
    expect(preview.readings[0].text).toBe("0 of 28 g");
    expect(preview.readings[0].status).toBe("below");
    expect(preview.readings[0].fill).toBe(0);
  });

  it("marks a sum that covers only some of the logged foods", () => {
    const totals = totalsFor(BOARD_DAY, ["iron"]);
    const preview = buildDiaryNutrientPreview(totals, GENERAL);
    expect(preview.readings[1].partial).toBe(true);
    expect(preview.readings[0].partial).toBe(false);
  });

  it("never abbreviates an amount it does not have", () => {
    expect(diaryMacroSegment("protein", total("protein", null))).toBe("Protein —");
    expect(diaryMacroSegment("protein", total("protein", 0))).toBe("0 g P");
  });
});

describe("the macro ring", () => {
  function labelsFor(shares: Record<"protein" | "carbohydrates" | "totalFat", number>) {
    const totals = totalsFor({ energy: 1482, protein: 100, carbohydrates: 100, totalFat: 100 });
    const split = buildMacroSplit(totals, shares, BOARD_TARGETS);
    const sectors = ringSectors(shares);
    return { sectors, labels: ringLabels(sectors, split.rows) };
  }

  it("starts at twelve o'clock and closes the ring", () => {
    const { sectors } = labelsFor({ protein: 31, carbohydrates: 43, totalFat: 26 });
    expect(sectors.map((sector) => sector.id)).toEqual(["protein", "carbohydrates", "totalFat"]);
    expect(sectors[0].startAngle).toBe(0);
    expect(sectors[1].startAngle).toBeCloseTo(31 * 3.6, 5);
    expect(sectors[2].startAngle).toBeCloseTo(74 * 3.6, 5);
    // The three sectors add up to the whole ring.
    expect(sectors.reduce((sum, sector) => sum + sector.share, 0)).toBeCloseTo(100, 5);
  });

  it("keeps every label beside its own sector and inside the box", () => {
    const { labels } = labelsFor({ protein: 31, carbohydrates: 43, totalFat: 26 });
    expect(labels).toHaveLength(3);
    expect(labels.map((label) => label.label)).toEqual(["Protein", "Carbs", "Fat"]);
    expect(labels.map((label) => label.percentText)).toEqual(["31%", "43%", "26%"]);
    expect(labels.map((label) => label.fallback)).toEqual([false, false, false]);
    for (const label of labels) {
      expect(label.x).toBeGreaterThanOrEqual(0);
      expect(label.x).toBeLessThanOrEqual(RING_VIEW_WIDTH);
      expect(label.y).toBeGreaterThanOrEqual(0);
      expect(label.y).toBeLessThanOrEqual(RING_VIEW_HEIGHT);
    }
    // The board's day: protein right, carbs below, fat left.
    const byId = new Map(labels.map((label) => [label.id, label]));
    expect(byId.get("protein")!.x).toBeGreaterThan(RING_VIEW_WIDTH / 2);
    expect(byId.get("carbohydrates")!.y).toBeGreaterThan(RING_VIEW_HEIGHT / 2);
    expect(byId.get("totalFat")!.x).toBeLessThan(RING_VIEW_WIDTH / 2);
  });

  it("moves a tiny sector to a readable position instead of colliding", () => {
    // Carbs share 3% and sit right next to protein: their labels would
    // overlap, so the labels move to the three readable positions.
    const { labels } = labelsFor({ protein: 30, carbohydrates: 3, totalFat: 67 });
    // The labels' angles, clockwise from twelve o'clock, in order.
    const angles = labels
      .map((label) => {
        const radians = Math.atan2(label.x - RING_VIEW_WIDTH / 2, RING_VIEW_HEIGHT / 2 - label.y);
        return ((radians * 180) / Math.PI + 360) % 360;
      })
      .sort((a, b) => a - b);
    expect(smallestGap(angles)).toBeGreaterThanOrEqual(MIN_LABEL_SEPARATION);
    // The tiny sector is the one that moved.
    expect(labels.find((label) => label.id === "carbohydrates")!.fallback).toBe(true);
    // The biggest sector keeps the position nearest its own.
    expect(labels.find((label) => label.id === "totalFat")!.x).toBeLessThan(RING_VIEW_WIDTH / 2);
  });

  it("draws no sector at all when there is no split", () => {
    expect(ringSectors(null)).toEqual([]);
    expect(ringLabels([], [])).toEqual([]);
  });
});

describe("the save confirmation", () => {
  const reward: LogReward = { id: "lr-a", kind: "regular", entryIds: ["a"] };
  const log: LastLog = { ids: ["a"], label: "Added to Breakfast" };

  const receipt: FirstMealReceipt = {
    draftId: "d1",
    date: "2026-11-19",
    meal: "lunch",
    entryIds: ["a", "b"],
    rows: [],
    savedAt: 1,
    staleChoice: null,
    undone: false,
    undoneAt: null,
  };

  it("offers nothing when no save happened in this session", () => {
    expect(resolveSaveEvent(null, null, null)).toBeNull();
    expect(resolveSaveEvent(null, null, receipt)).toBeNull();
  });

  it("confirms a fresh save and names exactly its rows", () => {
    const event = resolveSaveEvent(reward, log, null);
    expect(event).not.toBeNull();
    expect(event!.label).toBe("Added to Breakfast");
    expect(event!.undoLabel).toBe("Undo");
    expect(event!.ids).toEqual(["a"]);
  });

  it("offers nothing when the signal and the log describe different rows", () => {
    // An edit of an existing row raises the log but is not a new save.
    expect(resolveSaveEvent(reward, { ids: ["z"], label: "Added to Breakfast" }, null)).toBeNull();
  });

  it("confirms a first-meal save with the real meal", () => {
    const event = resolveSaveEvent(
      { id: "lr-a-b", kind: "first-meal", entryIds: ["a", "b"] },
      null,
      receipt,
    );
    expect(event!.label).toBe("Added to Lunch");
    expect(event!.undoLabel).toBe("Undo meal");
    expect(event!.ids).toEqual(["a", "b"]);
  });

  it("never confirms an undone meal", () => {
    const undone = { ...receipt, undone: true };
    expect(resolveSaveEvent({ id: "lr-a-b", kind: "first-meal", entryIds: ["a", "b"] }, null, undone)).toBeNull();
    expect(canUndoReceipt(undone, receipt.date, ["a", "b"])).toBe(false);
  });

  it("keeps the durable Undo of an earlier session without a banner", () => {
    expect(canUndoReceipt(receipt, receipt.date, ["a", "b"])).toBe(true);
    // Another day, or rows that are gone: there is nothing to undo.
    expect(canUndoReceipt(receipt, "2026-11-18", ["a", "b"])).toBe(false);
    expect(canUndoReceipt(receipt, receipt.date, [])).toBe(false);
  });
});
