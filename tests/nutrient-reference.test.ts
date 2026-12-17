import { describe, expect, it } from "vitest";
import { FOODS, FOOD_MAP } from "../src/data/foods";
import { FOUNDATION_FOODS } from "../src/data/foundationFoods";
import {
  NUTRIENTS,
  NUTRIENT_COLOR,
  NUTRIENT_MAP,
  REFERENCE_NUTRIENTS,
  type NutrientId,
} from "../src/data/nutrients";
import { AGE_BANDS, DRI_TABLE } from "../src/data/driTables";
import {
  clearProfile,
  getAllNutrientReferences,
  getNutrientReference,
  loadProfile,
  percentOfDri,
  percentOfFdaDv,
  PROFILE_STORAGE_KEY,
  saveProfile,
  sanitizeProfile,
  type NutritionProfile,
} from "../src/lib/nutrientReference";
import { STORAGE_KEY, defaultState, loadState, saveState } from "../src/lib/storage";
import { getFoodResolver } from "../src/lib/foods";
import { computeTotals, percentOfDailyValue } from "../src/lib/nutrition";

const P = (sex: "female" | "male", ageBand: string): NutritionProfile =>
  ({ sex, ageBand } as unknown as NutritionProfile);

// ── 1. Preservation: the ten original entries are byte-for-byte unchanged ──
describe("registry preservation", () => {
  const original: Record<string, [string, number | null, string]> = {
    energy: ["kcal", null, "Energy"],
    protein: ["g", 50, "Protein"],
    fiber: ["g", 28, "Fiber"],
    calcium: ["mg", 1300, "Calcium"],
    iron: ["mg", 18, "Iron"],
    magnesium: ["mg", 420, "Magnesium"],
    vitaminC: ["mg", 90, "Vitamin C"],
    vitaminD: ["mcg", 20, "Vitamin D"],
    vitaminB12: ["mcg", 2.4, "Vitamin B12"],
    folateDfe: ["mcg DFE", 400, "Folate"],
  };

  it("keeps every original id, unit, daily value and label", () => {
    for (const [id, [unit, dv, label]] of Object.entries(original)) {
      const def = NUTRIENT_MAP[id as NutrientId];
      expect(def.unit, id).toBe(unit);
      expect(def.dailyValue, id).toBe(dv);
      expect(def.label, id).toBe(label);
    }
  });

  it("keeps the reference progress rows the design uses", () => {
    expect(REFERENCE_NUTRIENTS).toEqual([
      "calcium", "iron", "vitaminC", "magnesium", "vitaminB12", "vitaminD", "folateDfe",
    ]);
  });
});

// ── 2. Registry extension: complete, typed, defined, colored ───────────────
describe("registry extension", () => {
  it("has 41 unique nutrients with definitions; 40 have SR Legacy provenance and netCarbs is derived", () => {
    expect(NUTRIENTS).toHaveLength(41);
    const ids = new Set(NUTRIENTS.map((n) => n.id));
    expect(ids.size).toBe(41);
    for (const n of NUTRIENTS) {
      expect(n.definition.length, n.id).toBeGreaterThan(0);
      if (n.id === "netCarbs") continue;
      expect(n.srLegacy?.nbr, n.id).toBeGreaterThan(0);
      expect(n.srLegacy?.name.length, n.id).toBeGreaterThan(0);
    }
    expect(NUTRIENTS.filter((n) => n.srLegacy)).toHaveLength(40);
    const net = NUTRIENTS.find((n) => n.id === "netCarbs");
    expect(net?.derived).toBeTruthy();
    expect(net?.srLegacy).toBeUndefined();
  });

  it("carries all 13 essential vitamins", () => {
    const vitamins: NutrientId[] = [
      "vitaminA", "vitaminC", "vitaminD", "vitaminE", "vitaminK", "thiamin",
      "riboflavin", "niacin", "vitaminB6", "folateDfe", "vitaminB12",
      "pantothenicAcid", "biotin",
    ];
    for (const id of vitamins) expect(NUTRIENT_MAP[id].category, id).toBe("vitamins");
    expect(NUTRIENT_MAP.vitaminA.unit).toBe("mcg RAE");
  });

  it("carries the macros and FDA macro Daily Values", () => {
    expect(NUTRIENT_MAP.totalFat.dailyValue).toBe(78);
    expect(NUTRIENT_MAP.carbohydrates.dailyValue).toBe(275);
    expect(NUTRIENT_MAP.totalFat.unit).toBe("g");
    expect(NUTRIENT_MAP.carbohydrates.unit).toBe("g");
  });

  it("carries essential minerals with established DRIs plus choline", () => {
    const minerals: NutrientId[] = [
      "calcium", "phosphorus", "magnesium", "iron", "zinc", "potassium", "sodium",
      "copper", "manganese", "selenium", "iodine", "fluoride", "chloride",
      "molybdenum", "chromium",
    ];
    for (const id of minerals) expect(NUTRIENT_MAP[id].category, id).toBe("minerals");
    expect(NUTRIENT_MAP.choline.category).toBe("other");
    // Fluoride has no Daily Value (voluntary label declaration only).
    expect(NUTRIENT_MAP.fluoride.dailyValue).toBeNull();
  });

  it("colors every nutrient from the existing palette tokens", () => {
    const allowed = ["blue", "terracotta", "amber", "teal", "plum", "gold", "olive", "primary", "accent"];
    for (const n of NUTRIENTS) {
      expect(NUTRIENT_COLOR[n.id], n.id).toBeTypeOf("string");
      expect(allowed, n.id).toContain(NUTRIENT_COLOR[n.id]);
    }
  });
});

