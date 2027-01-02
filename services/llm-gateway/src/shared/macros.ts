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
  /** Set when per100g was scaled from the USDA record (see SUSHI_LABEL_FACTOR). */
  calibration?: number;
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

const STOP = new Set(["and", "with", "or", "the", "a", "of", "in", "raw", "cooked", "fresh", "plain", "nfs", "ns", "type", "all", "types",
  "as", "ingredient", "regular", "fully", "fillet", "filet"]);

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
  udon: "noodle", soba: "noodle", yakisoba: "noodle", burrata: "mozzarella", bulgogi: "beef", galbi: "beef", kalbi: "beef",
};

/** USDA files stir-fries as "Tofu and vegetables including carrots, broccoli, and/or dark-green leafy;
 *  no potatoes, with soy-based sauce". Read that tail as what it is, so "sauce" and "no potatoes" don't
 *  count against the dish. */
function dishText(text: string): string {
  return text.toLowerCase().replace(/,? (?:in|ex)cluding carrots, broccoli,? +and(?:\/or)? dark-green leafy; no potatoes,? (?:with )?soy-base?d? sauce/g, " stir fry");
}

function menuText(text: string): string {
  // USDA's "skin eaten" / "skin not eaten" says how a portion was eaten, not that it is skin.
  // "Cooked, dry heat" is a cooking method, not a dry form.
  return dishText(text).replace(/skin (not )?eaten|includes skin|dry heat/g, " ")
    // Menu sauces USDA files under another name.
    .replace(/\b(eel|unagi) sauce\b/g, "teriyaki sauce").replace(/\bspicy (mayo|mayonnaise)\b/g, "mayonnaise")
    .replace(/\b(cherry|grape|plum|roma) tomato(es)?\b|\btomato(es)? (cherry|grape|plum|roma)\b/g, "tomatoes")
    .replace(/\bponzu( sauce)?\b/g, "soy sauce").replace(/\byaki\b/g, " ").replace(/\b(chili|chile|chilli) oil\b/g, "vegetable oil")
    // USDA files spring rolls as egg rolls; one with no meat named is the meatless kind.
    .replace(/\b(?:dessert|sweet|banana|chocolate) (?=spring roll)/g, "").replace(/\bspring rolls?\b/g, (_m, _at: number, all: string) => /\b(pork|chicken|beef|shrimp|turkey|meat)\b/.test(all) ? "egg roll" : "egg roll meatless")
    // One word, so an egg roll never matches "Rolls, dinner, egg"; a bare burger is a hamburger.
    .replace(/\begg rolls?\b/g, "eggroll").replace(/\bburgers?\b/g, "hamburger").replace(/\bblack coffee\b/g, "coffee brewed")
    .replace(/\bice creams?\b/g, "icecream")
    .replace(/[^a-z0-9 ]+/g, " ");
}

function tokens(text: string): string[] {
  return menuText(text).split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t)).map((t) => SYNONYMS[stem(t)] ?? stem(t));
}

/** Cooking and cutting words: they refine a match but never make one. */
const PREP = new Set([
  "grilled", "fried", "fry", "stir", "deep", "pan", "baked", "boiled", "steamed", "roasted", "sauteed", "braised", "broiled", "seared",
  "simmered", "poached", "toasted", "shredded", "sliced", "thinly", "chopped", "diced", "minced", "mashed", "pickled", "smoked",
]);

/** Forms that change a food's energy completely (fish oil, cherry juice, dry bouillon, zucchini muffin,
 *  eel vs eel sauce). A hit is only trusted when the query and the description agree on the form. */
const FORMS = new Set([
  "oil", "juice", "butter", "dressing", "cracker", "seed", "dry", "dried", "dehydrated", "powder", "skin", "feet",
  "bologna", "lunchmeat", "babyfood", "flour", "cereal", "candy", "condensed", "salad", "breakfast",
  "concentrate", "frozen", "unprepared", "mix", "bread", "breaded", "casserole", "muffin", "cake", "cookie", "pie", "pudding",
  "sauce", "soup", "chip",
  // "Tofu yogurt" is not tofu, and "Ice cream, strawberry" is not strawberries.
  "yogurt", "icecream",
]);

