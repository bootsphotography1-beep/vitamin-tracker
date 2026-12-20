/** Deterministic macro grounding helpers: USDA FoodData Central and Open Food
 *  Facts payloads in, per-100 g macros out. Pure, no network. */

export interface Macros {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

export type GroundingSource = "usda" | "openfoodfacts";
export type FdcDataType = "Foundation" | "SR Legacy" | "Branded" | "Survey (FNDDS)";

export interface GroundedFood {
  source: GroundingSource;
  /** "usda-<fdcId>" or "off-<barcode>". */
  id: string;
  fdcId?: number;
  barcode?: string;
  description: string;
  dataType?: FdcDataType;
  brand?: string;
  per100g: Macros;
}

export function scaleMacros(per100g: Macros, grams: number): Macros {
  const f = grams / 100;
  const round = (n: number) => Math.round(n * f * 10) / 10;
  return { kcal: Math.round(per100g.kcal * f), protein_g: round(per100g.protein_g), carbs_g: round(per100g.carbs_g), fat_g: round(per100g.fat_g) };
}

export function sumMacros(list: readonly Macros[]): Macros {
  return list.reduce<Macros>((acc, m) => ({
    kcal: acc.kcal + m.kcal,
    protein_g: Math.round((acc.protein_g + m.protein_g) * 10) / 10,
    carbs_g: Math.round((acc.carbs_g + m.carbs_g) * 10) / 10,
    fat_g: Math.round((acc.fat_g + m.fat_g) * 10) / 10,
  }), { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 });
}

/** Whole foods search Foundation and SR Legacy; packaged foods search Branded. */
export function fdcDataTypes(packaged: boolean): FdcDataType[] {
  // FNDDS is USDA's survey database of foods as eaten: sushi, pho, tarts, salads and other mixed dishes.
  return packaged ? ["Branded"] : ["Foundation", "SR Legacy", "Survey (FNDDS)"];
}

interface FdcNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  nutrientName?: string;
  value?: number;
  unitName?: string;
}

interface FdcFood {
  fdcId?: number;
  description?: string;
  dataType?: string;
  brandName?: string;
  brandOwner?: string;
  foodNutrients?: FdcNutrient[];
}

function nutrient(list: FdcNutrient[], ids: number[], numbers: string[]): number | null {
  for (const id of ids) {
    const hit = list.find((n) => n.nutrientId === id && typeof n.value === "number" && (n.unitName ?? "").toUpperCase() !== "KJ");
    if (hit && Number.isFinite(hit.value)) return hit.value!;
  }
  for (const num of numbers) {
    const hit = list.find((n) => n.nutrientNumber === num && typeof n.value === "number");
    if (hit && Number.isFinite(hit.value)) return hit.value!;
  }
  return null;
}

/** Per-100 g macros from an FDC search hit (search values are per 100 g for every data type). */
export function macrosFromFdc(food: FdcFood): Macros | null {
  const list = Array.isArray(food.foodNutrients) ? food.foodNutrients : [];
  const kcal = nutrient(list, [1008, 2047, 2048], ["208", "957", "958"]);
  const protein = nutrient(list, [1003], ["203"]);
  const fat = nutrient(list, [1004], ["204"]);
  const carbs = nutrient(list, [1005], ["205"]);
  if (kcal == null || protein == null || fat == null || carbs == null) return null;
  if (kcal < 0 || kcal > 902 || protein < 0 || fat < 0 || carbs < 0 || protein + fat + carbs > 101) return null;
  return { kcal: Math.round(kcal), protein_g: protein, carbs_g: carbs, fat_g: fat };
}

const STOP = new Set(["and", "with", "or", "the", "a", "of", "in", "raw", "cooked", "fresh", "plain", "nfs", "ns", "type", "all", "types"]);

/** Singular stem, so "tomato" meets "Tomatoes" and "berry" meets "berries". */
function stem(word: string): string {
  if (word.length <= 3) return word;
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(oes|ches|shes|sses|xes)$/.test(word)) return word.slice(0, -2);
  if (/[^s]s$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Menu words USDA files under another name. */
const SYNONYMS: Record<string, string> = {
  nigiri: "sushi", maki: "sushi", uramaki: "sushi", temaki: "sushi", ahi: "tuna", hamachi: "yellowtail", unagi: "eel",
  beetroot: "beet", scallion: "onion", courgette: "zucchini", aubergine: "eggplant", prawn: "shrimp", mince: "ground",
  gyoza: "dumpling", potsticker: "dumpling", dumpling: "dumpling", mandu: "dumpling",
};

function tokens(text: string): string[] {
  // USDA's "skin eaten" / "skin not eaten" says how a portion was eaten, not that it is skin.
  const cleaned = text.toLowerCase().replace(/skin (not )?eaten|includes skin/g, " ").replace(/[^a-z0-9 ]+/g, " ");
  return cleaned.split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t)).map((t) => SYNONYMS[stem(t)] ?? stem(t));
}

/** Cooking and cutting words: they refine a match but never make one. */
const PREP = new Set([
  "grilled", "fried", "fry", "stir", "deep", "pan", "baked", "boiled", "steamed", "roasted", "sauteed", "braised", "broiled", "seared",
  "simmered", "poached", "toasted", "shredded", "sliced", "thinly", "chopped", "diced", "minced", "mashed", "pickled", "smoked",
]);