// ── 3. Verified SR Legacy values, zero vs absent preserved ────────────────
describe("verified SR Legacy food values (2018-04 release)", () => {
  it("keeps the full original oats row and adds verified macros/minerals", () => {
    const oats = FOOD_MAP["usda-173904"].per100g;
    expect(oats).toMatchObject({
      energy: 379, protein: 13.15, fiber: 10.1, calcium: 52, iron: 4.25,
      magnesium: 138, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 32,
      totalFat: 6.52, carbohydrates: 67.7, phosphorus: 410, potassium: 362,
      zinc: 3.64, copper: 0.391, manganese: 3.63, selenium: 28.9,
      thiamin: 0.46, riboflavin: 0.155, niacin: 1.125, vitaminB6: 0.1,
      pantothenicAcid: 1.12, vitaminE: 0.42, vitaminK: 2, vitaminA: 0,
      choline: 40.4,
    });
  });

  it("keeps reported zeros as 0 and unreported nutrients absent", () => {
    const oats = FOOD_MAP["usda-173904"].per100g;
    expect(oats.vitaminD).toBe(0); // USDA-reported zero
    const tuna = FOOD_MAP["usda-171986"].per100g;
    expect(tuna.vitaminD).toBeUndefined(); // not reported → unknown
    expect(tuna.vitaminA).toBeUndefined();
    expect(tuna.vitaminE).toBeUndefined();
    expect(tuna.vitaminK).toBeUndefined();
    expect(tuna.choline).toBeUndefined();
    expect(tuna.selenium).toBe(80.4);
    expect(tuna.vitaminB12).toBe(2.99);
    const tofu = FOOD_MAP["usda-172475"].per100g;
    expect(tofu.vitaminA).toBeUndefined();
    expect(tofu.calcium).toBe(683);
  });

  it("holds verified values for the extended nutrients", () => {
    expect(FOOD_MAP["usda-170393"].per100g.vitaminA).toBe(835); // carrots
    expect(FOOD_MAP["usda-173424"].per100g.choline).toBe(293.8); // egg
    expect(FOOD_MAP["usda-170567"].per100g.vitaminE).toBe(25.63); // almonds
    expect(FOOD_MAP["usda-169967"].per100g.vitaminK).toBe(141.1); // broccoli
    expect(FOOD_MAP["usda-172688"].per100g.sodium).toBe(455); // whole-wheat bread
    expect(FOOD_MAP["usda-171477"].per100g.niacin).toBe(13.712); // chicken
  });

  it("never invents keys for nutrients SR Legacy does not report", () => {
    const unreported: NutrientId[] = ["biotin", "iodine", "chloride", "molybdenum", "chromium"];
    for (const f of FOODS.filter((food) => !FOUNDATION_FOODS.includes(food))) {
      for (const id of unreported) expect(f.per100g[id], `${f.id}:${id}`).toBeUndefined();
    }
  });

  it("uses the measured values only for the corresponding Foundation foods", () => {
    expect(FOOD_MAP["usda-2346384"].per100g).toMatchObject({ iodine: 45.7, biotin: 2.28 });
    expect(FOOD_MAP["usda-1999630"].per100g).toMatchObject({ iodine: 0, molybdenum: 58.4, biotin: 3.34 });
    const sum = computeTotals([
      { foodId: "usda-2346384", grams: 100, meal: "lunch" },
      { foodId: "usda-173904", grams: 40, meal: "lunch" },
    ], (id) => FOOD_MAP[id]);
    expect(sum.totals.iodine).toMatchObject({ sum: 45.7, complete: false });
    expect(sum.totals.chromium.sum).toBeNull();
    expect(sum.totals.chloride.sum).toBeNull();
  });
});