/** Query words that already name a form ("pho" is a soup). */
const FORM_ALIASES: Record<string, string[]> = {
  soup: ["broth", "pho", "stew", "ramen", "chowder", "bisque", "miso", "bouillon"],
  sauce: ["gravy", "mayonnaise", "ketchup", "salsa", "pesto", "aioli"],
  salad: ["green", "lettuce", "slaw", "coleslaw"],
  yogurt: ["parfait", "raita", "tzatziki", "lassi"],
  icecream: ["gelato", "sorbet", "sundae", "popsicle"],
};

/** Words that mark a special variant of a food (glutinous rice, broccoli raab, canned mushrooms,
 *  sweet potato tots, sandwich steak). Fine when the query asks for them, a weak match otherwise. */
const VARIANTS = new Set([
  "glutinous", "raab", "canned", "stuffed", "sandwich", "tots", "nuggets", "sticks", "processed", "imitation", "patty", "unheated",
  "candied", "paste", "school", "babyfood", "pickled", "glazed", "creamed", "roll", "luncheon", "deli", "free", "oven", "canadian", "burgundy", "stew", "ground", "giblets", "capons", "dessert", "mexican", "blood", "topping", "chinese", "souffle",
].map(stem));

const COOKED_QUERY = /\b(cooked|grilled|fried|baked|boiled|steamed|roasted|sauteed|braised|broiled|seared|poached|toasted|smoked)\b/;

/** The food words of a query in USDA's own names and without cooking words, for a second USDA
 *  search when the first one missed ("broccoli steamed" brings back steamed fish, "burrata" is
 *  filed as mozzarella). */
