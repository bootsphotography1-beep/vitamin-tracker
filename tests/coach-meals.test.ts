import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyCoachProteinFloorG,
  coachProteinFloorG,
  runNutritionFirstCheck,
  suggestCoachMeals,
  type CoachDayNutrition,
} from "../src/lib/coach/meals";
import { BANNED_COACH_WORDS, COACH_SUGGESTION_REASON_COPY } from "../src/lib/coach/copy";
import type { CoachMealCandidate } from "../src/lib/coach/rules";
import type { CoachMealInput } from "../src/lib/coach/types";
import { estimateNutritionTargets } from "../src/lib/nutritionTargets";
import type { NutritionProfile } from "../src/lib/nutrientReference";

/* Coach meals (SPEC §§5.5, 6.1, 6.5): pure local functions. The protein floor
 * is applied inside estimateNutritionTargets via its optional final input;
 * with no input (or Coach off) every existing caller is unchanged. */

const ROOT = join(__dirname, "..");

describe("protein floor inside estimateNutritionTargets (§6.1)", () => {
  // Sedentary 35y, 180 cm, 80 kg male: basal 1755 × 1.2 → 2100 kcal,
  // split protein 105 g, which is under the 1.6 g/kg floor (128 g).
  const profile: NutritionProfile = {
    sex: "male",
    age: 35,
    heightCm: 180,
    weightKg: 80,
    activity: "sedentary",
  };

  it("leaves targets unchanged without the Coach input", () => {
    const plain = estimateNutritionTargets(profile);
    expect(plain).not.toBeNull();
    expect(plain?.energy).toBe(2100);
    expect(plain?.protein).toBeCloseTo(105, 5);
    expect(estimateNutritionTargets(profile, { coachEnabled: false })).toEqual(plain);
    expect(estimateNutritionTargets(profile, null)).toEqual(plain);
  });

  it("raises protein to the floor and takes the same calories off the carbs, so the macros still add up", () => {
    const plain = estimateNutritionTargets(profile);
    const floored = estimateNutritionTargets(profile, { coachEnabled: true });
    expect(floored?.protein).toBeCloseTo(128, 5);
    expect(floored?.energy).toBe(plain?.energy);
    expect(floored?.totalFat).toBe(plain?.totalFat);
    expect(floored?.carbohydrates).toBe(plain!.carbohydrates - (128 - 105));
    expect(4 * floored!.protein + 4 * floored!.carbohydrates + 9 * floored!.totalFat).toBe(2100);
  });

  it("leaves a split the person set themselves alone", () => {
    const own = { ...profile, macroSplit: { protein: 0.15, carbohydrates: 0.55, totalFat: 0.3 } };
    expect(estimateNutritionTargets(own, { coachEnabled: true })).toEqual(estimateNutritionTargets(own));
  });

  it("uses the explicit weight when given, and ignores an unusable one", () => {
    expect(estimateNutritionTargets(profile, { coachEnabled: true, weightKg: 60 })?.protein)
      .toBeCloseTo(105, 5); // 96 g floor is under the split protein.
    expect(estimateNutritionTargets(profile, { coachEnabled: true, weightKg: 10 }))
      .toEqual(estimateNutritionTargets(profile));
  });

  it("applies the floor on the manual-calorie branch too, energy untouched", () => {
    const manual: NutritionProfile = {
      weightKg: 80,
      goal: "maintain",
      calorieMode: "manual",
      manualCalories: 1800,
    };
    expect(estimateNutritionTargets(manual)?.protein).toBeCloseTo(90, 5);
    const floored = estimateNutritionTargets(manual, { coachEnabled: true });
    expect(floored?.protein).toBeCloseTo(128, 5);
    expect(floored?.energy).toBe(1800);
    expect(floored?.manual).toBe(true);
  });

  it("never creates targets for track-only", () => {
    expect(estimateNutritionTargets({ ...profile, goal: "track-only" }, { coachEnabled: true })).toBeNull();
  });

  it("floor helpers agree with the target path", () => {
    expect(coachProteinFloorG(80)).toBeCloseTo(128, 5);
    expect(coachProteinFloorG(undefined)).toBeNull();
    expect(coachProteinFloorG(10)).toBeNull();
    expect(coachProteinFloorG(400)).toBeNull();
    expect(applyCoachProteinFloorG(105, 80, true)).toBeCloseTo(128, 5);
    expect(applyCoachProteinFloorG(105, 80, false)).toBe(105);
    expect(applyCoachProteinFloorG(150, 80, true)).toBe(150);
  });
});

