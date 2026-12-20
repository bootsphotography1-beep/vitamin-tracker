import { afterEach, describe, expect, it, vi } from "vitest";
import { FOODS } from "../src/data/foods";
import { matchAppleVisionLabelsToFoods } from "../src/lib/foodEstimator";
import { readMeal, mealEntries, scanMeal, validGrams } from "../src/lib/localMeal";

afterEach(() => vi.unstubAllGlobals());

describe("meal review", () => {
  it("recognizes typed amounts locally and includes only confirmed items", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const review = await readMeal("2 eggs and a banana for breakfast", []);
    expect(review.meal).toBe("breakfast");
    expect(review.items).toHaveLength(2);
    review.items[0].selected = false;
    review.items[1].grams = "90.5";
    const entries = mealEntries(review.items, { date: "2026-12-01", time: "08:30", meal: review.meal });
    expect(entries).toMatchObject([{ grams: 90.5, amount: 90.5, unit: "g", foodId: "usda-173944", meal: "breakfast" }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requires corrections for unknown foods", async () => {
    await expect(readMeal("1 banana and 2 zzzqxzzqzz", [])).rejects.toThrow();
  });

  it("bounds servings and rejects invalid or non-decimal values", () => {
    for (const input of ["", "0", "NaN", "1e2", "1.001", "-1", "5001"]) expect(validGrams(input)).toBe(false);
    expect(validGrams("5000")).toBe(true);
  });

  it("does not substitute unrelated foods for scene or preparation labels", () => {
    const labels = ["table", "apple tree", "plantain", "salad", "omelet", "scrambled egg", "guacamole", "egg carton"];
    expect(matchAppleVisionLabelsToFoods(labels.map(identifier => ({ identifier, confidence: 0.9 })), FOODS)).toEqual([]);
  });

  it("distinguishes failed classification from an image without food matches", async () => {
    const captureAndEstimate = vi.fn()
      .mockResolvedValueOnce({ status: "error" })
      .mockResolvedValueOnce({ status: "analyzed", labels: [] });
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate } } });
    await expect(scanMeal("library")).rejects.toThrow(/read that photo/);
    await expect(scanMeal("library")).rejects.toThrow(/No food recognized/);
  });

  it("keeps the preview and labels out of diary entries, with no network request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const captureAndEstimate = vi.fn().mockResolvedValueOnce({ status: "cancelled" }).mockResolvedValueOnce({
      status: "analyzed", previewDataUrl: "data:image/jpeg;base64,fixture",
      labels: [{ identifier: "banana", confidence: 0.96 }, { identifier: "apple", confidence: 0.3 }],
      suggestedAnchorId: "palm", suggestedFineTunePercent: 0,
    });
    vi.stubGlobal("Capacitor", { getPlatform: () => "ios", Plugins: { MikeFoodVision: { captureAndEstimate } } });
    expect(await scanMeal("camera")).toBeNull();
    const review = (await scanMeal("library"))!;
    expect(captureAndEstimate).toHaveBeenLastCalledWith({ source: "library" });
    expect(review.preview).toBeTruthy();
    expect(review.items.map(item => item.selected)).toEqual([true, false]);
    const entries = mealEntries(review.items, { date: "2026-12-01", time: "", meal: review.meal });
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toMatch(/fixture|preview|confidence|jpeg|labels/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
