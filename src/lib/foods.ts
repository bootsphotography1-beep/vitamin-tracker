import { MAX_KCAL_PER_100G_ONLINE } from "./nutritionPlausibility";
import { fillFoodEnergy } from "../../supabase/functions/_shared/foodEnergy";
import { useMemo } from "react";
import type { CustomFood, DiaryEntry } from "../lib/storage";
import { getCatalogFood } from "../data/catalogAccess";
import type { Food } from "../data/foodTypes";
import { getRememberedFood } from "./barcodeLookup";
import { CUSTOM_FOOD_UNITS } from "./portionUnits";
import { netCarbsOf } from "./netCarbs";
import { getSupplementFood } from "./supplements/foods";

/** Turn a custom food into a Food with per-100g values derived from the
 *  per-serving label amounts. Estimate energy on the resolved copy only. */
export function customToFood(c: CustomFood): Food {
  const per100: Food["per100g"] = {};
  for (const [key, value] of Object.entries(c.perServing)) {
    if (typeof value === "number" && Number.isFinite(value)) {
      per100[key as keyof Food["per100g"]] = (value / c.servingGrams) * 100;
    }
  }
  // Sync's hidden snap- foods can contain a legacy invalid OFF kcal value.
  // Only repair the display copy, leaving user-entered amounts and the snapshot intact.
  if (c.id.startsWith("snap-") && per100.energy != null && per100.energy > MAX_KCAL_PER_100G_ONLINE) delete per100.energy;
  fillFoodEnergy(per100, c.name);
  // Net carbs is always derived from the carbs and fiber the person entered, so an old food gains it too.
  const net = netCarbsOf(per100.carbohydrates, per100.fiber);
  if (net !== null) per100.netCarbs = net;
  // Older and synced records carry the original unit in the label only.
  // Recognize only the form's exact format, never infer a volume from grams.
  const label = /^(\d+(?:\.\d+)?) (.+)$/.exec(c.servingLabel);
  const unit = CUSTOM_FOOD_UNITS.find((u) => c.servingUnitId ? u.id === c.servingUnitId : u.shortLabel === label?.[2]);
  const amount = c.servingAmount ?? Number(label?.[1]);
  // When the label already states the gram weight ("100 g"), don't repeat it as "100 g (100 g)".
  const servingLabel = /\d\s*g$/i.test(c.servingLabel) ? c.servingLabel : `${c.servingLabel} (${c.servingGrams} g)`;
  return {
    id: c.id,
    name: c.name,
    ...(c.brand ? { brand: c.brand } : {}),
    ...(c.gtinUpc ? { gtinUpc: c.gtinUpc } : {}),
    ...(c.labelRegion ? { labelRegion: c.labelRegion } : {}),
    ...(c.supplement ? { supplement: true } : {}),
    source: "label",
    per100g: per100,
    servings: [
      { label: servingLabel, grams: c.servingGrams },
      ...(servingLabel === "100 g" ? [] : [{ label: "100 g", grams: 100 }]),
    ],
    custom: true,
    ...(unit && Number.isFinite(amount) && amount > 0
      ? { customServingAmount: amount, customServingUnitId: unit.id }
      : {}),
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
  // Logged supplements (`supp-…`) resolve from the built-in supplement catalog (lib/supplements/foods.ts).
  return (id: string): Food | undefined => custom.get(id) ?? getCatalogFood(id) ?? getRememberedFood(id) ?? getSupplementFood(id);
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
