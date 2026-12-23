import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cookedAmountFromGrams,
  cookedWeightInvalid,
  defaultPortion,
  effectiveServingGrams,
  labelServingOf,
  parseCookedWeight,
  parsePortion,
  recipeShare,
  sanitizeUncookedServing,
  takeShare,
} from "../src/lib/cookedWeight";
import { customFoodFromDraft, draftErrors } from "../src/lib/customFoodDraft";
import { cookedUnitOfDraft } from "../src/lib/customFoodForm";
import { buildDiaryCsv, parseBackupJson } from "../src/lib/dataExport";
import { buildVerificationPayload } from "../src/lib/foodVerification/outbox";
import { customToFood, getFoodResolver } from "../src/lib/foods";
import { submitBarcodeLabel, type CustomFoodDraft } from "../src/lib/labelOcr";
import { scaleFood } from "../src/lib/nutrition";
import { sanitizeCustomRecipes, type CustomFood, type CustomRecipe } from "../src/lib/storage";
import { customFromSync, customToSync } from "../src/lib/sync/adapter";
import { customFoodFromRow, customFoodToRow } from "../src/lib/sync";
import { mergeCustomFood } from "../src/lib/sync";
import * as assistant from "../src/lib/mikeRecipeAssistant";

const RICE: CustomFoodDraft = {
  name: "Rice",
  servingGrams: "100",
  servingUnitId: "g",
  values: { energy: "360", protein: "7", carbohydrates: "80", totalFat: "1" },
};
const CHICKEN: CustomFoodDraft = {
  name: "Chicken",
  servingGrams: "400",
  servingUnitId: "g",
  cookedWeight: "300",
  cookedUnit: "g",
  values: { energy: "480", protein: "90", totalFat: "10" },
};

const kcalAt = (food: CustomFood, grams: number) => scaleFood(customToFood(food), grams).energy;

afterEach(() => vi.restoreAllMocks());

describe("cooked weight maths", () => {
  it("reads blank as no cooked weight and accepts comma decimals and ounces", () => {
    expect(parseCookedWeight("")).toBeNull();
    expect(parseCookedWeight("   ")).toBeNull();
    expect(parseCookedWeight(undefined)).toBeNull();
    expect(cookedWeightInvalid("")).toBe(false);
    expect(parseCookedWeight("1,5", "g")).toEqual({ amount: 1.5, unit: "g", grams: 1.5 });
    expect(parseCookedWeight("10", "oz")).toEqual({ amount: 10, unit: "oz", grams: 283.5 });
  });

  it.each(["0", "-5", "abc", "1.2.3", "Infinity", "0.001"])("rejects %s", (text) => {
    expect(parseCookedWeight(text)).toBeNull();
    expect(cookedWeightInvalid(text)).toBe(true);
  });

  it("only knows grams and ounces", () => {
    expect(parseCookedWeight("5", "lb")).toBeNull();
    expect(cookedUnitOfDraft({ servingUnitId: "lb" })).toBe("oz");
    expect(cookedUnitOfDraft({ servingUnitId: "cup" })).toBe("g");
    expect(cookedUnitOfDraft({ servingUnitId: "oz", cookedUnit: "g" })).toBe("g");
  });

  it("uses the cooked weight as the serving only when there is one", () => {
    expect(effectiveServingGrams(400, null)).toBe(400);
    expect(effectiveServingGrams(400, parseCookedWeight("300"))).toBe(300);
    expect(cookedAmountFromGrams(283.5, "oz")).toBe(10);
  });

  it("raw to cooked shrink: half the cooked weight is half the food", () => {
    const food = customFoodFromDraft(CHICKEN);
    expect(food.servingGrams).toBe(300);
    expect(kcalAt(food, 150)).toBeCloseTo(240, 6);
    expect(kcalAt(food, 300)).toBeCloseTo(480, 6);
  });

  it("rice style gain: the same nutrition spread over more weight", () => {
    const food = customFoodFromDraft({ ...RICE, cookedWeight: "300" });
    expect(food.servingGrams).toBe(300);
    expect(kcalAt(food, 100)).toBeCloseTo(120, 6);
  });

  it("an ounce cooked weight scales in ounces and opens in ounces", () => {
    const food = customFoodFromDraft({ ...CHICKEN, cookedWeight: "10,5", cookedUnit: "oz" });
    expect(food).toMatchObject({ servingGrams: 297.67, servingLabel: "10.5 oz", servingAmount: 10.5, servingUnitId: "oz" });
    expect(kcalAt(food, food.servingGrams / 2)).toBeCloseTo(240, 6);
    expect(customToFood(food)).toMatchObject({ customServingAmount: 10.5, customServingUnitId: "oz" });
  });

  it("splits a meal by servings, or by the typed portion of the cooked weight", () => {
    expect(recipeShare(4, null, null)).toEqual({ eaten: 1, whole: 4 });
    // Following the default stays exactly the servings maths.
    expect(recipeShare(3, 1000, null)).toEqual({ eaten: 1, whole: 3 });
    expect(recipeShare(4, 1000, 250)).toEqual({ eaten: 250, whole: 1000 });
    expect(recipeShare(4, null, 250)).toEqual({ eaten: 1, whole: 4 });
    expect(takeShare(400, recipeShare(4, 1000, 500))).toBe(200);
    expect(defaultPortion(1000, 3)).toBe(333.33);
  });

  it("portions that add up to the cooked weight add up to the full recipe", () => {
    const ingredient = 437;
    const total = [250, 250, 333, 167].reduce((sum, p) => sum + takeShare(ingredient, recipeShare(1, 1000, p)), 0);
    expect(total).toBeCloseTo(ingredient, 9);
    expect([1, 2, 3].reduce((sum) => sum + takeShare(ingredient, recipeShare(3, 900, null)), 0)).toBeCloseTo(ingredient, 9);
  });

  it("accepts portions above the cooked weight only within the servings range", () => {
    expect(parsePortion("450", 300)).toBe(450);
    expect(parsePortion("150,5", 300)).toBe(150.5);
    expect(parsePortion("30000", 300)).toBe(30000);
    expect(parsePortion("30001", 300)).toBeNull();
    for (const bad of ["", "0", "-1", "x"]) expect(parsePortion(bad, 300)).toBeNull();
  });
});

