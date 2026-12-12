/** Real online recipes, verified on Mike's server (`kind: "recipes"`).
 *
 *  Every recipe here is crowd-proven (4.5★ or better from 50+ ratings, read
 *  from the recipe page itself). Its nutrition is either the page's own
 *  published per-serving numbers, or — when the page publishes none —
 *  calculated here from USDA data using the gram weights of each ingredient.
 *  A calculated recipe is dropped when any meaningful ingredient has no USDA
 *  match, so a number is never guessed. */

import type { Food } from "../data/foodTypes";
import { loadCatalog } from "../data/catalogAccess";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import type { MealSlot } from "./nutrition";
import { scaleFood } from "./nutrition";
import { RING_NUTRIENT_ORDER } from "../components/micronutrientRingGeometry";
import { filterFoods } from "./search";
import { mealIdeasEnabled } from "./mikeFeatures";
import { fetchJson, type CloudRoute, type DiscoveredOnlineRecipe } from "./mikeRecipeAssistant";

export interface VerifiedRecipePayload {
  id: string;
  title: string;
  url: string;
  sourceName: string;
  image?: string;
  servings?: number;
  category?: string;
  cuisine?: string;
  prepMinutes?: number;
  ingredients: string[];
  steps: string[];
  rating?: number;
  ratingCount?: number;
  nutritionBasis: "published" | "calculate";
  nutrition?: {
    calories: number;
    proteinGrams: number;
    carbGrams: number;
    fatGrams: number;
    fiberGrams?: number;
    sodiumMg?: number;
  };
  ingredientGrams?: { food: string; grams: number }[];
}

/** Ingredients lighter than this (a pinch of spice) may go unmatched. */
const NEGLIGIBLE_GRAMS = 5;
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Per-serving nutrition from ingredient grams, or null when a meaningful
 *  ingredient has no USDA match. */
export function calculateRecipeNutrition(
  ingredientGrams: readonly { food: string; grams: number }[],
  servings: number,
  foods: Food[],
): Record<NutrientId, number> | null {
  if (!Number.isFinite(servings) || servings <= 0) return null;
  const totals: Partial<Record<NutrientId, number>> = {};
  for (const item of ingredientGrams) {
    if (item.grams <= 0) continue;
    const matches = filterFoods(foods, item.food, "all");
    const food = matches.find((candidate) => candidate.per100g.energy != null) ?? matches[0];
    if (!food) {
      if (item.grams >= NEGLIGIBLE_GRAMS) return null;
      continue;
    }
    const scaled = scaleFood(food, item.grams);
    for (const [id, value] of Object.entries(scaled) as [NutrientId, number | null][]) {
      if (value != null) totals[id] = (totals[id] ?? 0) + value;
    }
  }
  if (totals.energy == null) return null;
  const perServing = {} as Record<NutrientId, number>;
  const divisor = servings;
  for (const [id, value] of Object.entries(totals) as [NutrientId, number][]) perServing[id] = value / divisor;
  return perServing;
}