describe("nutrition-first check (§5.5)", () => {
  const targets = { kcal: 2000, proteinG: 130 };
  const day = (index: number, kcal: number | null, proteinG: number | null, foodCount = 3): CoachDayNutrition => ({
    date: `2026-12-${String(9 + index).padStart(2, "0")}`,
    kcal,
    proteinG,
    foodCount,
  });
  const week = (pick: (index: number) => [number | null, number | null]) =>
    Array.from({ length: 7 }, (_, i) => day(i, ...pick(i)));

  it("skips silently when there is no diary data", () => {
    const result = runNutritionFirstCheck(week(() => [2000, 130]).map((d) => ({ ...d, foodCount: 0 })), targets);
    expect(result.status).toBe("no-data");
    expect(result.daysWithData).toBe(0);
    expect(result.leadWithProtein).toBe(false);
    expect(result.leadWithEnergy).toBe(false);
    expect(result.proteinNudge).toBeNull();
  });

  it("leads with protein at 4 short days, with copy-ready params", () => {
    const result = runNutritionFirstCheck(week((i) => (i < 4 ? [2000, 100] : [2000, 130])), targets);
    expect(result.status).toBe("protein-first");
    expect(result.proteinShortDays).toBe(4);
    expect(result.leadWithProtein).toBe(true);
    expect(result.leadWithEnergy).toBe(false);
    expect(result.proteinNudge).toEqual({ days: 4, grams: 130 });
  });

  it("does not lead on 3 short days", () => {
    const result = runNutritionFirstCheck(week((i) => (i < 3 ? [2000, 100] : [2000, 130])), targets);
    expect(result.status).toBe("clear");
    expect(result.proteinNudge).toBeNull();
  });

  it("leads with food first when energy ran under 70% on 4 days", () => {
    const result = runNutritionFirstCheck(week((i) => (i < 4 ? [1200, 130] : [2000, 130])), targets);
    expect(result.status).toBe("energy-first");
    expect(result.energyShortDays).toBe(4);
    expect(result.leadWithEnergy).toBe(true);
    expect(result.leadWithProtein).toBe(false);
  });

  it("lets both leads fire, protein first", () => {
    const result = runNutritionFirstCheck(week((i) => (i < 4 ? [1200, 100] : [2000, 130])), targets);
    expect(result.status).toBe("protein-first");
    expect(result.leadWithProtein).toBe(true);
    expect(result.leadWithEnergy).toBe(true);
  });

  it("treats exactly-at-target as not short", () => {
    const result = runNutritionFirstCheck(week(() => [1400, 130]), targets);
    expect(result.status).toBe("clear");
    expect(result.proteinShortDays).toBe(0);
    expect(result.energyShortDays).toBe(0);
  });

  it("ignores days with unknown totals instead of assuming they were short", () => {
    const result = runNutritionFirstCheck(week((i) => (i < 4 ? [null, null] : [2000, 130])), targets);
    expect(result.daysWithData).toBe(3);
    expect(result.status).toBe("clear");
  });

  it("reads only the last 7 days and refuses invalid targets", () => {
    const eight = [day(0, 1200, 100), ...week(() => [2000, 130])];
    expect(runNutritionFirstCheck(eight, targets).proteinShortDays).toBe(0);
    expect(runNutritionFirstCheck(week(() => [1200, 100]), { kcal: 0, proteinG: 130 }).status).toBe("no-data");
  });
});

