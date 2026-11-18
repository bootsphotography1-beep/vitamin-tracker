import { useMemo } from "react";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { FOOD_MAP } from "../data/foods";
import type { Food } from "../data/foodTypes";

/** Turn a custom food into a Food with per-100g values derived from the
 *  per-serving label amounts. Blank label values stay unknown (null). */
export function customToFood(c: CustomFood): Food {
  const per100: Food["per100g"] = {};
  for (const [key, value] of Object.entries(c.perServing)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      per100[key as keyof Food["per100g"]] = (value / c.servingGrams) * 100;
    }
  }
  return {
    id: c.id,
    name: c.name,
    source: "label",
    per100g: per100,
    servings: [{ label: `${c.servingLabel} (${c.servingGrams} g)`, grams: c.servingGrams }, { label: "100 g", grams: 100 }],
    custom: true,
  };
}

export function getFoodResolver(customFoods: CustomFood[]) {
  const map = new Map<string, Food>(Object.entries(FOOD_MAP));
  for (const c of customFoods) map.set(c.id, customToFood(c));
  return (id: string): Food | undefined => map.get(id);
}

export function useFoodResolver(customFoods: CustomFood[]) {
  return useMemo(() => getFoodResolver(customFoods), [customFoods]);
}

export interface DateStats {
  count: number;
  kcal: number | null;
  kcalComplete: boolean;
  protein: number | null;
  fiber: number | null;
  reference: { id: string; label: string; total: import("../lib/nutrition").NutrientTotal }[];
}

export function mealOf(entries: DiaryEntry[], meal: string): DiaryEntry[] {
  return entries.filter((e) => e.meal === meal);
}