describe("saved record", () => {
  it("a blank cooked weight stores byte for byte what it did before", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    // The record the previous build wrote for the same draft.
    const before = JSON.stringify({
      id: `custom-${(1000).toString(36)}-${(0.5).toString(36).slice(2, 7)}`,
      name: "Rice",
      servingGrams: 100,
      servingLabel: "100 g",
      servingAmount: 100,
      servingUnitId: "g",
      perServing: { energy: 360, protein: 7, carbohydrates: 80, netCarbs: 80, totalFat: 1 },
      createdAt: 1000,
    });
    const now = JSON.parse(before);
    for (const draft of [RICE, { ...RICE, cookedWeight: "", cookedUnit: "oz" as const }, { ...RICE, cookedWeight: "  " }]) {
      const saved = customFoodFromDraft(draft, 1000);
      expect(saved).toEqual(now);
      expect(Object.keys(saved)).toEqual(["id", "name", "servingGrams", "servingLabel", "servingAmount", "servingUnitId", "perServing", "createdAt"]);
    }
  });

  it("keeps what was typed beside the cooked serving", () => {
    const food = customFoodFromDraft({ ...CHICKEN, servingGrams: "1", servingUnitId: "lb" });
    expect(food).toMatchObject({ servingGrams: 300, servingLabel: "300 g", uncookedServing: { amount: 1, unitId: "lb", grams: 453.59 } });
  });

  it("puts the plausibility error on the field that causes it", () => {
    expect(draftErrors({ ...CHICKEN, cookedWeight: "0" }).cookedWeight).toBe("Enter a cooked weight greater than 0, or leave it blank.");
    const shrunk = draftErrors({ ...CHICKEN, cookedWeight: "20" });
    expect(shrunk.cookedWeight).toContain("2,400 kcal per 100 g");
    expect(shrunk.serving).toBeUndefined();
    // Impossible as typed stays a serving problem, whatever the cooked weight says.
    const typo = draftErrors({ ...CHICKEN, servingGrams: "1" });
    expect(typo.serving).toBeTruthy();
    expect(typo.cookedWeight).toBeUndefined();
    expect(draftErrors(CHICKEN)).toEqual({});
    expect(draftErrors({ ...CHICKEN, cookedWeight: "" })).toEqual({});
  });

  it("ignores a damaged uncooked record", () => {
    expect(sanitizeUncookedServing({ amount: 1, unitId: "nope", grams: 2 })).toBeUndefined();
    expect(sanitizeUncookedServing({ amount: 0, unitId: "g", grams: 2 })).toBeUndefined();
    expect(sanitizeUncookedServing("300 g")).toBeUndefined();
  });
});

