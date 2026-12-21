import { BRANDED_FOODS } from "./brandedFoods";
import { FOOD_MAP } from "./foods";
import type { Food, FoodDataset } from "./foodTypes";
import { t } from "../i18n";

const starterFoods: Record<string, Food> = {
  ...Object.fromEntries(BRANDED_FOODS.map((food) => [food.id, food])),
  ...FOOD_MAP,
};
let catalog: { foods: Food[]; byId: Record<string, Food> } | undefined;

export function registerCatalog(foods: Food[], byId: Record<string, Food>) {
  catalog = { foods, byId };
}

export function getCatalogFood(id: string): Food | undefined {
  return Object.hasOwn(starterFoods, id) ? starterFoods[id] : catalog?.byId[id];
}

export function loadedCatalogFoods(): Food[] | undefined {
  return catalog?.foods;
}

export async function loadCatalog(): Promise<Food[]> {
  return catalog?.foods ?? (await import("./catalog")).CATALOG_FOODS;
}

/** Existing USDA records need their full nutritional values before the first
 *  Diary render. Purely curated, branded and custom diaries can paint first. */
export async function preloadCatalogFor(ids: Iterable<string>): Promise<void> {
  if (catalog) return;
  for (const id of ids) {
    if (typeof id === "string" && id.startsWith("usda-") && !Object.hasOwn(starterFoods, id)) {
      await loadCatalog();
      return;
    }
  }
}

export function datasetOf(food: Food): FoodDataset {
  if (food.dataset) return food.dataset;
  if (food.fdcId === 1999630 || food.fdcId === 2346384) return "foundation";
  return "sr-legacy";
}

export function sourceLineFor(food: Food): string {
  if (food.sharedSource === "usda") return "USDA FoodData Central";
  if (food.sharedSource === "openfoodfacts") return "Open Food Facts";
  if (food.dataset === "openfoodfacts") {
    return food.brand ? `${food.brand} · Open Food Facts` : "Open Food Facts";
  }
  if (food.source === "label") return t("Your food · per serving");
  const dataset = datasetOf(food);
  if (dataset === "branded") return food.brand != null ? t("{brand} · USDA branded label", { brand: food.brand }) : t("Brand · USDA branded label");
  if (dataset === "foundation") return "USDA · Foundation Foods";
  if (dataset === "fndds") return "USDA · Survey (FNDDS)";
  return "USDA · SR Legacy";
}