describe("meal suggestion ranking (§6.5)", () => {
  const candidate = (over: Partial<CoachMealCandidate> & Pick<CoachMealCandidate, "foodId">): CoachMealCandidate => ({
    foodName: over.foodId,
    searchTerm: over.foodId,
    meals: ["lunch", "dinner"],
    kcal: 200,
    proteinG: 10,
    carbsG: 10,
    ...over,
  });

  // Remaining after the base input: 1000 kcal, 70 g protein, 130 g carbs.
  const baseInput = (over: Partial<CoachMealInput> = {}): CoachMealInput => ({
    forDate: "2026-12-15",
    nutrition: { coachEnabled: true, proteinPriority: false, trainingDay: true },
    targets: { kcal: 2200, proteinG: 140, carbsG: 250, fatG: 70 },
    eaten: { kcal: 1200, proteinG: 70, carbsG: 120, fatG: 35 },
    loggedMeals: ["breakfast"],
    postSessionMeal: "dinner",
    recentFoodIds: [],
    dismissed: [],
    ...over,
  });

  const catalogue: CoachMealCandidate[] = [
    candidate({ foodId: "chicken", foodName: "Chicken breast", searchTerm: "chicken breast", kcal: 250, proteinG: 45, carbsG: 0 }),
    candidate({ foodId: "rice", foodName: "Brown rice", searchTerm: "brown rice", kcal: 200, proteinG: 4, carbsG: 40 }),
    candidate({
      foodId: "yogurt", foodName: "Plain yogurt", searchTerm: "plain yogurt",
      meals: ["breakfast", "snacks"], kcal: 120, proteinG: 15, carbsG: 8,
    }),
    candidate({
      foodId: "oats", foodName: "Rolled oats", searchTerm: "rolled oats",
      meals: ["breakfast"], kcal: 150, proteinG: 5, carbsG: 27,
    }),
  ];

  it("suggests the post-session protein pick first on a training day", () => {
    const result = suggestCoachMeals(baseInput(), catalogue);
    const dinner = result.find((s) => s.meal === "dinner");
    expect(dinner).toMatchObject({
      id: "2026-12-15:dinner:chicken",
      source: "mike-coach",
      foodId: "chicken",
      reason: "training-day-protein",
    });
    expect(result.length).toBeLessThanOrEqual(3);
    expect(new Set(result.map((s) => s.meal)).size).toBe(result.length);
    expect(new Set(result.map((s) => s.foodId)).size).toBe(result.length);
  });

  it("suggests nothing while Coach is off, the diary is empty, or energy is nearly spent", () => {
    expect(suggestCoachMeals(baseInput({ nutrition: { coachEnabled: false, proteinPriority: false, trainingDay: true } }), catalogue)).toEqual([]);
    expect(suggestCoachMeals(baseInput({ loggedMeals: [] }), catalogue)).toEqual([]);
    expect(suggestCoachMeals(baseInput({
      eaten: { kcal: 2100, proteinG: 70, carbsG: 120, fatG: 35 },
    }), catalogue)).toEqual([]);
  });

  it("on a rest day, suggests only when protein is at least 20 g behind", () => {
    const rest = (proteinEaten: number) => baseInput({
      nutrition: { coachEnabled: true, proteinPriority: false, trainingDay: false },
      postSessionMeal: null,
      eaten: { kcal: 1200, proteinG: proteinEaten, carbsG: 120, fatG: 35 },
    });
    expect(suggestCoachMeals(rest(130), catalogue)).toEqual([]);
    const behind = suggestCoachMeals(rest(70), catalogue);
    expect(behind.length).toBeGreaterThan(0);
    expect(behind.every((s) => s.reason !== "training-day-protein")).toBe(true);
  });

  it("never suggests a dismissed food for 7 days, then allows it again", () => {
    const dismissedRecent = suggestCoachMeals(
      baseInput({ dismissed: [{ foodId: "chicken", date: "2026-12-14" }] }),
      catalogue,
    );
    expect(dismissedRecent.some((s) => s.foodId === "chicken")).toBe(false);
    const dismissedOld = suggestCoachMeals(
      baseInput({ dismissed: [{ foodId: "chicken", date: "2026-12-08" }] }),
      catalogue,
    );
    expect(dismissedOld.some((s) => s.foodId === "chicken")).toBe(true);
  });

  it("suppresses candidates over the remaining energy or with unknown macros", () => {
    const overEnergy = candidate({ foodId: "feast", kcal: 1200, proteinG: 80, carbsG: 0 });
    expect(suggestCoachMeals(baseInput(), [overEnergy])).toEqual([]);
    const unknown = candidate({ foodId: "mystery", kcal: 200, proteinG: Number.NaN, carbsG: 10 });
    expect(suggestCoachMeals(baseInput(), [unknown])).toEqual([]);
  });

  it("prefers a familiar recent food over a marginally larger unknown one", () => {
    const snacks = [
      candidate({ foodId: "known", meals: ["snacks"], kcal: 200, proteinG: 20, carbsG: 0 }),
      candidate({ foodId: "unknown", meals: ["snacks"], kcal: 200, proteinG: 23, carbsG: 0 }),
    ];
    const result = suggestCoachMeals(baseInput({ recentFoodIds: ["known"] }), snacks);
    expect(result).toHaveLength(1);
    expect(result[0].foodId).toBe("known");
  });

  it("prefers the protein-dense pick when protein priority is on", () => {
    const snacks = [
      candidate({ foodId: "dense", meals: ["snacks"], kcal: 120, proteinG: 20, carbsG: 0 }),
      candidate({ foodId: "bulky", meals: ["snacks"], kcal: 300, proteinG: 20, carbsG: 0 }),
    ];
    const result = suggestCoachMeals(
      baseInput({ nutrition: { coachEnabled: true, proteinPriority: true, trainingDay: true } }),
      snacks,
    );
    expect(result[0]?.foodId).toBe("dense");
  });

  it("is deterministic regardless of catalogue order", () => {
    const forward = suggestCoachMeals(baseInput(), catalogue);
    const reversed = suggestCoachMeals(baseInput(), [...catalogue].reverse());
    expect(reversed).toEqual(forward);
    expect(suggestCoachMeals(baseInput(), catalogue)).toEqual(forward);
  });

  it("keeps reasons to target-only copy within the one-line budget", () => {
    for (const line of Object.values(COACH_SUGGESTION_REASON_COPY)) {
      expect(line.length).toBeLessThanOrEqual(38);
      for (const word of BANNED_COACH_WORDS) {
        expect(new RegExp(`\\b${word}\\b`, "i").test(line), word).toBe(false);
      }
    }
  });
});

describe("local-only guardrails", () => {
  it("meals.ts imports nothing outside the coach folder and reaches no network", () => {
    const source = readFileSync(join(ROOT, "src/lib/coach/meals.ts"), "utf8");
    const specifiers = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    expect(specifiers.every((s) => s.startsWith("./"))).toBe(true);
    expect(/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(source)).toBe(false);
    expect(/glp-?1/i.test(source)).toBe(false);
  });

  it("nutritionTargets stays free of coach-folder imports", () => {
    const source = readFileSync(join(ROOT, "src/lib/nutritionTargets.ts"), "utf8");
    expect(/from\s+["'][^"']*\/coach(\/[^"']*)?["']/.test(source)).toBe(false);
  });
});
