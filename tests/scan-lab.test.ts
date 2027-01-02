import { describe, expect, it } from "vitest";
import { barcodeItem, itemFor, logLabel, sampleItems, scanTotals, takeFrame } from "../src/components/scan/scanModel";
import { FOOD_MAP } from "../src/data/foods";
import { MEAL_PHOTOS_ENABLED } from "../src/lib/mikeFeatures";

describe("phone scan review", () => {
  it("keeps Food off and previews an unscored, editable meal", async () => {
    expect(MEAL_PHOTOS_ENABLED).toBe(false);
    const rows = await sampleItems();
    expect(rows.every(r => r.confidence == null)).toBe(true);
    expect(rows.filter(r => r.check).map(r => r.title)).toEqual(["White rice"]);
    const totals = scanTotals(rows);
    expect(totals.grams.map(g => Math.round(g!))).toEqual([42, 54, 20]);
    expect(logLabel("today", 2000, totals.kcal)).toBe("Add to today · Leaves 1,420 kcal");
    rows[1].grams = "145";
    expect(logLabel("today", 2000, scanTotals(rows).kcal)).toBe("Add to today · Leaves 1,472 kcal");
  });
  it("uses the serving and only flags a supplied low food score", () => {
    const item = barcodeItem(FOOD_MAP["usda-168462"]);
    expect(item.grams).toBe("30");
    expect(item.confidence).toBeUndefined();
    expect(item.check).toBeFalsy();
    expect(itemFor({ ...item, confidence: 0.5 }).check).toBe(true);
    expect(itemFor({ ...item, confidence: 0.6 }).check).toBe(false);
  });
  it("doesn't sum unchecked rows or save invalid amounts", () => {
    const row = barcodeItem(FOOD_MAP["usda-168462"]);
    for (const grams of ["", "-2", "0", "5001", "NaN", "1.999"]) {
      const invalid = { ...row, grams };
      expect(scanTotals([invalid]).valid).toBe(false);
      expect(scanTotals([row, { ...invalid, selected: false }])).toEqual(scanTotals([row]));
    }
    expect(scanTotals([{ ...row, selected: false }]).valid).toBe(false);
  });
  it("doesn't invent calories for incomplete data or targets", () => {
    const row = barcodeItem(FOOD_MAP["usda-168462"]);
    expect(scanTotals([{ ...row, food: { ...row.food, per100g: {} } }]).kcal).toBeNull();
    expect(logLabel("yesterday", null, 30)).toBe("Add to yesterday");
    expect(logLabel("today", 40, null)).toBe("Add to today");
    expect(logLabel("today", 30, 40)).toBe("Add to today · 10 kcal over");
  });
  it("takes the actual frame out of a cropped landscape stream", () => {
    const video = { videoWidth: 1600, videoHeight: 800,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 800 }) } as HTMLVideoElement;
    let args: unknown[] = [];
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (...a: unknown[]) => { args = a; } }), toDataURL: () => "image" };
    const old = globalThis.document;
    try {
      Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => canvas } });
      expect(takeFrame(video, { left: 24, top: 160, width: 352 } as DOMRect)).toBe("image");
      expect(args).toEqual([video, 624, 160, 352, 352, 0, 0, 352, 352]);
    } finally {
      Object.defineProperty(globalThis, "document", { configurable: true, value: old });
    }
  });
});
