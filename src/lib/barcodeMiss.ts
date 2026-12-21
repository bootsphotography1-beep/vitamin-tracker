import { canonicalizeProductBarcode } from "../../backend/food-data/gtin";
import type { Food } from "../data/foodTypes";
import type { CustomFoodDraft } from "./labelOcr";

/** A scanned or typed barcode no food database knows. */
export type BarcodeMiss = { digits: string; format?: "ean8" | "upc_e" };

/** "0 73141 00241 2": the printed grouping of a 12-digit code; any other length is shown as typed. */
export function formatBarcodeDigits(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  if (clean.length === 12) return `${clean[0]} ${clean.slice(1, 6)} ${clean.slice(6, 11)} ${clean[11]}`;
  if (clean.length === 13) return `${clean[0]} ${clean.slice(1, 7)} ${clean.slice(7)}`;
  return digits;
}

/** The canonical code a custom food for this miss is saved under ("" when there are no digits). */
export function missBarcode(miss: BarcodeMiss): string {
  const barcode = canonicalizeProductBarcode(miss.digits, miss.format ? { format: miss.format } : {});
  return "searchTerm" in barcode ? barcode.searchTerm : miss.digits.replace(/\D/g, "");
}

/** A blank custom food with the missed barcode filled in, shared with the food databases on save. */
export function customDraftForMiss(miss: BarcodeMiss): CustomFoodDraft {
  return { name: "", gtinUpc: missBarcode(miss), submitToDb: true, servingGrams: "", values: {} };
}

/**
 * A custom food draft pre-filled from a scanned food so the person only
 * corrects what is wrong, not everything. The scanned barcode is kept as
 * `gtinUpc` so the saved custom food wins future scans of the same code
 * (custom foods rank above every database source in the barcode merge).
 *
 * Nutrient values are converted from the food's per-100g record to per-serving
 * amounts (the form stores per-serving values and derives per-100g on save).
 * Unknown nutrients stay blank — never zero. `submitToDb` is off: this is a
 * personal correction, not a new product submission.
 */
export function draftFromFood(food: Food, barcode: string): CustomFoodDraft {
  const serving = food.servings.find((s) => Number.isFinite(s.grams) && s.grams > 0);
  const servingGrams = serving?.grams ?? 100;
  const values: Record<string, string> = {};
  for (const [key, amount] of Object.entries(food.per100g ?? {})) {
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) continue;
    // netCarbs is derived from carbs + fiber on save; never pre-fill it.
    if (key === "netCarbs") continue;
    const perServing = (amount * servingGrams) / 100;
    values[key] = String(perServing < 0.01 ? Number(perServing.toPrecision(3)) : Math.round(perServing * 100) / 100);
  }
  return {
    ...(food.labelRegion ? { labelRegion: food.labelRegion } : {}),
    ...(food.supplement ? { supplement: true } : {}),
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    gtinUpc: barcode.replace(/\D/g, ""),
    submitToDb: false,
    servingGrams: String(Math.round(servingGrams * 100) / 100),
    servingUnitId: "g",
    values,
  };
}
