/** Test-only bridge: serves Mike's live recipe source from the TheMealDB and
 *  DummyJSON fixtures that older behaviour tests already mock on `fetch`.
 *
 *  Production now gets live recipes from Mike's server (rated pages with
 *  published or USDA-calculated nutrition). These tests exercise what happens
 *  AFTER recipes arrive — allergen screening, multi-turn refinement, abort and
 *  outage handling — so they keep their fixtures and read them through here. */

import { fetchJson, type DiscoveredOnlineRecipe } from "../src/lib/mikeRecipeAssistant";
import type { MealSlot } from "../src/lib/nutrition";
import { setWebRecipeSource, type WebRecipeQuery } from "../src/lib/webRecipes";
import { setMikeRecipesEnabled } from "../src/lib/mikeFeatures";

const MEALDB = "https://www.themealdb.com/api/json/v1/1";
const DUMMY = "https://dummyjson.com/recipes";
const SLOT_BY_TYPE: Record<string, MealSlot> = {
  breakfast: "breakfast", lunch: "lunch", dinner: "dinner", snack: "snacks", snacks: "snacks", dessert: "snacks",
};
const CATEGORY_BY_SLOT: Record<MealSlot, string> = {
  breakfast: "Breakfast", lunch: "Chicken", dinner: "Chicken", snacks: "Dessert",
};

type Row = Record<string, unknown>;

export function onlineFromMealDb(meal: Row): DiscoveredOnlineRecipe {
  const ingredients = Array.from({ length: 20 }, (_, i) => meal[`strIngredient${i + 1}`])
    .filter((value): value is string => typeof value === "string" && value.trim() !== "");
  const category = String(meal.strCategory ?? "Recipe");
  const slot = SLOT_BY_TYPE[category.toLowerCase()];
  const steps = String(meal.strInstructions ?? "").split(/\r?\n+|(?<=\.)\s+/).map((step) => step.trim()).filter(Boolean);
  return {
    kind: "online",
    id: `web-m${String(meal.idMeal)}`,
    title: String(meal.strMeal ?? ""),
    image: String(meal.strMealThumb ?? ""),
    category,
    ...(typeof meal.strArea === "string" ? { area: meal.strArea } : {}),
    ...(slot ? { mealSlots: [slot] } : {}),
    ingredients,
    steps,
    sourceUrl: typeof meal.strSource === "string" && meal.strSource ? meal.strSource : `https://kitchen.example.com/${String(meal.idMeal)}`,
    sourceName: "kitchen.example.com",
    rating: 4.7,
    ratingCount: 120,
  };
}

export function onlineFromDummy(recipe: Row): DiscoveredOnlineRecipe {
  const types = (Array.isArray(recipe.mealType) ? recipe.mealType : []) as string[];
  const mealSlots = types.map((type) => SLOT_BY_TYPE[type.toLowerCase()]).filter(Boolean);
  const prep = Number(recipe.prepTimeMinutes ?? 0) + Number(recipe.cookTimeMinutes ?? 0);
  const calories = typeof recipe.caloriesPerServing === "number" ? recipe.caloriesPerServing : undefined;
  return {
    kind: "online",
    id: `web-d${String(recipe.id)}`,
    title: String(recipe.name ?? ""),
    image: String(recipe.image ?? ""),
    category: types[0] ?? "Recipe",
    ...(mealSlots.length ? { mealSlots } : {}),
    ingredients: (recipe.ingredients as string[]) ?? [],
    steps: (recipe.instructions as string[]) ?? [],
    sourceUrl: `https://recipes.example.com/${String(recipe.id)}`,
    sourceName: "recipes.example.com",
    rating: 4.8,
    ratingCount: 500,
    ...(prep > 0 ? { prepMinutes: prep } : {}),
    ...(calories != null ? { estimatedCalories: calories, nutritionBasis: "published" as const } : {}),
  };
}

function quotedTerms(query: string): string[] {
  return [...query.matchAll(/“([^”]+)”/g)].map((match) => match[1]!);
}

function getJson(url: string, signal?: AbortSignal): Promise<Row | null> {
  return fetchJson<Row>(url, signal ? { signal } : {});
}

async function bridge(request: WebRecipeQuery, signal?: AbortSignal): Promise<DiscoveredOnlineRecipe[]> {
  const terms = quotedTerms(request.query);
  const category = request.mealSlot ? CATEGORY_BY_SLOT[request.mealSlot] : "Chicken";
  const urls = [
    ...(terms.length
      ? terms.map((term) => `${MEALDB}/search.php?s=${encodeURIComponent(term)}`)
      : [`${MEALDB}/filter.php?c=${encodeURIComponent(category)}`]),
    terms.length ? `${DUMMY}/search?q=${encodeURIComponent(terms[0]!)}&limit=12` : `${DUMMY}?limit=12`,
  ];
  const settled = await Promise.allSettled(urls.map((url) => getJson(url, signal)));
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  for (const result of settled) {
    if (result.status === "rejected" && (result.reason as Error)?.name === "AbortError") throw result.reason;
  }
  if (settled.every((result) => result.status === "rejected")) throw new Error("offline");
  const out: DiscoveredOnlineRecipe[] = [];
  for (const result of settled) {
    if (result.status !== "fulfilled" || !result.value) continue;
    const meals = result.value.meals;
    if (Array.isArray(meals)) {
      for (const meal of meals as Row[]) {
        let full = meal;
        if (!meal.strIngredient1 && meal.idMeal) {
          const detail = await getJson(`${MEALDB}/lookup.php?i=${encodeURIComponent(String(meal.idMeal))}`, signal).catch(() => null);
          const first = (detail?.meals as Row[] | undefined)?.[0];
          if (!first) continue;
          full = first;
        }
        out.push(onlineFromMealDb(full));
      }
    }
    const recipes = result.value.recipes;
    if (Array.isArray(recipes)) for (const recipe of recipes as Row[]) out.push(onlineFromDummy(recipe));
  }
  return out;
}

/** These suites exercise the recipe pipeline, which ships switched off. */
export function installLegacyRecipeBridge(): void {
  setMikeRecipesEnabled(true);
  setWebRecipeSource(bridge);
}

export function removeLegacyRecipeBridge(): void {
  setWebRecipeSource(null);
  setMikeRecipesEnabled(false);
}
