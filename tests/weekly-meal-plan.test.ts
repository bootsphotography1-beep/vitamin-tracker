import { describe, expect, it } from "vitest";
import { MEAL_RECIPES } from "../src/data/mealRecipes";
import { evaluateMealRecipe, matchesRecipePreferences } from "../src/lib/mealRecipes";
import {
  applyRecipeToDay,
  buildEmptyWeek,
  computeWeeklyGroceryList,
  createEmptyWeeklyMealPlanState,
  dayCalorieFit,
  generateWeeklyMealPlan,
  getWeekStartKey,
  sanitizeWeeklyMealPlanState,
  shouldAutoGenerateWeek,
} from "../src/lib/weeklyMealPlan";

const WEEK = "2026-11-23";
const input = { weekStartKey: WEEK, selectedDays: [0, 2, 4] as const, profile: {}, diet: "none", exclusions: [] } as const;

describe("Weekly Meal Plan engine", () => {
  it("computes local Monday weeks and seven real dates across month and DST boundaries", () => {
    expect(getWeekStartKey(0, new Date(2026, 10, 28))).toBe(WEEK);
    expect(getWeekStartKey(1, new Date(2026, 10, 28))).toBe("2026-11-30");
    expect(buildEmptyWeek(WEEK, [0, 2])[6].dateKey).toBe("2026-11-29");
    expect(buildEmptyWeek("2026-03-02", [0, 2])[6].dateKey).toBe("2026-03-08");
    expect(buildEmptyWeek("2026-02-31", [])).toEqual([]);
    expect(buildEmptyWeek("2026-11-24", [])).toEqual([]);
  });

  it("uses deterministic catalog meals on selected days and exact USDA macros", () => {
    const { days } = generateWeeklyMealPlan(input);
    expect(generateWeeklyMealPlan(input).days).toEqual(days);
    expect(days.filter((day) => day.meals.length).map(({ weekday }) => weekday)).toEqual(input.selectedDays);
    for (const item of days.flatMap(({ meals }) => meals)) {
      const recipe = MEAL_RECIPES.find(({ id }) => id === item.recipeId)!;
      const { kcal, protein, carbohydrates, totalFat, fiber } = evaluateMealRecipe(recipe);
      expect(item).toMatchObject({ kcal, protein, carbohydrates, totalFat, fiber });
    }
    const fit = dayCalorieFit(days[0], 2000);
    expect(fit.plannedKcal + fit.remainingKcal).toBe(2000);
  });

  it("fails closed on diet and exclusions and reports gaps honestly", () => {
    const exclusions = ["gluten", "treeNuts", "peanuts"] as const;
    const { days, filteredNotice } = generateWeeklyMealPlan({ ...input, diet: "vegan", exclusions });
    for (const item of days.flatMap(({ meals }) => meals)) {
      expect(matchesRecipePreferences(MEAL_RECIPES.find(({ id }) => id === item.recipeId)!, "vegan", exclusions)).toBe(true);
    }
    const missingMainMeal = days.some((day) => day.enabled &&
      ["breakfast", "lunch", "dinner"].some((slot) => !day.meals.some(({ meal }) => meal === slot)));
    expect(filteredNotice).toBe(missingMainMeal ? "Some meal slots have no verified recipes that match your preferences." : null);
    expect(days.flatMap(({ meals }) => meals).every(({ recipeId }) => !recipeId.includes("chicken"))).toBe(true);

    const egg = MEAL_RECIPES.find((recipe) => !matchesRecipePreferences(recipe, "none", ["eggs"]))!;
    expect(applyRecipeToDay(buildEmptyWeek(WEEK, [0]), WEEK, evaluateMealRecipe(egg), { exclusions: ["eggs"] })).toBeNull();
  });

  it("rebuilds persisted nutrition and rejects invalid dates or unknown catalog IDs", () => {
    const { days } = generateWeeklyMealPlan(input);
    const first = days[0].meals[0];
    const adulterated = { ...first, kcal: 1, protein: 9999 };
    days[0].meals = [adulterated, { ...adulterated, recipeId: "unknown", id: "forged" }];
    const result = sanitizeWeeklyMealPlanState({ version: 1, weeks: { [WEEK]: days, "2026-11-24": days } });
    expect(Object.keys(result.weeks)).toEqual([WEEK]);
    expect(result.weeks[WEEK][0].meals).toEqual([first]);
    expect(sanitizeWeeklyMealPlanState(null)).toEqual(createEmptyWeeklyMealPlanState());
    const corruptPreferred = sanitizeWeeklyMealPlanState({
      version: 1,
      schedule: { autoGenerateEnabled: false, cadenceDay: 2, preferredDays: [0, 99, "bad"] },
      weeks: {},
      checkedGroceries: {},
    });
    expect(corruptPreferred.schedule.preferredDays).toEqual([0, 1, 2, 3, 4]);
    const intentionallyEmpty = sanitizeWeeklyMealPlanState({
      version: 1,
      schedule: { autoGenerateEnabled: false, cadenceDay: 2, preferredDays: [] },
      weeks: {},
      checkedGroceries: {},
    });
    expect(intentionallyEmpty.schedule.preferredDays).toEqual([]);
  });

  it("deduplicates ingredients by food ID and sums the original gram amounts", () => {
    const { days } = generateWeeklyMealPlan(input);
    const expected = new Map<string, number>();
    for (const meal of days.flatMap(({ meals }) => meals)) {
      const recipe = MEAL_RECIPES.find(({ id }) => id === meal.recipeId)!;
      for (const { foodId, grams } of recipe.ingredients) {
        expected.set(foodId, (expected.get(foodId) ?? 0) + grams);
      }
    }
    const { items, totalCount } = computeWeeklyGroceryList(days);
    expect(totalCount).toBe(expected.size);
    expect(new Map(items.map(({ foodId, grams }) => [foodId, grams]))).toEqual(expected);
  });

  it("runs on the selected cadence and preserves manually planned upcoming weeks", () => {
    const state = createEmptyWeeklyMealPlanState();
    const sunday = new Date(2026, 10, 29);
    expect(shouldAutoGenerateWeek(state, sunday)).toBe(true);
    expect(shouldAutoGenerateWeek(state, new Date(2026, 10, 28))).toBe(false);
    state.weeks["2026-11-30"] = buildEmptyWeek("2026-11-30", [0]);
    expect(shouldAutoGenerateWeek(state, sunday)).toBe(false);
    delete state.weeks["2026-11-30"];
    state.lastAutoGeneratedWeek = "2026-11-30";
    expect(shouldAutoGenerateWeek(state, sunday)).toBe(false);
  });
});