// ── 4. Totals pick up the new nutrients through the existing pipeline ─────
describe("totals pipeline includes the new nutrients", () => {
  const getFood = (id: string) => FOOD_MAP[id];

  it("scales and totals total fat and vitamin A like any other nutrient", () => {
    const totals = computeTotals(
      [{ foodId: "usda-173904", grams: 40, meal: "breakfast" }],
      getFood,
    );
    expect(totals.totals.totalFat.sum).toBeCloseTo(2.61, 1);
    expect(totals.totals.carbohydrates.sum).toBeCloseTo(27.08, 1);
    expect(totals.totals.vitaminA.sum).toBe(0);
    expect(totals.totals.vitaminA.complete).toBe(true);
  });

  it("marks mixed unknown/known vitamin A as a partial total", () => {
    const totals = computeTotals(
      [
        { foodId: "usda-171986", grams: 100, meal: "lunch" }, // vitamin A unknown
        { foodId: "usda-173904", grams: 100, meal: "breakfast" }, // vitamin A 0
      ],
      getFood,
    );
    expect(totals.totals.vitaminA.sum).toBe(0);
    expect(totals.totals.vitaminA.complete).toBe(false);
  });

  it("keeps labeled private food carbs and fat after reload", () => {
    expect(saveState({ ...defaultState(), customFoods: [{
      id: "custom-test",
      name: "Label test",
      servingGrams: 40,
      servingLabel: "1 serving",
      perServing: { carbohydrates: 12, totalFat: 0 },
      createdAt: 1,
    }] })).toBeNull();
    const getCustom = getFoodResolver(loadState().state.customFoods);
    const totals = computeTotals([{ foodId: "custom-test", grams: 20, meal: "lunch" }], getCustom);
    expect(totals.totals.carbohydrates.sum).toBe(6);
    expect(totals.totals.totalFat.sum).toBe(0);
    expect(totals.totals.protein.sum).toBeNull();
  });

  it("legacy percentOfDailyValue still works for an original nutrient", () => {
    const totals = computeTotals([{ foodId: "usda-173904", grams: 40, meal: "breakfast" }], getFood);
    expect(percentOfDailyValue(totals.totals.fiber)).toBeCloseTo(14.4, 0);
  });
});

// ── 5. Reference API: FDA DV by default, DRI by adult band/sex ─────────────
describe("reference API — FDA DV by default", () => {
  it("shows the FDA DV without a profile and reports the DRI as unknown", () => {
    const info = getNutrientReference("vitaminC");
    expect(info.fdaDailyValue).toBe(90);
    expect(info.dvComparable).toBe(true);
    expect(info.dri).toBeNull();
    expect(info.note).toBeTypeOf("string");
  });

  it("energy, protein and total fat have no reference gram target, honestly", () => {
    const energy = getNutrientReference("energy", P("female", "31-50"));
    expect(energy.fdaDailyValue).toBeNull();
    expect(energy.dri).toBeNull();
    expect(energy.note).toMatch(/individualized/i);

    const protein = getNutrientReference("protein", P("male", "19-30"));
    expect(protein.fdaDailyValue).toBe(50);
    expect(protein.dri).toBeNull();
    expect(protein.note).toMatch(/body weight/i);

    const fat = getNutrientReference("totalFat", P("female", "51-70"));
    expect(fat.fdaDailyValue).toBe(78);
    expect(fat.dri).toBeNull();
    expect(fat.note).toMatch(/20–35%/);
  });

  it("covers the whole registry", () => {
    expect(getAllNutrientReferences()).toHaveLength(NUTRIENTS.length);
  });
});

