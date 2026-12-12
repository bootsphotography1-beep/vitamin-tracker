import { useMemo } from "react";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { getCatalogFood } from "../data/catalogAccess";
import type { Food } from "../data/foodTypes";
import { getRememberedFood } from "./barcodeLookup";
import { netCarbsOf } from "./netCarbs";

/** Turn a custom food into a Food with per-100g values derived from the
 *  per-serving label amounts. Blank label values stay unknown (null). */
export function customToFood(c: CustomFood): Food {
  const per100: Food["per100g"] = {};
  for (const [key, value] of Object.entries(c.perServing)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      per100[key as keyof Food["per100g"]] = (value / c.servingGrams) * 100;
    }
  }
  // Net carbs is always derived from the carbs and fiber the person entered, so an old food gains it too.
  const net = netCarbsOf(per100.carbohydrates, per100.fiber);
  if (net !== null) per100.netCarbs = net;
  return {
    id: c.id,
    name: c.name,
    ...(c.brand ? { brand: c.brand } : {}),
    ...(c.gtinUpc ? { gtinUpc: c.gtinUpc } : {}),
    source: "label",
    per100g: per100,
    servings: [{ label: `${c.servingLabel} (${c.servingGrams} g)`, grams: c.servingGrams }, { label: "100 g", grams: 100 }],
    custom: true,
  };
}

/**
 * Resolve a stored food id back to its record.
 *
 * The whole offline catalogue is reachable, so a food picked from the
 * expanded USDA coverage still resolves after it is logged, after a
 * relaunch and when the same meal is logged again. A food the user entered
 * always wins over an offline record with the same id.
 */
export function getFoodResolver(customFoods: CustomFood[]) {
  const custom = new Map<string, Food>(customFoods.map((c) => [c.id, customToFood(c)]));
  // A food the user entered always wins. Barcode-scanned foods remembered on
  // this device are resolved from their own durable cache (survives reload),
  // ahead of the bundled catalogue for ids the catalogue does not own.
  return (id: string): Food | undefined => custom.get(id) ?? getCatalogFood(id) ?? getRememberedFood(id);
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