describe("calorie density ceiling for typed labels", () => {
  /* Real label (Sprouts Farmers Market MCT oil): 14 ml, 130 kcal, 14 g fat. The FDA rounds 126 to 130, and ml is a
   * volume, so it reads as 929 kcal per 100 and was blocked. */
  const oil = (over: Partial<CustomFoodDraft> = {}): CustomFoodDraft => ({
    name: "MCT Oil",
    brand: "Sprouts Farmers Market",
    servingGrams: "14",
    servingUnitId: "ml",
    values: { energy: "130", totalFat: "14" },
    ...over,
  });

  it.each([
    ["ml, carbs and protein blank", oil()],
    ["ml, carbs and protein zero", oil({ values: { energy: "130", totalFat: "14", protein: "0", carbohydrates: "0" } })],
    ["g", oil({ servingUnitId: "g" })],
    ["1 tbsp", oil({ servingGrams: "1", servingUnitId: "tbsp" })],
    ["5 g / 50 kcal, exactly 1000", oil({ servingGrams: "5", servingUnitId: "g", values: { energy: "50" } })],
    ["with a cooked weight of the same size", oil({ cookedWeight: "14" })],
  ])("accepts %s", (_case, draft) => {
    expect(draftErrors(draft)).toEqual({});
  });

  it("saves and logs the oil as typed", () => {
    const food = customFoodFromDraft(oil());
    const scaled = scaleFood(customToFood(food), 14);
    expect(scaled.energy).toBeCloseTo(130, 6);
    expect(scaled.totalFat).toBeCloseTo(14, 6);
    expect(buildVerificationPayload(food).submitted).toMatchObject({ servingGrams: 14, servingLabel: "14 ml", perServing: { energy: 130 } });
  });

  it("still blocks a serving that cannot be right, per 100 g or per 100 ml", () => {
    const bad = (servingUnitId: string) => draftErrors(oil({ servingGrams: "1", servingUnitId, values: { energy: "165" } })).serving;
    expect(bad("g")).toContain("16,500 kcal per 100 g,");
    expect(bad("ml")).toContain("16,500 kcal per 100 ml,");
    expect(draftErrors(oil({ servingGrams: "5", servingUnitId: "g", values: { energy: "50.1" } })).serving).toContain("per 100 g");
  });

  it("states a macro mismatch on the same basis", () => {
    const values = { energy: "900", protein: "1", carbohydrates: "1", totalFat: "1" };
    expect(draftErrors(oil({ servingGrams: "100", values })).serving).toContain("(900 kcal per 100 ml)");
    expect(draftErrors(oil({ servingGrams: "100", servingUnitId: "g", values })).serving).toContain("(900 kcal per 100 g)");
  });
});

describe("public submissions stay label-true", () => {
  const food = customFoodFromDraft({ ...CHICKEN, gtinUpc: "073141002412" });

  it("sends the typed serving to the barcode queue, never the cooked weight", async () => {
    vi.spyOn(assistant, "cloudRoute").mockReturnValue({ url: "https://example.test.invalid" } as ReturnType<typeof assistant.cloudRoute>);
    const send = vi.spyOn(assistant, "fetchJson").mockResolvedValue({ ok: true });
    await submitBarcodeLabel(food);
    expect(send.mock.calls[0][1].body).toMatchObject({ servingGrams: 400, servingLabel: "400 g", perServing: { energy: 480 } });
    expect(JSON.stringify(send.mock.calls[0][1].body)).not.toContain("300");
  });

  it("sends the typed serving to verification too", () => {
    expect(labelServingOf(food)).toEqual({ servingGrams: 400, servingLabel: "400 g" });
    const payload = buildVerificationPayload(food);
    expect(payload.submitted).toMatchObject({ servingGrams: 400, servingLabel: "400 g" });
    expect(JSON.stringify(payload)).not.toContain("300");
  });

  it("is unchanged for a food without a cooked weight", () => {
    const plain = customFoodFromDraft(RICE);
    expect(buildVerificationPayload(plain).submitted).toMatchObject({ servingGrams: 100, servingLabel: "100 g" });
  });
});

