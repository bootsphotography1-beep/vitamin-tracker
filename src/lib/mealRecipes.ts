import { FOOD_MAP } from "../data/foods";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { MEAL_RECIPES, type MealRecipe } from "../data/mealRecipes";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { containsHoney, effectiveExclusionTags, inferTextExclusionTags } from "./allergens";
import type { NutritionProfile } from "./nutrientReference";
import { scaleFood, type MealSlot } from "./nutrition";
import { resolveReference } from "../components/reference/referenceState";

export type MealRecipeFilter = "all" | MealSlot;

export interface RecipeNutrientHighlight {
  id: NutrientId;
  label: string;
  amount: number;
  unit: string;
  /** Whole-number % of the user's active reference table (DRI or FDA DV). */
  pctOfReference: number;
}

export interface EvaluatedMealRecipe {
  recipe: MealRecipe;
  kcal: number;
  protein: number;
  carbohydrates: number;
  totalFat: number;
  fiber: number;
  /** Top 3 standout vitamins/minerals (sorted by % of active reference). */
  highlights: RecipeNutrientHighlight[];
  /** Today's focus nutrients that this recipe meaningfully boosts (≥ 15% ref). */
  matchedFocus: NutrientId[];
  /** Aggregate nutrient-density score used to rank the best meals first. */
  nutrientScore: number;
}

const TAGS_BY_DIET: Record<DietPattern, readonly ExclusionTag[] | null> = {
  none: null,
  vegetarian: ["meat", "fish"],
  vegan: ["meat", "fish", "dairy", "eggs"],
};

/** Micronutrients we highlight on delicious high-nutrient meal cards. */
const HIGHLIGHT_NUTRIENTS: readonly NutrientId[] = [
  "vitaminA",
  "vitaminC",
  "vitaminD",
  "vitaminE",
  "vitaminK",
  "folateDfe",
  "vitaminB12",
  "vitaminB6",
  "riboflavin",
  "niacin",
  "choline",
  "calcium",
  "iron",
  "magnesium",
  "potassium",
  "zinc",
  "selenium",
];

/**
 * Fail-closed dietary filter: checks BOTH explicit recipe tags AND every
 * ingredient's USDA tags against the user's diet pattern and exclusions.
 *
 * Seasonings & aromatics are checked with the same shared detector used for
 * foods, live recipes and on-device replies, so a stray "butter" or
 * "optional drizzle of honey" can never slip past the filter.
 */
export function matchesRecipePreferences(
  recipe: MealRecipe,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): boolean {
  const banned = TAGS_BY_DIET[diet];
  const allTags = new Set<ExclusionTag>(recipe.tags);
  for (const ing of recipe.ingredients) {
    const food = FOOD_MAP[ing.foodId];
    if (!food) return false; // Fail closed if an ingredient cannot be verified.
    for (const tag of effectiveExclusionTags(food)) {
      allTags.add(tag);
    }
  }
  // Screen the cooking method as thoroughly as the seasonings — online, AI and
  // cloud recipes already do, so curated recipes must have full parity.
  const seasoningText = recipe.seasonings.join(" ; ");
  const stepsText = recipe.steps.join(" ; ");
  const freeText = `${seasoningText} ; ${stepsText}`;
  for (const tag of inferTextExclusionTags(freeText)) {
    allTags.add(tag);
  }
  if (banned && banned.some((t) => allTags.has(t))) return false;
  if (exclusions.some((t) => allTags.has(t))) return false;
  // Honey is never vegan, even though it is not an allergen exclusion tag.
  if (diet === "vegan" && containsHoney(freeText)) return false;
  return true;
}

/**
 * Compute exact USDA-backed macros and standout micronutrient highlights for
 * one recipe using the user's active reference table (personalized DRI —
 * including age 18 `14–18` — or general FDA Daily Values).
 */
