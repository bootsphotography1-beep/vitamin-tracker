import { describe, expect, it } from "vitest";
import { FOOD_MAP } from "../src/data/foods";
import {
  ACTIVITY_MULTIPLIERS,
  ACTIVITY_OPTIONS,
  AGE_MAX,
  AGE_MIN,
  GENERAL_REFERENCE_KCAL,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  MIFFLIN_UNKNOWN_SEX_OFFSET,
  NUTRITION_ESTIMATE_NOTICE,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  ageBandForAge,
  basalEnergy,
  calorieFloorFor,
  estimateNutritionTargets,
  macroEnergyShares,
  resolveEnergyTarget,
  validateNutritionProfile,
} from "../src/lib/nutritionTargets";
import {
  PROFILE_STORAGE_KEY,
  cleanProfile,
  loadProfile,
  sanitizeProfile,
  saveProfile,
  type NutritionProfile,
} from "../src/lib/nutrientReference";
import { computeTotals, type NutrientTotal } from "../src/lib/nutrition";
import type { NutrientId } from "../src/data/nutrients";

/* The personalized-nutrition model: the maintenance estimate, the logged
 * macro share, the age band an exact age derives, and the storage rules
 * that keep an earlier profile working. */

const MALE: NutritionProfile = {
  sex: "male",
  age: 35,
  heightCm: 180,
  weightKg: 80,
  activity: "moderate",
};

const FEMALE: NutritionProfile = {
  sex: "female",
  age: 30,
  heightCm: 165,
  weightKg: 60,
  activity: "sedentary",
};

function storedPayload(): Record<string, unknown> {
  const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
  expect(raw, "the profile must be on disk").toBeTruthy();
  return JSON.parse(raw as string) as Record<string, unknown>;
}

describe("activity options and the estimate notice", () => {
  it("offers the four published activity levels in the design's order", () => {
    expect(ACTIVITY_OPTIONS.map((o) => o.id)).toEqual(["sedentary", "light", "moderate", "very-active"]);
    expect(ACTIVITY_OPTIONS.map((o) => o.label)).toEqual([
      "Mostly sitting",
      "Lightly active",
      "Moderately active",
      "Very active",
    ]);
  });

  it("uses the published activity multipliers", () => {
    expect(ACTIVITY_MULTIPLIERS.sedentary).toBe(1.2);
    expect(ACTIVITY_MULTIPLIERS.light).toBe(1.375);
    expect(ACTIVITY_MULTIPLIERS.moderate).toBe(1.55);
    expect(ACTIVITY_MULTIPLIERS["very-active"]).toBe(1.725);
  });

  it("carries the exact notice shown on setup and next to a suggestion", () => {
    expect(NUTRITION_ESTIMATE_NOTICE).toBe(
      "These estimates are general suggestions and are not intended for medical assessment.",
    );
  });
});

describe("the adult age band an exact age derives", () => {
  it("maps every supported 18+ year to its published DRI band", () => {
    expect(ageBandForAge(18)).toBe("14-18");
    expect(ageBandForAge(19)).toBe("19-30");
    expect(ageBandForAge(30)).toBe("19-30");
    expect(ageBandForAge(31)).toBe("31-50");
    expect(ageBandForAge(50)).toBe("31-50");
    expect(ageBandForAge(51)).toBe("51-70");
    expect(ageBandForAge(70)).toBe("51-70");
    expect(ageBandForAge(71)).toBe("71+");
    expect(ageBandForAge(120)).toBe("71+");
  });

  it("refuses an age outside the adult range, a fraction, or nonsense", () => {
    expect(ageBandForAge(17)).toBeNull();
    expect(ageBandForAge(121)).toBeNull();
    expect(ageBandForAge(35.5)).toBeNull();
    expect(ageBandForAge(Number.NaN)).toBeNull();
  });
});