/** Forms that change a food's energy completely (fish oil, cherry juice, dry bouillon, zucchini muffin,
 *  eel vs eel sauce). A hit is only trusted when the query and the description agree on the form. */
const FORMS = new Set([
  "oil", "juice", "dressing", "cracker", "seed", "dry", "dried", "dehydrated", "powder", "skin", "feet",
  "bologna", "lunchmeat", "babyfood", "flour", "cereal", "candy", "condensed", "salad", "breakfast",
  "concentrate", "frozen", "unprepared", "mix", "bread", "breaded", "casserole", "muffin", "cake", "cookie", "pie", "pudding",
  "sauce", "soup",
]);

/** Query words that already name a form ("pho" is a soup). */
const FORM_ALIASES: Record<string, string[]> = {
  soup: ["broth", "pho", "stew", "ramen", "chowder", "bisque", "miso", "bouillon"],
  sauce: ["gravy", "mayonnaise", "ketchup", "salsa", "pesto", "aioli"],
};

function namesForm(words: readonly string[] | Set<string>, form: string): boolean {
  const list = [...words];
  return list.includes(form) || (FORM_ALIASES[form] ?? []).some((alias) => list.includes(alias));
}

/** Weighted token overlap between a query and an FDC description, 0..1. The food words must match;
 *  cooking words only refine, and a description in a different form (oil, juice, dry mix) is
 *  heavily penalised unless the query names that form. */
export function matchScore(query: string, description: string): number {
  const q = [...new Set(tokens(query))];
  if (!q.length) return 0;
  const d = new Set(tokens(description));
  const weight = (t: string) => (PREP.has(t) ? 0.3 : 1);
  const content = q.filter((t) => !PREP.has(t));
  // At least half of the food words must match ("noodles with chicken" is not "chicken wing").
  if (content.length && content.filter((t) => d.has(t)).length * 2 < content.length) return 0;
  const total = q.reduce((sum, t) => sum + weight(t), 0);
  const hits = q.filter((t) => d.has(t)).reduce((sum, t) => sum + weight(t), 0);
  const wrongForm = [...d].some((t) => FORMS.has(t) && !namesForm(q, t)) || q.some((t) => FORMS.has(t) && !namesForm(d, t));
  // Short, specific descriptions beat long composite ones.
  const brevity = 1 / (1 + Math.max(0, d.size - q.length) * 0.05);
  return (hits / total) * brevity * (wrongForm ? 0.25 : 1);
}

/** The best FDC hit that carries all four macros. */
export function pickFdcFood(query: string, foods: readonly FdcFood[]): GroundedFood | null {
  let chosen: { food: FdcFood; macros: Macros; score: number } | null = null;
  for (let rank = 0; rank < foods.length; rank += 1) {
    const food = foods[rank];
    const macros = macrosFromFdc(food);
    if (!macros || typeof food.fdcId !== "number" || !food.description) continue;
    // Preserve the API's relevance order as a tie-breaker.
    const score = matchScore(query, food.description) - rank * 0.01;
    if (!chosen || score > chosen.score) chosen = { food, macros, score };
  }
  if (!chosen || chosen.score < 0.3) return null;
  const dataType = chosen.food.dataType as FdcDataType | undefined;
  return {
    source: "usda",
    id: `usda-${chosen.food.fdcId}`,
    fdcId: chosen.food.fdcId,
    description: chosen.food.description!,
    ...(dataType ? { dataType } : {}),
    ...(chosen.food.brandName || chosen.food.brandOwner ? { brand: chosen.food.brandName ?? chosen.food.brandOwner } : {}),
    per100g: chosen.macros,
  };
}

interface OffProduct {
  code?: string;
  product_name?: string;
  brands?: string;
  nutriments?: Record<string, unknown>;
}

function num(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** Per-100 g macros from an Open Food Facts product. */
export function groundFromOff(product: OffProduct): GroundedFood | null {
  const n = product.nutriments ?? {};
  let kcal = num(n["energy-kcal_100g"]);
  const kj = num(n["energy-kj_100g"]) ?? num(n["energy_100g"]);
  if (kcal == null && kj != null) kcal = kj / 4.184;
  const protein = num(n["proteins_100g"]);
  const carbs = num(n["carbohydrates_100g"]);
  const fat = num(n["fat_100g"]);
  if (kcal == null || protein == null || carbs == null || fat == null || !product.code || !product.product_name) return null;
  if (kcal < 0 || kcal > 902 || protein + carbs + fat > 101) return null;
  return {
    source: "openfoodfacts",
    id: `off-${product.code}`,
    barcode: product.code,
    description: product.product_name.slice(0, 120),
    ...(product.brands ? { brand: product.brands.split(",")[0].trim().slice(0, 60) } : {}),
    per100g: { kcal: Math.round(kcal), protein_g: protein, carbs_g: carbs, fat_g: fat },
  };
}

/** A normalized cache key: lowercase, single spaces, no user identifiers. */
export function lookupKey(kind: string, query: string): string {
  return `${kind}:${query.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100)}`;
}
