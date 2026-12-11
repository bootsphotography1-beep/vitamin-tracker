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
import { RING_RADIUS, ringSectors } from "../src/components/macroRingLayout";
import type { Food } from "../src/data/foodTypes";
import { canUndoReceipt, resolveSaveEvent, savedRowsDetail } from "../src/components/saveConfirmationModel";
import { removeFirstMealLabel } from "../src/components/firstmeal/firstMealFormat";
import type { DiaryEntry } from "../src/lib/storage";

/* The daily flow (docs/design/mike-daily-flow/README.md · "Diary,
 * confirmation, and charts").
 *
 *  The load-bearing rules, all pinned here:
 *   - the preview card reads the SELECTED DAY against the ACTIVE
 *     reference, and never invents an amount;
 *   - an amount no food reported is a dash over a neutral track, never a
 *     zero and never a borrowed number;
 *   - the ring's sectors are contiguous and retain their original order;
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

/** The general FDA Daily Values — the table in force without a profile. */
const GENERAL: NutritionProfile = {};

describe("the Diary's daily-nutrient preview", () => {
  it("reads the day's energy and the grams the day actually carries", () => {
    const preview = buildDiaryNutrientPreview(totalsFor(BOARD_DAY), GENERAL);
    expect(preview.energyText).toBe("1,382 kcal");
    expect(preview.macroLine).toBe("Protein 86 g · Carbs 119 g · Fat 32 g");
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

  it("builds Cronometer-style total-logged target bars for energy and macros", () => {
    const preview = buildDiaryNutrientPreview(totalsFor(BOARD_DAY), GENERAL);
    expect(preview.targetBars.map((b) => b.label)).toEqual(["Energy", "Protein", "Carbs", "Fat"]);
    expect(preview.targetBars[0].text).toBe("1,382 / 2,000 kcal");
    expect(preview.targetBars[0].percent).toBe(69);
    expect(preview.targetBars[1].text).toBe("86 / 50 g");
    expect(preview.targetBars[1].overTarget).toBe(true);
  });

  it("never abbreviates an amount it does not have", () => {
    expect(diaryMacroSegment("protein", total("protein", null))).toBe("Protein —");
    expect(diaryMacroSegment("protein", total("protein", 0))).toBe("Protein 0 g");
  });
});

describe("the macro ring", () => {
  it("starts at twelve o'clock and closes the ring", () => {
    const sectors = ringSectors({ protein: 31, carbohydrates: 43, totalFat: 26 });
    const circumference = 2 * Math.PI * RING_RADIUS;
    expect(sectors.map((sector) => sector.id)).toEqual(["protein", "carbohydrates", "totalFat"]);
    expect(sectors[0].offset).toBe(0);
    expect(sectors[1].offset).toBeCloseTo(0.31 * circumference, 5);
    expect(sectors[2].offset).toBeCloseTo(0.74 * circumference, 5);
    expect(sectors.reduce((sum, sector) => sum + sector.length, 0)).toBeCloseTo(circumference, 5);
  });

  it("draws no sector at all when there is no split", () => {
    expect(ringSectors(null)).toEqual([]);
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
    expect(event!.undoLabel).toBe("Undo last add");
    expect(event!.ids).toEqual(["a"]);
    expect("inlineLabel" in event!).toBe(false);
  });

  it("names the exact saved row and the Diary's scoped removal", () => {
    const row = {
      id: "a", date: "2026-11-21", meal: "lunch", foodId: "usda-173944",
      name: "Banana", grams: 60, addedAt: 1,
    } as DiaryEntry;
    expect(savedRowsDetail([row])).toBe("Banana · 60 g");
    expect(savedRowsDetail([row, { ...row, id: "b" }])).toBe("2 foods");
    expect(savedRowsDetail([])).toBe("");
    // With a food resolver the detail carries the calories for the grams entered.
    const banana = { id: "usda-173944", per100g: { energy: 89 } } as unknown as Food;
    const getFood = (id: string) => (id === "usda-173944" ? banana : undefined);
    expect(savedRowsDetail([row], getFood)).toBe("Banana · 60 g · 53 kcal");
    expect(savedRowsDetail([row, { ...row, id: "b", grams: 100 }], getFood)).toBe("2 foods · 142 kcal");
    // A food with no known energy keeps the grams-only line rather than showing 0 kcal.
    expect(savedRowsDetail([{ ...row, foodId: "gone" }], getFood)).toBe("Banana · 60 g");
    expect(removeFirstMealLabel("Lunch")).toBe("Remove first lunch");
    expect(removeFirstMealLabel(null)).toBe("Remove first logged meal");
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
    expect(event!.undoLabel).toBe("Undo meal · Lunch");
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