describe("reference API — adult DRI by band and sex", () => {
  it("selects female/male RDAs", () => {
    expect(getNutrientReference("vitaminC", P("female", "19-30")).dri).toMatchObject({ kind: "RDA", value: 75 });
    expect(getNutrientReference("vitaminC", P("male", "31-50")).dri).toMatchObject({ kind: "RDA", value: 90 });
    expect(getNutrientReference("vitaminA", P("female", "71+")).dri).toMatchObject({ kind: "RDA", value: 700 });
    expect(getNutrientReference("vitaminA", P("male", "51-70")).dri).toMatchObject({ kind: "RDA", value: 900 });
  });

  it("applies age-band changes", () => {
    expect(getNutrientReference("vitaminD", P("male", "31-50")).dri).toMatchObject({ value: 15 });
    expect(getNutrientReference("vitaminD", P("male", "71+")).dri).toMatchObject({ value: 20 });
    expect(getNutrientReference("vitaminB6", P("male", "31-50")).dri).toMatchObject({ value: 1.3 });
    expect(getNutrientReference("vitaminB6", P("male", "51-70")).dri).toMatchObject({ value: 1.7 });
    expect(getNutrientReference("vitaminB6", P("female", "51-70")).dri).toMatchObject({ value: 1.5 });
    expect(getNutrientReference("calcium", P("female", "31-50")).dri).toMatchObject({ value: 1000 });
    expect(getNutrientReference("calcium", P("female", "51-70")).dri).toMatchObject({ value: 1200 });
    expect(getNutrientReference("calcium", P("male", "51-70")).dri).toMatchObject({ value: 1000 });
    expect(getNutrientReference("calcium", P("male", "71+")).dri).toMatchObject({ value: 1200 });
    expect(getNutrientReference("magnesium", P("female", "19-30")).dri).toMatchObject({ value: 310 });
    expect(getNutrientReference("magnesium", P("female", "31-50")).dri).toMatchObject({ value: 320 });
    expect(getNutrientReference("magnesium", P("male", "19-30")).dri).toMatchObject({ value: 400 });
    expect(getNutrientReference("magnesium", P("male", "31-50")).dri).toMatchObject({ value: 420 });
    expect(getNutrientReference("iron", P("female", "19-30")).dri).toMatchObject({ value: 18 });
    expect(getNutrientReference("iron", P("female", "51-70")).dri).toMatchObject({ value: 8 });
    expect(getNutrientReference("fiber", P("male", "19-30")).dri).toMatchObject({ value: 38 });
    expect(getNutrientReference("fiber", P("female", "71+")).dri).toMatchObject({ value: 21 });
    expect(getNutrientReference("fiber", P("male", "71+")).dri).toMatchObject({ value: 30 });
    expect(getNutrientReference("chromium", P("male", "19-30")).dri).toMatchObject({ kind: "AI", value: 35 });
    expect(getNutrientReference("chromium", P("male", "71+")).dri).toMatchObject({ value: 30 });
    expect(getNutrientReference("chromium", P("female", "19-30")).dri).toMatchObject({ value: 25 });
  });

  it("uses the sodium AI and keeps the risk reduction level separate", () => {
    expect(getNutrientReference("vitaminK", P("female", "19-30")).dri).toMatchObject({ kind: "AI", value: 90 });
    expect(getNutrientReference("biotin", P("male", "71+")).dri).toMatchObject({ kind: "AI", value: 30 });
    expect(getNutrientReference("choline", P("female", "31-50")).dri).toMatchObject({ kind: "AI", value: 425 });
    expect(getNutrientReference("choline", P("male", "31-50")).dri).toMatchObject({ kind: "AI", value: 550 });
    const sodium = getNutrientReference("sodium", P("female", "51-70"));
    expect(sodium.dri).toMatchObject({ kind: "AI", value: 1500 });
    expect(sodium.driCaveat).toContain("2,300 mg");
  });

  it("expresses unit-converted DRIs in registry units", () => {
    expect(getNutrientReference("fluoride", P("female", "31-50")).dri).toMatchObject({ kind: "AI", value: 3000 });
    expect(getNutrientReference("fluoride", P("male", "31-50")).dri).toMatchObject({ value: 4000 });
    expect(getNutrientReference("copper", P("female", "51-70")).dri).toMatchObject({ kind: "RDA", value: 0.9 });
    expect(getNutrientReference("potassium", P("female", "19-30")).dri).toMatchObject({ kind: "AI", value: 2600 });
    expect(getNutrientReference("potassium", P("male", "19-30")).dri).toMatchObject({ value: 3400 });
  });

  it("uses the older adult chloride bands and separates total from digestible carbohydrate", () => {
    expect(getNutrientReference("chloride", P("female", "51-70")).dri).toMatchObject({ kind: "AI", value: 2000 });
    expect(getNutrientReference("chloride", P("male", "71+")).dri).toMatchObject({ kind: "AI", value: 1800 });
    const profile = P("female", "19-30");
    const carbs = getNutrientReference("carbohydrates", profile);
    expect(carbs.dri).toMatchObject({ kind: "RDA", value: 130, unit: "g digestible" });
    expect(carbs.driComparable).toBe(false);
    expect(carbs.dvComparable).toBe(true);
    expect(percentOfDri("carbohydrates", 130, profile)).toBeNull();
  });

  it("carries the chromium vintage caveat", () => {
    const info = getNutrientReference("chromium", P("male", "31-50"));
    expect(info.driCaveat).toMatch(/2001/);
  });

  it("resolves sex-independent values without a sex, and asks when it matters", () => {
    // Phosphorus is 700 for every band and sex: unambiguous without a sex.
    expect(getNutrientReference("phosphorus", { ageBand: "31-50" }).dri).toMatchObject({ kind: "RDA", value: 700 });
    // Vitamin C differs by sex: refusing to guess is the honest answer.
    const vc = getNutrientReference("vitaminC", { ageBand: "31-50" });
    expect(vc.dri).toBeNull();
    expect(vc.note).toBeTypeOf("string");
  });

  it("treats a missing age band as unknown, never as a default band", () => {
    for (const id of Object.keys(DRI_TABLE) as NutrientId[]) {
      const info = getNutrientReference(id, { sex: "female" });
      expect(info.dri, id).toBeNull();
    }
  });

  it("documents the supported 18+ DRI bands including 14–18 for age 18", () => {
    expect(AGE_BANDS).toEqual(["14-18", "19-30", "31-50", "51-70", "71+"]);
    // Published NIH/NASEM 14–18 DRI values applied for 18-year-olds:
    expect(getNutrientReference("calcium", P("female", "14-18")).dri).toMatchObject({ kind: "RDA", value: 1300 });
    expect(getNutrientReference("calcium", P("male", "14-18")).dri).toMatchObject({ kind: "RDA", value: 1300 });
    expect(getNutrientReference("phosphorus", P("female", "14-18")).dri).toMatchObject({ kind: "RDA", value: 1250 });
    expect(getNutrientReference("iron", P("female", "14-18")).dri).toMatchObject({ kind: "RDA", value: 15 });
    expect(getNutrientReference("iron", P("male", "14-18")).dri).toMatchObject({ kind: "RDA", value: 11 });
    expect(getNutrientReference("vitaminC", P("female", "14-18")).dri).toMatchObject({ kind: "RDA", value: 65 });
    expect(getNutrientReference("vitaminC", P("male", "14-18")).dri).toMatchObject({ kind: "RDA", value: 75 });
  });
});

