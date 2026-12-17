import { canonicalizeProductBarcode } from "../../backend/food-data/gtin";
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
