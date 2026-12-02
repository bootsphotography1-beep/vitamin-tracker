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
import { filterFoods } from "./search";
import { fetchJson, type CloudRoute, type DiscoveredOnlineRecipe } from "./mikeRecipeAssistant";

export interface VerifiedRecipePayload {
  id: string;
  title: string;
  url: string;
  sourceName: string;
  image?: string;
  servings: number;
  prepMinutes?: number;
  ingredients: string[];
  steps: string[];
  rating: number;
  ratingCount: number;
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
const MICROS_SHOWN: NutrientId[] = [
  "vitaminA", "vitaminC", "vitaminD", "vitaminK", "folateDfe", "vitaminB12",
  "calcium", "iron", "magnesium", "potassium", "zinc", "selenium",
];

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
  const divisor = Math.max(1, servings);
  for (const [id, value] of Object.entries(totals) as [NutrientId, number][]) perServing[id] = value / divisor;
  return perServing;
}

export function toOnlineRecipe(
  payload: VerifiedRecipePayload,
  mealSlot: MealSlot | undefined,
  foods: Food[] | null,
): DiscoveredOnlineRecipe | null {
  const base: DiscoveredOnlineRecipe = {
    kind: "online",
    id: payload.id,
    title: payload.title,
    image: payload.image ?? "",
    category: mealSlot === "snacks" ? "Snack" : mealSlot ? mealSlot[0].toUpperCase() + mealSlot.slice(1) : "Recipe",
    ...(mealSlot ? { mealSlots: [mealSlot] } : {}),
    ingredients: payload.ingredients,
    steps: payload.steps,
    sourceUrl: payload.url,
    sourceName: payload.sourceName,
    rating: payload.rating,
    ratingCount: payload.ratingCount,
    servings: payload.servings,
    ...(payload.prepMinutes ? { prepMinutes: payload.prepMinutes } : {}),
  };
  if (payload.nutritionBasis === "published" && payload.nutrition) {
    const n = payload.nutrition;
    return {
      ...base,
      nutritionBasis: "published",
      estimatedCalories: Math.round(n.calories),
      proteinGrams: round1(n.proteinGrams),
      carbGrams: round1(n.carbGrams),
      fatGrams: round1(n.fatGrams),
      ...(n.fiberGrams != null ? { fiberGrams: round1(n.fiberGrams) } : {}),
    };
  }
  if (!payload.ingredientGrams || !foods) return null;
  const per = calculateRecipeNutrition(payload.ingredientGrams, payload.servings, foods);
  if (!per) return null;
  const micronutrients = MICROS_SHOWN.flatMap((id) => {
    const amount = per[id];
    if (amount == null || amount <= 0) return [];
    const def = NUTRIENT_MAP[id];
    return [{
      id,
      label: def.label,
      amount: round1(amount),
      unit: def.unit,
      ...(def.dailyValue ? { pctOfReference: Math.round((amount / def.dailyValue) * 100) } : {}),
    }];
  });
  return {
    ...base,
    nutritionBasis: "calculated",
    estimatedCalories: Math.round(per.energy),
    ...(per.protein != null ? { proteinGrams: round1(per.protein) } : {}),
    ...(per.carbohydrates != null ? { carbGrams: round1(per.carbohydrates) } : {}),
    ...(per.totalFat != null ? { fatGrams: round1(per.totalFat) } : {}),
    ...(per.fiber != null ? { fiberGrams: round1(per.fiber) } : {}),
    ...(micronutrients.length ? { micronutrients } : {}),
  };
}

export interface WebRecipeQuery {
  query: string;
  mealSlot?: MealSlot;
  diet: string;
  exclusions: readonly string[];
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
    },
    ...(route.headers ? { headers: route.headers } : {}),
    redirect: "error",
    timeoutMs: 45_000,
    ...(signal ? { signal } : {}),
  });
  const recipes = Array.isArray(payload.recipes) ? payload.recipes : [];
  const needsCatalog = recipes.some((recipe) => recipe.nutritionBasis === "calculate");
  const foods = needsCatalog ? await loadCatalog().catch(() => null) : null;
  return recipes.flatMap((recipe) => {
    const online = toOnlineRecipe(recipe, request.mealSlot, foods);
    return online ? [online] : [];
  });
}