describe("the maintenance estimate", () => {
  it("uses Mifflin–St Jeor with the male constant and the activity multiplier", () => {
    // 10×80 + 6.25×180 − 5×35 + 5 = 1755 kcal; ×1.55 = 2720.25 → 2700.
    const targets = estimateNutritionTargets(MALE);
    expect(targets).not.toBeNull();
    expect(targets!.energy).toBe(2700);
  });

  it("uses the female constant and rounds up to the nearest 50", () => {
    // 10×60 + 6.25×165 − 5×30 − 161 = 1320.25; ×1.2 = 1584.3 → 1600.
    const targets = estimateNutritionTargets(FEMALE);
    expect(targets).not.toBeNull();
    expect(targets!.energy).toBe(1600);
  });

  it("splits the energy 20/50/30 with 4/4/9 kcal per gram", () => {
    const targets = estimateNutritionTargets(MALE)!;
    expect(targets.protein).toBeCloseTo((2700 * 0.2) / 4, 6);
    expect(targets.carbohydrates).toBeCloseTo((2700 * 0.5) / 4, 6);
    expect(targets.totalFat).toBeCloseTo((2700 * 0.3) / 9, 6);
    // The split adds up to the suggested energy.
    expect(targets.protein * 4 + targets.carbohydrates * 4 + targets.totalFat * 9).toBeCloseTo(targets.energy, 6);
  });

  it("needs age, height, weight and activity", () => {
    const complete = estimateNutritionTargets(MALE);
    expect(complete).not.toBeNull();
    for (const key of ["age", "heightCm", "weightKg", "activity"] as const) {
      const partial: NutritionProfile = { ...MALE };
      delete partial[key];
      expect(estimateNutritionTargets(partial), `without ${key}`).toBeNull();
    }
  });

  it("still gives a calorie number when sex is missing or 'prefer not to say'", () => {
    // Same body as MALE and FEMALE above: the average of the two equations.
    const { sex: _ignored, ...withoutSex } = MALE;
    const unknown = estimateNutritionTargets(withoutSex);
    const blank = estimateNutritionTargets({ ...MALE, sex: "" as never });
    expect(unknown).not.toBeNull();
    expect(unknown!.energy).toBeGreaterThan(0);
    expect(blank).toEqual(unknown);
  });

  it("puts missing sex between the female and male results", () => {
    const male = estimateNutritionTargets(MALE)!.energy;
    const female = estimateNutritionTargets({ ...MALE, sex: "female" })!.energy;
    const { sex: _ignored, ...withoutSex } = MALE;
    const unknown = estimateNutritionTargets(withoutSex)!.energy;
    expect(unknown).toBeGreaterThan(female);
    expect(unknown).toBeLessThan(male);
    // (5 + −161) / 2 = −78: 10×80 + 6.25×180 − 5×35 − 78 = 1672, ×1.55 = 2591.6 → 2600.
    expect(unknown).toBe(2600);
  });

  it("averages the two Mifflin–St Jeor constants when sex is unknown", () => {
    const { sex: _ignored, ...withoutSex } = MALE;
    expect(basalEnergy({ age: 35, heightCm: 180, weightKg: 80 })).toBe(1672);
    expect(basalEnergy({ age: 35, heightCm: 180, weightKg: 80, sex: "male" })).toBe(1755);
    expect(basalEnergy({ age: 35, heightCm: 180, weightKg: 80, sex: "female" })).toBe(1589);
    expect(MIFFLIN_UNKNOWN_SEX_OFFSET).toBe(-78);
    expect(estimateNutritionTargets(withoutSex)!.energy).toBe(2600);
  });

  it("keeps refusing a sex value that is neither male, female nor blank", () => {
    expect(estimateNutritionTargets({ ...MALE, sex: "other" as never })).toBeNull();
  });

  it("uses the midpoint calorie floor for a cut when sex is unknown", () => {
    expect(calorieFloorFor(undefined)).toBe(1350);
    expect(calorieFloorFor("female")).toBe(1200);
    expect(calorieFloorFor("male")).toBe(1500);
    const { sex: _ignored, ...tiny } = { ...MALE, age: 30, heightCm: 80, weightKg: 25, activity: "sedentary" as const };
    const floored = estimateNutritionTargets({ ...tiny, goal: "cut", goalDeltaKg: 90 });
    expect(floored!.energy).toBe(1350);
  });

  it("refuses an input outside its published bounds", () => {
    expect(estimateNutritionTargets({ ...MALE, age: 17 })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, age: 121 })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, age: 35.5 })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, heightCm: 79 })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, heightCm: 251 })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, weightKg: 24 })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, weightKg: 351 })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, activity: "extreme" as never })).toBeNull();
    expect(estimateNutritionTargets({ ...MALE, sex: "other" as never })).toBeNull();
  });

  it("accepts the exact bounds", () => {
    expect(estimateNutritionTargets({ ...MALE, age: AGE_MIN })).not.toBeNull();
    expect(estimateNutritionTargets({ ...MALE, age: AGE_MAX })).not.toBeNull();
    expect(estimateNutritionTargets({ ...MALE, heightCm: HEIGHT_MIN_CM })).not.toBeNull();
    expect(estimateNutritionTargets({ ...MALE, heightCm: HEIGHT_MAX_CM })).not.toBeNull();
    expect(estimateNutritionTargets({ ...MALE, weightKg: WEIGHT_MIN_KG })).not.toBeNull();
    expect(estimateNutritionTargets({ ...MALE, weightKg: WEIGHT_MAX_KG })).not.toBeNull();
  });
});

