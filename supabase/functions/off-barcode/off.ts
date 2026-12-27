import { MAX_KCAL_PER_100G_ONLINE } from "../_shared/energyPlausibility.ts";
import { fillFoodEnergy } from "../_shared/foodEnergy.ts";
import { normalizeCode } from "../_shared/gtin.ts";

export type LabelRegion = "US" | "CA" | "EU" | "AU";
export interface OffItem {
  dataset: "openfoodfacts";
  sourceLicense: "ODbL-1.0";
  gtinUpc: string;
  name: string;
  brand?: string;
  ingredients?: string;
  labelRegion?: LabelRegion;
  supplement?: boolean;
  dose?: { label: string; values: Record<string, number> };
  servingSize?: number;
  servingSizeUnit?: "g" | "ml";
  servingText?: string;
  per100g: Record<string, number>;
}

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 180) => typeof v === "string" ? v.replaceAll("\0", "").trim().slice(0, max) || undefined : undefined;
function number(v: unknown) {
  if (typeof v === "string" && /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim())) v = Number(v);
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
}

/** Validate each source before selecting it. OFF sometimes has impossible kcal
 * alongside correct kJ. Generic normalized energy_100g and energy_serving are kJ. */
export function offEnergy(n: Record<string, unknown>, size?: number): number | undefined {
  // When a bad kcal unit also produced a bad kJ field, reject gross
  // contradictions before persisting them (e.g. 454 kcal for 6 g of fibre).
  const protein = number(n.proteins_100g);
  const fat = number(n.fat_100g);
  const carbs = number(n.carbohydrates_100g);
  const invalidKcal = (number(n["energy-kcal_100g"]) ?? 0) > MAX_KCAL_PER_100G_ONLINE;
  function usable(kcal: number) {
    if (kcal > MAX_KCAL_PER_100G_ONLINE) return false;
    if (!invalidKcal || protein == null || fat == null || carbs == null) return true;
    const gross = 4 * (protein + carbs) + 9 * fat;
    return kcal <= gross * 1.6 + 60 && kcal >= (4 * protein + 9 * fat) * 0.65;
  }
  for (const field of ["energy-kcal", "energy-kj", "energy"]) {
    const divisor = field === "energy-kcal" ? 1 : 4.184;
    const value = number(n[field + "_100g"]);
    if (value !== undefined && usable(value / divisor)) return value / divisor;
    const serving = number(n[field + "_serving"]);
    if (size && Number.isFinite(size) && size > 0 && serving !== undefined) {
      const scaled = serving * 100 / size / divisor;
      if (usable(scaled)) return scaled;
    }
  }
  return undefined;
}

const european = new Set("united-kingdom ireland france germany italy spain portugal netherlands belgium luxembourg austria switzerland denmark sweden finland norway poland czech-republic slovakia slovenia greece croatia hungary romania bulgaria malta cyprus latvia lithuania estonia european-union".split(" "));
function market(tags: unknown): LabelRegion | undefined {
  if (!Array.isArray(tags)) return;
  const regions = new Set<LabelRegion>();
  for (const tag of tags) {
    if (tag === "en:canada") regions.add("CA");
    else if (tag === "en:united-states") regions.add("US");
    else if (tag === "en:australia" || tag === "en:new-zealand") regions.add("AU");
    else if (typeof tag === "string" && european.has(tag.replace(/^en:/, ""))) regions.add("EU");
  }
  // A list of markets is not proof of which panel is printed on an import.
  return regions.size === 1 ? [...regions][0] : undefined;
}

// OFF *_100g and *_serving mass values are in grams regardless of the original
// label unit. Never apply *_unit to them a second time. Mike's units are fixed.
export const massFields: Record<string, [string, number]> = {
  proteins: ["protein", 1], carbohydrates: ["carbohydrates", 1], fat: ["totalFat", 1],
  fiber: ["fiber", 1], sugars: ["sugar", 1], "saturated-fat": ["saturatedFat", 1],
  "trans-fat": ["transFat", 1], "monounsaturated-fat": ["monounsaturatedFat", 1],
  "polyunsaturated-fat": ["polyunsaturatedFat", 1], cholesterol: ["cholesterol", 1000],
  sodium: ["sodium", 1000], calcium: ["calcium", 1000], iron: ["iron", 1000],
  potassium: ["potassium", 1000], phosphorus: ["phosphorus", 1000], magnesium: ["magnesium", 1000],
  zinc: ["zinc", 1000], copper: ["copper", 1000], manganese: ["manganese", 1000],
  chloride: ["chloride", 1000], fluoride: ["fluoride", 1000], choline: ["choline", 1000],
  selenium: ["selenium", 1e6], iodine: ["iodine", 1e6], chromium: ["chromium", 1e6],
  molybdenum: ["molybdenum", 1e6], biotin: ["biotin", 1e6],
  "vitamin-c": ["vitaminC", 1000], "vitamin-d": ["vitaminD", 1e6],
  "vitamin-e": ["vitaminE", 1000], "vitamin-k": ["vitaminK", 1e6],
  "vitamin-b1": ["thiamin", 1000], "vitamin-b2": ["riboflavin", 1000],
  "vitamin-pp": ["niacin", 1000], "vitamin-b6": ["vitaminB6", 1000],
  "vitamin-b12": ["vitaminB12", 1e6], "pantothenic-acid": ["pantothenicAcid", 1000],
  "vitamin-a-rae": ["vitaminA", 1e6], "folate-dfe": ["folateDfe", 1e6],
};
const massEntries = Object.entries(massFields);