// ── 6. Form comparability: never IU for RAE, never unconverted niacin ─────
describe("reference API — form comparability", () => {
  it("refuses percent-of-reference for niacin (food mg vs NE references)", () => {
    const info = getNutrientReference("niacin", P("male", "31-50"));
    expect(info.fdaDailyValue).toBe(16); // the label reference exists…
    expect(info.dvComparable).toBe(false); // …but food values are preformed mg, not NE
    expect(info.dri).toMatchObject({ kind: "RDA", value: 16 });
    expect(info.driComparable).toBe(false);
    expect(info.note).toMatch(/NE/);
    expect(percentOfFdaDv("niacin", 20)).toBeNull();
    expect(percentOfDri("niacin", 20, P("male", "31-50"))).toBeNull();
  });

  it("vitamin A is RAE end to end, never IU", () => {
    const info = getNutrientReference("vitaminA", P("female", "19-30"));
    expect(info.unit).toBe("mcg RAE");
    expect(info.dri).toMatchObject({ value: 700 });
    // 835 mcg RAE (carrots/100g) vs male 900 RDA → 92.8%.
    expect(percentOfDri("vitaminA", 835, P("male", "31-50"))).toBeCloseTo(92.8, 1);
    expect(percentOfFdaDv("vitaminA", 835)).toBeCloseTo(92.8, 1);
  });
});