describe("the logged macro share", () => {
  const getFood = (id: string) => FOOD_MAP[id];

  function totalsWith(
    macros: Partial<Record<"protein" | "carbohydrates" | "totalFat", Partial<NutrientTotal>>>,
    energy: number | null = 500,
  ): Record<NutrientId, NutrientTotal> {
    const base = computeTotals([], getFood).totals;
    const override = (id: "protein" | "carbohydrates" | "totalFat", sum: number | null, complete = true) => {
      base[id] = { ...base[id], sum, complete };
    };
    if (macros.protein) override("protein", macros.protein.sum ?? null, macros.protein.complete ?? true);
    if (macros.carbohydrates) override("carbohydrates", macros.carbohydrates.sum ?? null, macros.carbohydrates.complete ?? true);
    if (macros.totalFat) override("totalFat", macros.totalFat.sum ?? null, macros.totalFat.complete ?? true);
    base.energy = { ...base.energy, sum: energy, complete: true };
    return base;
  }

  it("splits the reported grams at 4/4/9 kcal per gram", () => {
    // 100 g protein = 400 kcal, 200 g carbs = 800 kcal, 50 g fat = 450 kcal.
    const shares = macroEnergyShares(totalsWith({ protein: { sum: 100 }, carbohydrates: { sum: 200 }, totalFat: { sum: 50 } }));
    expect(shares).not.toBeNull();
    expect(shares!.protein).toBeCloseTo((400 / 1650) * 100, 6);
    expect(shares!.carbohydrates).toBeCloseTo((800 / 1650) * 100, 6);
    expect(shares!.totalFat).toBeCloseTo((450 / 1650) * 100, 6);
    expect(shares!.protein + shares!.carbohydrates + shares!.totalFat).toBeCloseTo(100, 6);
  });

  it("is independent of the energy total the diary reports", () => {
    const shares = macroEnergyShares(
      totalsWith({ protein: { sum: 100 }, carbohydrates: { sum: 200 }, totalFat: { sum: 50 } }, 9999),
    );
    expect(shares!.protein).toBeCloseTo((400 / 1650) * 100, 6);
  });

  it("leaves the share blank when the split is not complete", () => {
    expect(
      macroEnergyShares(totalsWith({ protein: { sum: 100, complete: false }, carbohydrates: { sum: 200 }, totalFat: { sum: 50 } })),
    ).toBeNull();
    expect(macroEnergyShares(totalsWith({ protein: { sum: 100 }, carbohydrates: { sum: null as never }, totalFat: { sum: 50 } }))).toBeNull();
  });

  it("leaves the share blank when there is no energy to split", () => {
    expect(
      macroEnergyShares(totalsWith({ protein: { sum: 0 }, carbohydrates: { sum: 0 }, totalFat: { sum: 0 } })),
    ).toBeNull();
  });

  it("reads the macros of a real day of diary entries", () => {
    const totals = computeTotals(
      [{ foodId: "usda-173904", grams: 40, meal: "breakfast" }],
      getFood,
    );
    const shares = macroEnergyShares(totals);
    expect(shares).not.toBeNull();
    expect(shares!.protein + shares!.carbohydrates + shares!.totalFat).toBeCloseTo(100, 6);
  });
});

