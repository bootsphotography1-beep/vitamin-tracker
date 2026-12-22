import { describe, expect, it } from "vitest";
import { normalizeLabelOcrRequest, parseLabelOcrResult, type LabelRegion } from "../supabase/functions/mike-chat/labelOcr";
import { parseLabelOcrToCustomDraft } from "../src/lib/labelOcr";
import { customFoodFromDraft } from "../src/lib/customFoodDraft";
import { customToFood } from "../src/lib/foods";

function parse(body: object, fallback?: LabelRegion) {
  return parseLabelOcrResult(JSON.stringify(body), fallback);
}

describe("regional label photo to saved mobile food", () => {
  it("ignores front claims when the panel was unreadable and validates the optional identity photo", () => {
    const image = { mimeType: "image/jpeg", data: "YWJj" };
    expect(normalizeLabelOcrRequest({ image, front: image })).toMatchObject({ front: image });
    expect(normalizeLabelOcrRequest({ image, front: { ...image, data: "???" } })).toHaveProperty("error");
    const label = parse({ readable: false, name: "Bottle", perServing: { energy: 120, protein: 3 } });
    expect(label.confidence).toBe(0);
    expect(Object.values(label.perServing).every(value => value == null)).toBe(true);
  });
  it("accepts only supported region hints and prefers the panel", () => {
    const image = { mimeType: "image/jpeg", data: "YWJj" };
    expect(normalizeLabelOcrRequest({ image, region: "CA" })).toMatchObject({ region: "CA" });
    expect(normalizeLabelOcrRequest({ image, region: "invalid" })).not.toHaveProperty("region");
    expect(parse({ region: "CA" }, "EU").region).toBe("CA");
    expect(parse({}, "AU").region).toBe("AU");
    expect(parse({}).region).toBeNull();
  });
  it.each(["EU", "AU"] as const)("converts %s available carbs once from a 100 g panel", region => {
    const label = parse({ region, name: "Cereal", servingGrams: 50, perServing: { protein: 8 },
      per100g: { energyKj: 1673.6, protein: 10, carbohydrates: 60, fiber: 4, saltGrams: 1 } });
    expect(label.perServing).toMatchObject({ energy: 200, protein: 8, carbohydrates: 32, fiber: 2, sodium: 200 });
    const food = customToFood(customFoodFromDraft(parseLabelOcrToCustomDraft(label)));
    expect(food.labelRegion).toBe(region);
    expect(food.per100g).toMatchObject({ carbohydrates: 64, fiber: 4, netCarbs: 60 });
  });
  it("uses 100 g when it is the only stated basis and preserves zero", () => {
    const label = parse({ region: "EU", per100g: { energyKj: 0, saltGrams: 0, sugar: 0 } });
    expect(label.servingGrams).toBe(100);
    expect(label.perServing).toMatchObject({ energy: 0, sugar: 0, sodium: 0, fiber: null });
  });
  it("prefers explicit kcal and sodium, keeps unreported fields unknown", () => {
    const label = parse({ region: "EU", perServing: { energy: 90, sodium: 0, sugar: -3 },
      energyKj: 400, saltGrams: 1, availableCarbsGrams: 8 });
    expect(label.perServing).toMatchObject({ energy: 90, sodium: 0, carbohydrates: 8, sugar: null, fiber: null });
  });
  it.each(["US", "CA"] as const)("keeps %s total carbs and sugars intact", region => {
    const result = parse({ region, sugarsGrams: 4, perServing: { carbohydrates: 12, fiber: 3 } });
    expect(result.perServing).toMatchObject({ sugar: 4, carbohydrates: 12, fiber: 3 });
  });
  it("uses the CFIA 100 g sugars DV only in Canada", () => {
    expect(parse({ region: "CA", sugarsDvPercent: 7 }).perServing.sugar).toBe(7);
    expect(parse({ region: "CA", sugarsDvPercent: 7, perServing: { sugar: 0 } }).perServing.sugar).toBe(0);
    expect(parse({ region: "US", sugarsDvPercent: 7 }).perServing.sugar).toBeNull();
  });
});
