import { offEnergy } from "../../../off-barcode/off.ts";
import { fillFoodEnergy } from "../../foodEnergy.ts";
import type { SourceRecord, SubmittedFood } from "../types.ts";
import { canonicalizeGtin } from "../normalize.ts";
import { cached, requestJson, stableHash } from "./shared.ts";
import type { ProviderOptions } from "./types.ts";

interface OffProduct {
  code?: string;
  product_name?: string;
  brands?: string;
  ingredients_text?: string;
  serving_size?: string;
  serving_quantity?: number | string;
  nutriments?: Record<string, unknown>;
}

interface OffBarcodeResponse {
  status?: number;
  product?: OffProduct;
}

interface OffSearchResponse {
  products?: OffProduct[];
}

function readNum(obj: Record<string, unknown>, key: string): number | undefined {
  const value = obj[key];
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

export function mapOffRecord(raw: OffProduct): SourceRecord | null {
  const code = typeof raw.code === "string" ? raw.code.trim() : "";
  const name = typeof raw.product_name === "string" ? raw.product_name.trim() : "";
  if (!code || !name || !raw.nutriments || typeof raw.nutriments !== "object") return null;

  const nut = raw.nutriments;
  const per100g: Record<string, number> = {};
  const kcal = offEnergy(nut, readNum(raw as Record<string, unknown>, "serving_quantity"));
  const polyols = readNum(nut, "polyols_100g");
  if (polyols !== undefined) per100g.polyols = polyols;
  if (kcal !== undefined) per100g.energy = kcal;

  const protein = readNum(nut, "proteins_100g");
  if (protein !== undefined) per100g.protein = protein;
  const fat = readNum(nut, "fat_100g");
  if (fat !== undefined) per100g.totalFat = fat;
  const carbs = readNum(nut, "carbohydrates_100g");
  if (carbs !== undefined) per100g.carbohydrates = carbs;
  const fiber = readNum(nut, "fiber_100g");
  if (fiber !== undefined) per100g.fiber = fiber;

  fillFoodEnergy(per100g, name, raw.ingredients_text);

  // OFF stores minerals/vitamins in grams per 100g by convention (* 1000 = mg, * 1e6 = mcg).
  const sodiumG = readNum(nut, "sodium_100g");
  if (sodiumG !== undefined) per100g.sodium = sodiumG * 1000;
  const calciumG = readNum(nut, "calcium_100g");
  if (calciumG !== undefined) per100g.calcium = calciumG * 1000;
  const ironG = readNum(nut, "iron_100g");
  if (ironG !== undefined) per100g.iron = ironG * 1000;
  const potassiumG = readNum(nut, "potassium_100g");
  if (potassiumG !== undefined) per100g.potassium = potassiumG * 1000;
  const vitaminCG = readNum(nut, "vitamin-c_100g");
  if (vitaminCG !== undefined) per100g.vitaminC = vitaminCG * 1000;
  const vitaminAG = readNum(nut, "vitamin-a_100g");
  if (vitaminAG !== undefined) per100g.vitaminA = vitaminAG * 1_000_000;
  const vitaminDG = readNum(nut, "vitamin-d_100g");
  if (vitaminDG !== undefined) per100g.vitaminD = vitaminDG * 1_000_000;

  const brand = typeof raw.brands === "string"
    ? raw.brands.split(",")[0]?.trim() || undefined
    : undefined;
  const parsedServingQty = typeof raw.serving_quantity === "number"
    ? raw.serving_quantity
    : typeof raw.serving_quantity === "string"
      ? Number(raw.serving_quantity)
      : NaN;
  const servingGrams = Number.isFinite(parsedServingQty) && parsedServingQty > 0 ? parsedServingQty : 100;
  const servingLabel = typeof raw.serving_size === "string" && raw.serving_size.trim()
    ? raw.serving_size.trim()
    : `${servingGrams} g`;
  const servings = servingGrams === 100 && servingLabel === "100 g"
    ? [{ label: "100 g", grams: 100 }]
    : [{ label: servingLabel, grams: servingGrams }, { label: "100 g", grams: 100 }];
  const gtinDigits = code.replace(/\D/g, "");
  const gtinUpc = canonicalizeGtin(gtinDigits) ? gtinDigits : undefined;

  return {
    source: "off",
    sourceId: code,
    ...(gtinUpc ? { gtinUpc } : {}),
    name,
    ...(brand ? { brand } : {}),
    servingGrams,
    servingLabel,
    per100g,
    servings,
    sourceLicense: "ODbL-1.0",
    attribution: "Open Food Facts (ODbL 1.0)",
  };
}

export async function searchOff(submitted: SubmittedFood, options: ProviderOptions): Promise<SourceRecord[]> {
  const baseUrl = (options.offBaseUrl ?? "https://world.openfoodfacts.org").replace(/\/$/, "");
  const gtin = canonicalizeGtin(submitted.gtinUpc) ? submitted.gtinUpc!.replace(/\D/g, "") : "";
  if (gtin) {
    const key = `off:${stableHash(`gtin:${gtin}`)}`;
    return cached(options, key, async () => {
      const url = `${baseUrl}/api/v2/product/${encodeURIComponent(gtin)}.json`;
      const result = await requestJson<OffBarcodeResponse>(options, url, {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": "MikeFoodVerify/1.0" },
      });
      if (result.status !== 1 || !result.product) return [];
      const mapped = mapOffRecord({ ...result.product, code: result.product.code ?? gtin });
      return mapped ? [mapped] : [];
    });
  }

  const query = [submitted.brand, submitted.name].filter(Boolean).join(" ").trim();
  if (!query) return [];
  const key = `off:${stableHash(`name:${query.toLowerCase()}`)}`;
  return cached(options, key, async () => {
    const params = new URLSearchParams({
      search_terms: query,
      search_simple: "1",
      action: "process",
      json: "1",
      page_size: "25",
    });
    const url = `${baseUrl}/cgi/search.pl?${params.toString()}`;
    const result = await requestJson<OffSearchResponse>(options, url, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "MikeFoodVerify/1.0" },
    });
    if (!Array.isArray(result.products)) throw new Error("off_response_shape");
    return result.products.map(mapOffRecord).filter((record): record is SourceRecord => record !== null);
  });
}