describe("profile storage backwards compatibility", () => {
  it("keeps the existing profile key", () => {
    expect(PROFILE_STORAGE_KEY).toBe("bloom:nutrition-profile:v1");
  });

  it("loads an earlier ageBand-only payload unchanged", () => {
    window.localStorage.setItem(
      PROFILE_STORAGE_KEY,
      JSON.stringify({ version: 1, ageBand: "51-70" }),
    );
    const { profile, error } = loadProfile();
    expect(error).toBeNull();
    expect(profile).toEqual({ ageBand: "51-70" });
  });

  it("loads an earlier sex and ageBand payload unchanged", () => {
    window.localStorage.setItem(
      PROFILE_STORAGE_KEY,
      JSON.stringify({ version: 1, sex: "female", ageBand: "51-70" }),
    );
    const { profile, error } = loadProfile();
    expect(error).toBeNull();
    expect(profile).toEqual({ sex: "female", ageBand: "51-70" });
  });

  it("derives the age band from an exact age at the storage boundary", () => {
    expect(saveProfile({ sex: "female", age: 35 })).toBeNull();
    expect(storedPayload()).toMatchObject({ version: 1, sex: "female", age: 35, ageBand: "31-50" });
    expect(loadProfile().profile).toEqual({ sex: "female", age: 35, ageBand: "31-50" });
  });

  it("lets an exact age win over a stale band", () => {
    expect(saveProfile({ sex: "male", age: 35, ageBand: "71+" })).toBeNull();
    expect(storedPayload().ageBand).toBe("31-50");
  });

  it("keeps the band in the profile in the general reference mode, with the energy fields", () => {
    expect(
      saveProfile({
        sex: "female",
        age: 35,
        heightCm: 165,
        weightKg: 60,
        activity: "light",
        referenceMode: "general",
      }),
    ).toBeNull();
    expect(loadProfile().profile).toEqual({
      sex: "female",
      age: 35,
      heightCm: 165,
      weightKg: 60,
      activity: "light",
      referenceMode: "general",
      ageBand: "31-50",
    });
  });

  it("persists only cleaned data", () => {
    expect(
      saveProfile({
        sex: "female",
        age: 35,
        heightCm: 165,
        weightKg: 60,
        activity: "moderate",
        evil: "x",
      } as unknown as NutritionProfile),
    ).toBeNull();
    expect(storedPayload()).toEqual({
      version: 1,
      sex: "female",
      age: 35,
      heightCm: 165,
      weightKg: 60,
      activity: "moderate",
      ageBand: "31-50",
    });
  });

  it("drops values outside their bounds instead of storing them", () => {
    expect(
      saveProfile({
        age: 500,
        heightCm: 10,
        weightKg: 900,
        activity: "extreme" as never,
        sex: "other" as never,
      } as unknown as NutritionProfile),
    ).toBeNull();
    expect(storedPayload()).toEqual({ version: 1 });
    expect(loadProfile().profile).toEqual({});
  });

  it("still refuses a payload it does not understand", () => {
    window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ version: 99, sex: "female" }));
    const { profile, error } = loadProfile();
    expect(profile).toEqual({});
    expect(error).toBeTypeOf("string");
    expect(sanitizeProfile({ version: 2, sex: "female" })).toBeNull();
    expect(sanitizeProfile("junk")).toBeNull();
  });

  it("cleans a profile without touching the version rule", () => {
    expect(cleanProfile({ sex: "female", age: 35, ageBand: "31-50", extra: 1 })).toEqual({
      sex: "female",
      age: 35,
      ageBand: "31-50",
    });
    expect(cleanProfile(null)).toEqual({});
  });
});