export function toOnlineRecipe(
  payload: VerifiedRecipePayload,
  mealSlot: MealSlot | undefined,
  foods: Food[] | null,
): DiscoveredOnlineRecipe | null {
  if (!payload.url?.startsWith("https://") || !payload.title || !Array.isArray(payload.ingredients) || !payload.ingredients.length) return null;
  const category = payload.category ?? "";
  const publisherSlots = (Object.entries({
    breakfast: /\b(?:breakfast|brunch)\b/i,
    lunch: /\blunch\b/i,
    dinner: /\b(?:dinner|supper)\b/i,
    snacks: /\b(?:snacks?|appetizers?|desserts?|side dishes?)\b/i,
  }) as [MealSlot, RegExp][]).filter(([, cue]) => cue.test(category)).map(([slot]) => slot);
  // Main-course recipes are suitable for lunch or dinner when the publisher gives no slot.
  if (!publisherSlots.length && /\b(?:main (?:course|dish)|entree|entrée)\b/i.test(category)) publisherSlots.push("lunch", "dinner");
  const slots = mealSlot && (!publisherSlots.length || publisherSlots.includes(mealSlot))
    ? [mealSlot, ...publisherSlots.filter((slot) => slot !== mealSlot)]
    : publisherSlots.length ? publisherSlots : undefined;
  const per = payload.ingredientGrams && payload.servings && foods
    ? calculateRecipeNutrition(payload.ingredientGrams, payload.servings, foods) : null;
  const published = payload.nutritionBasis === "published" ? payload.nutrition : undefined;
  const calories = published?.calories ?? per?.energy;
  const protein = published?.proteinGrams ?? per?.protein;
  const carbs = published?.carbGrams ?? per?.carbohydrates;
  const fat = published?.fatGrams ?? per?.totalFat;
  const fiber = published?.fiberGrams ?? per?.fiber;
  const hasAmount = (value: number | undefined): value is number => value != null && Number.isFinite(value) && value >= 0;
  if (!hasAmount(calories) || calories === 0 || !hasAmount(protein) || !hasAmount(carbs) || !hasAmount(fat)) return null;
  const micronutrients = per ? RING_NUTRIENT_ORDER.flatMap((id) => {
    const amount = per[id];
    if (amount == null || amount <= 0) return [];
    const def = NUTRIENT_MAP[id];
    return [{
      id, label: def.label, amount: Math.round(amount * 1000) / 1000, unit: def.unit,
      ...(def.dailyValue ? { pctOfReference: Math.round((amount / def.dailyValue) * 100) } : {}),
    }];
  }) : [];
  return {
    kind: "online",
    id: payload.id,
    title: payload.title,
    image: payload.image?.startsWith("https://") ? payload.image : "",
    category: category || (mealSlot === "snacks" ? "Snack" : mealSlot ?? "Recipe"),
    area: payload.cuisine,
    mealSlots: slots,
    ingredients: payload.ingredients,
    steps: payload.steps,
    sourceUrl: payload.url,
    sourceName: payload.sourceName,
    rating: payload.rating,
    ratingCount: payload.ratingCount,
    servings: payload.servings,
    prepMinutes: payload.prepMinutes,
    nutritionBasis: published ? "published" : "calculated",
    estimatedCalories: Math.round(calories),
    proteinGrams: round1(protein),
    carbGrams: round1(carbs),
    fatGrams: round1(fat),
    ...(hasAmount(fiber) ? { fiberGrams: round1(fiber) } : {}),
    ...(micronutrients.length ? { micronutrients, estimatedMicronutrients: true } : {}),
  };
}

export interface WebRecipeQuery {
  query: string;
  mealSlot?: MealSlot;
  diet: string;
  exclusions: readonly string[];
  withCoverage?: boolean;
  /** Taste learned from feedback; steers Gemini's search. */
  likes?: readonly string[];
  dislikes?: readonly string[];
  avoidTitles?: readonly string[];
}

export type WebRecipeSource = (request: WebRecipeQuery, signal?: AbortSignal) => Promise<DiscoveredOnlineRecipe[]>;

let sourceOverride: WebRecipeSource | null = null;

/** Replace the live recipe source (tests and previews). `null` restores the
 *  cloud route. */
export function setWebRecipeSource(source: WebRecipeSource | null): void {
  sourceOverride = source;
}

export function webRecipeSourceOverride(): WebRecipeSource | null {
  return sourceOverride;
}

export async function searchWebRecipes(
  route: CloudRoute,
  request: WebRecipeQuery,
  signal?: AbortSignal,
): Promise<DiscoveredOnlineRecipe[]> {
  if (!mealIdeasEnabled()) return [];
  // Grounded search plus page reads can take a while; one bounded attempt
  // through the app's fetch helper (native HTTP on iOS, clean AbortErrors).
  const payload = await fetchJson<{ recipes?: VerifiedRecipePayload[] }>(route.url, {
    method: "POST",
    body: {
      kind: "recipes",
      query: request.query,
      mealSlot: request.mealSlot ?? "",
      diet: request.diet,
      exclusions: request.exclusions,
      likes: request.likes ?? [],
      dislikes: request.dislikes ?? [],
      avoidTitles: request.avoidTitles ?? [],
      ...(request.withCoverage ? { withCoverage: true } : {}),
    },
    ...(route.headers ? { headers: route.headers } : {}),
    redirect: "error",
    timeoutMs: 45_000,
    ...(signal ? { signal } : {}),
  });
  const recipes = Array.isArray(payload.recipes) ? payload.recipes : [];
  const needsCatalog = recipes.some((recipe) => recipe.ingredientGrams?.length);
  const foods = needsCatalog ? await loadCatalog().catch(() => null) : null;
  return recipes.flatMap((recipe) => {
    const online = toOnlineRecipe(recipe, request.mealSlot, foods);
    return online ? [online] : [];
  });
}