export function foodWords(query: string): string {
  return menuText(query).split(/\s+/)
    .filter((t) => t && !PREP.has(t) && !STOP.has(t)).map((t) => SYNONYMS[stem(t)] ?? t).join(" ");
}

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
  const matched = content.filter((t) => d.has(t)).length;
  if (content.length && matched * 2 < content.length) return 0;
  // A partial match must not bring in another food: "chocolate tart" may take "Tart, all types",
  // but "caprese salad" never takes "Beef salad".
  const strayFood = matched < content.length && [...d].some((t) => !PREP.has(t) && !q.includes(t));
  const total = q.reduce((sum, t) => sum + weight(t), 0);
  const hits = q.filter((t) => d.has(t)).reduce((sum, t) => sum + weight(t), 0);
  const wrongForm = [...d].some((t) => FORMS.has(t) && !namesForm(q, t)) || q.some((t) => FORMS.has(t) && !namesForm(d, t));
  const variant = [...d].some((t) => VARIANTS.has(t) && !q.includes(t))
    // Plain "yogurt" is dairy yogurt.
    || (d.has("yogurt") && d.has("tofu") && !q.includes("tofu"));

  const lowerQuery = query.toLowerCase(), lowerDescription = dishText(description);
  // A raw record is a fair stand-in for a cooked vegetable; a fried one is not.
  const rawForCooked = COOKED_QUERY.test(lowerQuery) && /\braw\b/.test(lowerDescription) && !/\braw\b/.test(lowerQuery);
  const wrongFrying = (/\bfried\b/.test(lowerQuery) && /\bnot fried\b/.test(lowerDescription))
    // Frying adds a lot of fat: steamed broccoli is not "Fried broccoli".
    || (/\bfried\b/.test(lowerDescription) && !/\bnot fried\b/.test(lowerDescription) && !/\bfr(ied|y)\b/.test(lowerQuery));
  // "Soup, pho, no meat" and "Egg roll, meatless" only when the query asks for no meat.
  // "Pizza, no cheese" and "Veggie burger" likewise only when the query leaves the food out too.
  const meatless = /\b(no meat|meatless|without meat|vegetarian|veggie|vegan)\b/;
  const leftOut = /\b(no|without) (?!added|fat|salt|sugar|sodium)[a-z]/;
  // Cooking fat is asked about separately, so take the record without it unless the query names a fat.
  const fatAdded = /\b(fat added|ns as to fat|with added fat)\b/.test(lowerDescription) && !/\b(fat|oil|butter|fried|fry)\b/.test(lowerQuery);
  const lessThanAsked = (meatless.test(lowerDescription) && !meatless.test(lowerQuery)) || (leftOut.test(lowerDescription) && !leftOut.test(lowerQuery));
  // "Beef, bacon" and "Turkey bacon" are not plain bacon: an animal the query didn't name.
  const species = /\b(beef|pork|turkey|chicken|lamb|veal|goat|bison|venison|duck)\b/;
  const otherAnimal = species.test(lowerDescription) && !species.test(lowerQuery);
  // A mixed dish ("Beef and broccoli") is not the plain food the query named.
  // A stir-fry is a mixed dish by name, so "tofu stir fry" may take "Tofu and vegetables ... soy-based sauce",
  // but only when the query names its main food: "vegetable stir fry" is not shrimp.
  const composite = /\b(and|with)\b/.test(lowerDescription) && !/\b(and|with)\b/.test(lowerQuery)
    && !(/\bstir fry$/.test(lowerDescription) && /\bstir[- ]fry\b/.test(lowerQuery) && q.includes(tokens(description)[0]));
  // Chain-restaurant records ("APPLEBEE'S, mozzarella sticks") only when the query names the chain.
  // Chains appear as an upper-case prefix ("PIZZA HUT 12\" Cheese Pizza,", "McDONALD'S,") or a title-case
  // parenthesis ("Cheeseburger (Burger King)").
  const prefix: string[] = [];
  for (const word of description.split(/[\s,]+/)) { if (/[A-Z].*[A-Z]/.test(word) && !/[a-z]{2}/.test(word)) prefix.push(word); else break; }
  const chainName = (prefix.length ? prefix.join(" ") : /\(([A-Z][a-z']+(?: [A-Z][a-z']+)*)\)/.exec(description)?.[1])?.toLowerCase().replace(/'s\b/g, "");
  const otherChain = !!chainName && !lowerQuery.replace(/'s\b/g, "").includes(chainName);
  // Short, specific descriptions beat long composite ones.
  const brevity = 1 / (1 + Math.max(0, d.size - q.length) * 0.05);
  return (hits / total) * brevity * (wrongForm ? 0.25 : 1) * (variant ? 0.5 : 1) * (rawForCooked ? 0.7 : 1) * (wrongFrying ? 0.4 : 1) * (composite ? 0.6 : 1) * (strayFood ? 0.5 : 1) * (otherChain ? 0.4 : 1) * (lessThanAsked ? 0.5 : 1) * (otherAnimal ? 0.7 : 1) * (fatAdded ? 0.7 : 1);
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
  return calibrateSushi({
    source: "usda",
    id: `usda-${chosen.food.fdcId}`,
    fdcId: chosen.food.fdcId,
    description: chosen.food.description!,
    ...(dataType ? { dataType } : {}),
    ...(chosen.food.brandName || chosen.food.brandOwner ? { brand: chosen.food.brandName ?? chosen.food.brandOwner } : {}),
    per100g: chosen.macros,
  });
}

/** USDA's survey (FNDDS) sushi records follow a lean home recipe, about 103 kcal per 100 g. USDA's own
 *  label data for packaged sushi (310 Branded products, Dec 2026: nigiri 153, California 150, tuna 147,
 *  salmon 164) has a median of 155: sushi rice is seasoned with sugar, and rolls carry mayo, avocado and
 *  tempura. So survey sushi records are scaled to the labels, every macro alike. */
export const SUSHI_LABEL_FACTOR = 1.5;

export function calibrateSushi(food: GroundedFood): GroundedFood {
  if (food.source !== "usda" || food.dataType !== "Survey (FNDDS)" || !/^sushi\b/i.test(food.description)) return food;
  const scale = (n: number) => Math.round(n * SUSHI_LABEL_FACTOR * 10) / 10;
  const { kcal, protein_g, carbs_g, fat_g } = food.per100g;
  return { ...food, per100g: { kcal: scale(kcal), protein_g: scale(protein_g), carbs_g: scale(carbs_g), fat_g: scale(fat_g) }, calibration: SUSHI_LABEL_FACTOR };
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