/** One mapper for the public product API, native lookup and the worldwide export. */
export function mapOffProduct(raw: unknown, gtin14: string): OffItem | null {
  if (!record(raw) || !record(raw.nutriments)) return null;
  const code = normalizeCode(raw.code);
  if (!code.ok || /^0+$/.test(code.original) || code.gtin14 !== gtin14) return null;
  const name = text(raw.product_name) ?? text(raw.product_name_en) ?? text(raw.product_name_fr) ?? text(raw.generic_name);
  if (!name) return null;
  const n = raw.nutriments;
  const region = market(raw.countries_tags);
  const supplement = (Array.isArray(raw.categories_tags) && raw.categories_tags.some((t) =>
    typeof t === "string" && /supplements?|multivitamins?|^en:vitamins$/.test(t)))
    || /\b(?:capsules?|tablets?|softgels?|multivitamins?|vitamin [a-ek]\d*|supplements?)\b/i.test(name);
  const servingText = text(raw.serving_size);
  const metric = servingText?.match(/(?:^|[\s(])(\d+(?:[.,]\d+)?)\s*(g|ml|kg|l|mg)\b/i);
  const unit = metric?.[2].toLowerCase() ?? text(raw.serving_quantity_unit)?.toLowerCase() ?? "g";
  const qty = metric ? number(metric[1].replace(",", ".")) : number(raw.serving_quantity);
  const weight = qty && /^(g|ml|kg|l|mg)$/.test(unit) ? qty * (unit === "kg" || unit === "l" ? 1000 : unit === "mg" ? 0.001 : 1) : undefined;
  const countOnly = supplement && !metric && (!raw.serving_quantity_unit ||
    /capsules?|softgels?|tablets?|gummies|drops?/i.test(servingText ?? ""));
  const size = !countOnly && weight && weight <= 5000 ? weight : undefined;
  const doseValues: Record<string, number> = {};
  if (supplement && !size) {
    for (const [field, [key, factor]] of massEntries) {
      const value = number(n[field + "_serving"]);
      if (value !== undefined && value <= 100) doseValues[key] = Number((value * factor).toPrecision(8));
    }
    const iu = number(n["vitamin-d_value"]);
    if (doseValues.vitaminD === undefined && iu !== undefined && /^(iu|ui)$/i.test(text(n["vitamin-d_unit"]) ?? "") && raw.nutrition_data_per === "serving") {
      doseValues.vitaminD = iu / 40;
    }
  }
  const dose = Object.values(doseValues).some(v => v > 0) ? { label: servingText ?? "1 serving", values: doseValues } : undefined;
  const per100g: Record<string, number> = {};
  function read(key: string) {
    const v = number(n[key + "_100g"]);
    if (v !== undefined || !size) return v;
    const serving = number(n[key + "_serving"]);
    return serving === undefined ? undefined : serving * 100 / size;
  }
  function add(key: string, v: number | undefined, factor = 1) {
    if (v === undefined || !Number.isFinite(v) || v > (key === "energy" ? MAX_KCAL_PER_100G_ONLINE : 100)) return;
    per100g[key] = Number((v * factor).toPrecision(8));
  }
  add("energy", offEnergy(n, size));
  add("polyols", read("polyols"));
  for (const [field, [key, factor]] of massEntries) add(key, read(field), factor);
  if (per100g.sodium === undefined) add("sodium", read("salt"), 400);
  // A raw, unnormalised vitamin D value may be expressed in IU. A/E need
  // form-specific conversions and must never inherit vitamin D's factor.
  if (per100g.vitaminD === undefined && /^(iu|ui)$/i.test(text(n["vitamin-d_unit"]) ?? "")) {
    const iu = number(n["vitamin-d_value"]);
    if (iu !== undefined && (raw.nutrition_data_per === "100g" || (raw.nutrition_data_per === "serving" && size))) {
      add("vitaminD", iu / 40e6 * (raw.nutrition_data_per === "serving" ? 100 / size! : 1), 1e6);
    }
  }
  if ((region === "EU" || region === "AU") && per100g.carbohydrates !== undefined && per100g.fiber !== undefined) {
    per100g.carbohydrates = Number((per100g.carbohydrates + per100g.fiber).toPrecision(8));
  }
  fillFoodEnergy(per100g, name, text(raw.ingredients_text, 2000));
  if (![per100g.energy, per100g.protein, per100g.totalFat, per100g.carbohydrates].some(v => v !== undefined)
      && !dose && !(supplement && Object.values(per100g).some(v => v > 0))) return null;
  return {
    dataset: "openfoodfacts", sourceLicense: "ODbL-1.0", gtinUpc: code.original, name, per100g,
    brand: text(raw.brands)?.split(",")[0].trim(), ingredients: text(raw.ingredients_text, 2000),
    labelRegion: region, dose, ...(supplement ? { supplement: true } : {}),
    ...(size ? { servingSize: size, servingSizeUnit: unit.endsWith("l") ? "ml" : "g", servingText } : !supplement && servingText && /cups?\b/i.test(servingText) ? { servingText } : {}),
  };
}