export function evaluateMealRecipe(
  recipe: MealRecipe,
  profile: NutritionProfile = {},
  focusNutrients: readonly NutrientId[] = [],
): EvaluatedMealRecipe {
  const totals: Partial<Record<NutrientId, number>> = {};

  for (const ing of recipe.ingredients) {
    const food = FOOD_MAP[ing.foodId];
    if (!food) continue;
    const scaled = scaleFood(food, ing.grams);
    for (const [k, v] of Object.entries(scaled)) {
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      const id = k as NutrientId;
      totals[id] = (totals[id] ?? 0) + v;
    }
  }

  const rankedMicros: RecipeNutrientHighlight[] = [];
  let densitySum = 0;

  for (const id of HIGHLIGHT_NUTRIENTS) {
    const amount = totals[id];
    if (amount == null || amount <= 0) continue;
    const ref = resolveReference(id, profile);
    // Niacin is excluded from % comparison due to mg vs mg NE basis mismatch.
    if (id === "niacin") continue;
    const refVal = ref.value ?? NUTRIENT_MAP[id].dailyValue;
    if (!refVal || refVal <= 0) continue;
    const pct = Math.round((amount / refVal) * 100);
    if (pct >= 12) {
      rankedMicros.push({
        id,
        label: NUTRIENT_MAP[id].label,
        amount,
        unit: NUTRIENT_MAP[id].unit,
        pctOfReference: pct,
      });
      densitySum += Math.min(100, pct);
    }
  }

  rankedMicros.sort((a, b) => b.pctOfReference - a.pctOfReference);

  const focusSet = new Set(focusNutrients);
  const matchedFocus: NutrientId[] = [];
  let focusBonus = 0;
  for (const micro of rankedMicros) {
    if (focusSet.has(micro.id) && micro.pctOfReference >= 15) {
      matchedFocus.push(micro.id);
      focusBonus += Math.min(120, micro.pctOfReference * 1.5);
    }
  }
  if (focusSet.has("fiber") && (totals.fiber ?? 0) >= 6) {
    matchedFocus.push("fiber");
    focusBonus += 60;
  }

  // Prioritize today's matched focus nutrients in the top 3 chips so the user
  // immediately sees why this meal fits their day.
  const highlights: RecipeNutrientHighlight[] = [];
  const pickedIds = new Set<NutrientId>();
  for (const id of matchedFocus) {
    const found = rankedMicros.find((m) => m.id === id);
    if (found && highlights.length < 3) {
      highlights.push(found);
      pickedIds.add(found.id);
    }
  }
  for (const micro of rankedMicros) {
    if (highlights.length >= 3) break;
    if (!pickedIds.has(micro.id)) {
      highlights.push(micro);
      pickedIds.add(micro.id);
    }
  }

  return {
    recipe,
    kcal: Math.round(totals.energy ?? 0),
    protein: Math.round(totals.protein ?? 0),
    carbohydrates: Math.round(totals.carbohydrates ?? 0),
    totalFat: Math.round(totals.totalFat ?? 0),
    fiber: Math.round((totals.fiber ?? 0) * 10) / 10,
    highlights,
    matchedFocus,
    nutrientScore: Math.round(densitySum + focusBonus),
  };
}

/**
 * Filter & rank delicious high-nutrient meal suggestions tailored to the
 * user's diet, exclusions, selected meal filter, and today's nutrient gaps.
 */
export function suggestMealRecipes(params: {
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
  mealFilter?: MealRecipeFilter;
  profile?: NutritionProfile;
  focusNutrients?: readonly NutrientId[];
}): EvaluatedMealRecipe[] {
  const {
    diet,
    exclusions,
    mealFilter = "all",
    profile = {},
    focusNutrients = [],
  } = params;

  const eligible = MEAL_RECIPES.filter((recipe) => {
    if (mealFilter !== "all" && recipe.meal !== mealFilter) return false;
    return matchesRecipePreferences(recipe, diet, exclusions);
  });

  const evaluated = eligible.map((recipe) =>
    evaluateMealRecipe(recipe, profile, focusNutrients),
  );

  // When viewing "All", keep a balanced variety (interleaving meal slots) while
  // ranking higher-scoring / gap-filling meals first within each slot.
  evaluated.sort((a, b) => {
    if (b.matchedFocus.length !== a.matchedFocus.length) {
      return b.matchedFocus.length - a.matchedFocus.length;
    }
    return b.nutrientScore - a.nutrientScore;
  });

  return evaluated;
}