describe("the optional profile fields are validated against their bounds", () => {
  it("accepts blank fields", () => {
    expect(validateNutritionProfile({}).valid).toBe(true);
    expect(validateNutritionProfile({ age: null, heightCm: undefined, weightKg: "" }).valid).toBe(true);
    expect(validateNutritionProfile({}).errors).toEqual([]);
  });

  it("accepts the exact bounds", () => {
    expect(validateNutritionProfile({ age: AGE_MIN, heightCm: HEIGHT_MIN_CM, weightKg: WEIGHT_MIN_KG }).valid).toBe(true);
    expect(validateNutritionProfile({ age: AGE_MAX, heightCm: HEIGHT_MAX_CM, weightKg: WEIGHT_MAX_KG }).valid).toBe(true);
  });

  it("explains the age bounds", () => {
    const result = validateNutritionProfile({ age: 17 });
    expect(result.valid).toBe(false);
    expect(result.errors[0].field).toBe("age");
    expect(result.errors[0].message).toContain("18");
    expect(result.errors[0].message).toContain("120");
    expect(validateNutritionProfile({ age: 18 }).valid).toBe(true);
    expect(validateNutritionProfile({ age: 121 }).valid).toBe(false);
    expect(validateNutritionProfile({ age: 35.5 }).valid).toBe(false);
  });

  it("explains the height bounds", () => {
    const result = validateNutritionProfile({ heightCm: 79 });
    expect(result.valid).toBe(false);
    expect(result.errors[0].field).toBe("heightCm");
    expect(result.errors[0].message).toContain("80");
    expect(result.errors[0].message).toContain("250");
    expect(validateNutritionProfile({ heightCm: 251 }).valid).toBe(false);
  });

  it("explains the weight bounds", () => {
    const result = validateNutritionProfile({ weightKg: 24 });
    expect(result.valid).toBe(false);
    expect(result.errors[0].field).toBe("weightKg");
    expect(result.errors[0].message).toContain("25");
    expect(result.errors[0].message).toContain("350");
    expect(validateNutritionProfile({ weightKg: 351 }).valid).toBe(false);
  });

  it("rejects a value that is not a number at all", () => {
    const result = validateNutritionProfile({ age: "abc", heightCm: "tall", weightKg: "heavy" });
    expect(result.valid).toBe(false);
    expect(result.errors.map((e) => e.field)).toEqual(["age", "heightCm", "weightKg"]);
  });
});

describe("the authoritative energy-target resolver", () => {
  const COMPLETE: NutritionProfile = {
    sex: "male",
    age: 30,
    heightCm: 175,
    weightKg: 70,
    activity: "sedentary",
  };

  it("uses the effective activity and agrees with the estimate", () => {
    const active = resolveEnergyTarget(COMPLETE, "very-active");
    const sedentary = resolveEnergyTarget(COMPLETE, "sedentary");
    expect(active.basis).toBe("personalized");
    expect(active.targets).not.toBeNull();
    expect(active.energy!).toBeGreaterThan(sedentary.energy!);
    const expected = estimateNutritionTargets({ ...COMPLETE, activity: "very-active" });
    expect(active.energy).toBe(expected!.energy);
    expect(active.targets).toEqual(expected);
  });

  it("lets an effective activity override the stored one", () => {
    const stored = resolveEnergyTarget(COMPLETE);
    const overridden = resolveEnergyTarget(COMPLETE, "very-active");
    expect(stored.energy).toBe(estimateNutritionTargets(COMPLETE)!.energy);
    expect(overridden.energy).toBe(estimateNutritionTargets({ ...COMPLETE, activity: "very-active" })!.energy);
    expect(overridden.energy!).toBeGreaterThan(stored.energy!);
  });

  it("reports the population reference when a required input is missing", () => {
    const withoutAge: NutritionProfile = { ...COMPLETE, age: undefined };
    expect(estimateNutritionTargets(withoutAge)).toBeNull();
    expect(resolveEnergyTarget(withoutAge)).toEqual({
      basis: "reference",
      energy: GENERAL_REFERENCE_KCAL,
      targets: null,
    });
    expect(GENERAL_REFERENCE_KCAL).toBe(2000);
  });

  it("has no target at all in track-only mode", () => {
    expect(resolveEnergyTarget({ ...COMPLETE, goal: "track-only" }, "very-active")).toEqual({
      basis: "none",
      energy: null,
      targets: null,
    });
  });

  it("falls back to the reference for an empty profile", () => {
    expect(resolveEnergyTarget({})).toEqual({ basis: "reference", energy: 2000, targets: null });
  });

  it("preserves a manual cut goal and its calorie floor", () => {
    const maintain = resolveEnergyTarget(COMPLETE);
    const cut = resolveEnergyTarget({ ...COMPLETE, goal: "cut", goalDeltaKg: 4.5 });
    expect(cut.basis).toBe("personalized");
    expect(cut.energy!).toBeLessThan(maintain.energy!);
    expect(cut.energy).toBe(estimateNutritionTargets({ ...COMPLETE, goal: "cut", goalDeltaKg: 4.5 })!.energy);

    const tiny: NutritionProfile = { sex: "male", age: 30, heightCm: 80, weightKg: 25, activity: "sedentary" };
    const floored = resolveEnergyTarget({ ...tiny, goal: "cut", goalDeltaKg: 90 });
    expect(floored.energy).toBe(calorieFloorFor("male"));
  });
});