// ── 7. Unknown is null, never zero ─────────────────────────────────────────
describe("percent functions treat unknown as null", () => {
  it("returns null for unknown amounts and missing references", () => {
    expect(percentOfFdaDv("vitaminC", null)).toBeNull();
    expect(percentOfFdaDv("energy", 2000)).toBeNull(); // no DV exists
    expect(percentOfFdaDv("fluoride", 50)).toBeNull(); // no DV exists
    expect(percentOfDri("vitaminA", 835)).toBeNull(); // no profile → unknown reference
    expect(percentOfDri("totalFat", 50, P("female", "19-30"))).toBeNull(); // AMDR only
  });

  it("computes plain percentages otherwise", () => {
    expect(percentOfFdaDv("vitaminC", 45)).toBeCloseTo(50, 1);
    expect(percentOfDri("folateDfe", 200, P("female", "51-70"))).toBeCloseTo(50, 1);
  });
});

// ── 8. Local opt-in profile persistence ────────────────────────────────────
describe("local profile persistence", () => {
  it("uses its own versioned key, independent of the onboarding storage", () => {
    expect(PROFILE_STORAGE_KEY).toBe("bloom:nutrition-profile:v1");
    expect(PROFILE_STORAGE_KEY).not.toBe(STORAGE_KEY);
  });

  it("round-trips a profile without touching the diary storage key", () => {
    expect(saveProfile({ sex: "female", ageBand: "51-70" })).toBeNull();
    const { profile, error } = loadProfile();
    expect(error).toBeNull();
    expect(profile).toEqual({ sex: "female", ageBand: "51-70" });
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it("sanitizes: drops junk fields, wrong versions, unknown keys", () => {
    expect(sanitizeProfile({ version: 1, sex: "other", ageBand: "9-12", evil: "x" })).toEqual({});
    expect(sanitizeProfile({ version: 2, sex: "female" })).toBeNull();
    expect(sanitizeProfile({ sex: "female" })).toBeNull(); // no version → unusable
    expect(sanitizeProfile("junk")).toBeNull();
    expect(sanitizeProfile(null)).toBeNull();
    expect(sanitizeProfile({ version: 1, sex: "male", ageBand: "31-50", extra: 1 })).toEqual({ sex: "male", ageBand: "31-50" });
    // Saving junk fields persists only the safe subset.
    expect(saveProfile({ sex: "female", ageBand: "31-50", extra: "x" } as unknown as NutritionProfile)).toBeNull();
    expect(loadProfile().profile).toEqual({ sex: "female", ageBand: "31-50" });
  });

  it("degrades a corrupt payload to unset with a readable error", () => {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, "{not json");
    const { profile, error } = loadProfile();
    expect(profile).toEqual({});
    expect(error).toBeTypeOf("string");
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ version: 99 }));
    expect(loadProfile().error).toBeTypeOf("string");
  });

  it("reports write failures as UI-readable strings", () => {
    const w = window as unknown as { localStorage: Storage };
    const orig = w.localStorage.setItem.bind(w.localStorage);
    w.localStorage.setItem = () => { throw new Error("quota exceeded"); };
    expect(saveProfile({ sex: "female" })).toBeTypeOf("string");
    w.localStorage.setItem = orig;
  });

  it("clears cleanly", () => {
    saveProfile({ sex: "male", ageBand: "71+" });
    expect(clearProfile()).toBeNull();
    expect(loadProfile().profile).toEqual({});
    expect(window.localStorage.getItem(PROFILE_STORAGE_KEY)).toBeNull();
  });
});
