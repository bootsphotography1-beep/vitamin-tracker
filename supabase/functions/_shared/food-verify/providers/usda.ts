import { foodEnergy } from "../../foodEnergy.ts";
import type { SourceRecord, SubmittedFood } from "../types.ts";
import { canonicalizeGtin } from "../normalize.ts";
import { cached, requestJson, stableHash } from "./shared.ts";
import type { ProviderOptions } from "./types.ts";

interface FdcNutrient { nutrientNumber?: string; unitName?: string; value?: number }
interface FdcItem {
  fdcId?: number; description?: string; dataType?: string; gtinUpc?: string;
  brandOwner?: string; brandName?: string; servingSize?: number; servingSizeUnit?: string;
  householdServingFullText?: string; foodNutrients?: FdcNutrient[];
}
interface FdcSearch { foods?: FdcItem[] }

// Nutrient numbers copied from the app's mapFdcSearchItem. Unit-specific values
// are preserved as reported; Vitamin D IU is converted to the app's mcg unit.
const NUTRIENTS: Record<string, string> = {
  "208": "energy", "957": "energy", "958": "energy", "203": "protein", "204": "totalFat", "205": "carbohydrates",
  "291": "fiber", "320": "vitaminA", "401": "vitaminC", "328": "vitaminD", "323": "vitaminE", "430": "vitaminK",
  "404": "thiamin", "405": "riboflavin", "406": "niacin", "415": "vitaminB6", "435": "folateDfe", "418": "vitaminB12",
  "410": "pantothenicAcid", "416": "biotin", "301": "calcium", "305": "phosphorus", "304": "magnesium", "303": "iron",
  "309": "zinc", "306": "potassium", "307": "sodium", "312": "copper", "315": "manganese", "317": "selenium",
  "314": "iodine", "313": "fluoride", "302": "chloride", "316": "molybdenum", "310": "chromium", "421": "choline",
};

export function mapUsdaRecord(raw: FdcItem): SourceRecord | null {
  if (!Number.isInteger(raw.fdcId) || !raw.fdcId || !raw.description?.trim()) return null;
  const per100g: Record<string, number> = {};
  let energyKj: number | undefined;
  for (const nutrient of raw.foodNutrients ?? []) {
    const key = nutrient.nutrientNumber ? NUTRIENTS[nutrient.nutrientNumber] : undefined;
    if (typeof nutrient.value !== "number" || !Number.isFinite(nutrient.value) || nutrient.value < 0) continue;
    const unit = (nutrient.unitName ?? "").toUpperCase();
    if (nutrient.nutrientNumber === "268" || (key === "energy" && unit === "KJ")) {
      energyKj = nutrient.value;
      continue;
    }
    if (!key) continue;
    let value = nutrient.value;
    if (key === "vitaminD" && unit === "IU") value /= 40;
    if (key === "energy" && per100g.energy !== undefined && nutrient.nutrientNumber !== "208") continue;
    per100g[key] = value;
  }
  const kcal = foodEnergy({ ...per100g, energyKj }, raw.description);
  if (kcal !== undefined) per100g.energy = kcal;
  const servingGrams = raw.servingSizeUnit?.toLowerCase() === "g" && typeof raw.servingSize === "number" && raw.servingSize > 0
    ? raw.servingSize : 100;
  return {
    source: "usda", sourceId: String(raw.fdcId), ...(raw.gtinUpc ? { gtinUpc: raw.gtinUpc.replace(/\D/g, "") } : {}),
    name: raw.description.trim(), ...(raw.brandName?.trim() || raw.brandOwner?.trim() ? { brand: (raw.brandName ?? raw.brandOwner)!.trim() } : {}),
    servingGrams, servingLabel: raw.householdServingFullText?.trim() || `${servingGrams} g`, per100g,
    servings: [{ label: raw.householdServingFullText?.trim() || `${servingGrams} g`, grams: servingGrams }, { label: "100 g", grams: 100 }],
    sourceLicense: "public-domain",
  };
}

export async function searchUsda(submitted: SubmittedFood, options: ProviderOptions): Promise<SourceRecord[]> {
  const apiKey = options.readUsdaApiKey();
  if (!apiKey) throw new Error("usda_not_configured");
  const gtin = canonicalizeGtin(submitted.gtinUpc) ? submitted.gtinUpc!.replace(/\D/g, "") : "";
  const query = gtin || [submitted.brand, submitted.name].filter(Boolean).join(" ").trim();
  if (!query) return [];
  const key = `usda:${stableHash(`${gtin ? "gtin" : "name"}:${query.toLowerCase()}`)}`;
  return cached(options, key, async () => {
    const url = `${(options.usdaBaseUrl ?? "https://api.nal.usda.gov/fdc/v1").replace(/\/$/, "")}/foods/search`;
    const result = await requestJson<FdcSearch>(options, url, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, dataType: gtin ? ["Branded"] : ["Branded", "Foundation", "SR Legacy"], pageSize: 25, requireAllWords: !gtin && query.includes(" ") }),
    }, apiKey);
    if (!Array.isArray(result.foods)) throw new Error("usda_response_shape");
    return result.foods.map(mapUsdaRecord).filter((record): record is SourceRecord => record !== null);
  });
}