describe("sync", () => {
  const base = { editVersion: 1, updatedAt: "2026-12-23T00:00:00.000Z", deletedAt: null };
  const food = customFoodFromDraft(CHICKEN);

  it("round trips the typed serving on this device", () => {
    const wire = customToSync(food, base);
    expect(wire.servingGrams).toBe(300);
    expect(wire.extra?.uncookedServing).toEqual({ amount: 400, unitId: "g", grams: 400 });
    const back = customFromSync(wire);
    expect(back.uncookedServing).toEqual(food.uncookedServing);
    expect(back.perServing).not.toHaveProperty("uncookedServing");
    // The account's row never carries it; merging that row back keeps the local detail.
    const remote = customFoodFromRow(customFoodToRow(wire, "11111111-1111-4111-8111-111111111111", base.updatedAt));
    expect(remote.extra?.uncookedServing).toBeUndefined();
    expect(customFromSync(mergeCustomFood(wire, remote).value).uncookedServing).toEqual(food.uncookedServing);
  });

  it("still scales correctly on a device without the detail", () => {
    const { extra: _lost, ...wire } = customToSync(food, base);
    const other = customFromSync(wire);
    expect(other.uncookedServing).toBeUndefined();
    expect(kcalAt(other, 150)).toBeCloseTo(240, 6);
  });
});

describe("saved meals and backups", () => {
  const recipe: CustomRecipe = {
    id: "r1",
    name: "Chili",
    servings: 4,
    cookedGrams: 1200,
    cookedUnit: "g",
    createdAt: 1,
    ingredients: [{ foodId: "usda-173905", name: "Oats", grams: 100 }],
  };

  it("keeps a valid cooked weight, drops a broken one and leaves old meals alone", () => {
    expect(sanitizeCustomRecipes([recipe])[0]).toMatchObject({ cookedGrams: 1200, cookedUnit: "g" });
    for (const cookedGrams of [0, -1, Number.NaN, "300"]) {
      const [kept] = sanitizeCustomRecipes([{ ...recipe, cookedGrams }]);
      expect(kept.name).toBe("Chili");
      expect(kept).not.toHaveProperty("cookedGrams");
      expect(kept).not.toHaveProperty("cookedUnit");
    }
    expect(sanitizeCustomRecipes([{ ...recipe, cookedUnit: "lb" }])[0].cookedUnit).toBe("g");
    const { cookedGrams: _g, cookedUnit: _u, ...old } = recipe;
    expect(Object.keys(sanitizeCustomRecipes([old])[0])).toEqual(["id", "name", "servings", "ingredients", "createdAt"]);
  });

  it("survives a backup restore", () => {
    const food = customFoodFromDraft(CHICKEN);
    const parsed = parseBackupJson(JSON.stringify({
      schemaVersion: 1,
      app: "mike",
      state: { version: 1, diary: [], customFoods: [food], customRecipes: [recipe], preferences: { diet: "none", exclusions: [] }, demo: false, savedPortions: [] },
      weightLog: [],
      dayContext: {},
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup.state.customRecipes?.[0]).toMatchObject({ cookedGrams: 1200, cookedUnit: "g" });
    expect(parsed.backup.state.customFoods[0].uncookedServing).toEqual(food.uncookedServing);
  });

  it("exports a saved meal's serving at its cooked weight", () => {
    const csv = buildDiaryCsv([], getFoodResolver([]), { include: ["meals-and-my-foods"], customRecipes: [recipe] });
    const row = csv.split(/\r?\n/).find((line) => line.startsWith("Saved meal"))!;
    expect(row.split(",")[3]).toBe("300");
  });
});
