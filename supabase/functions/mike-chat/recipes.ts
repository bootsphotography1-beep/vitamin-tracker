/** Real online recipes for Mike.
 *
 *  1. Gemini, with Google Search, proposes recipe pages for the request.
 *  2. The server fetches each page and reads the schema.org Recipe data the
 *     page itself publishes: rating, ingredients, steps and nutrition.
 *  3. Recipes with publisher ratings are ranked ahead of unrated pages.
 *  4. Nutrition is the page's own per-serving numbers. When a page publishes
 *     none, Gemini converts the ingredient lines to grams and the app
 *     calculates nutrition from USDA data — labelled as calculated.
 *  Gemini never writes a nutrition number or a rating. */

import { callGemini, firstJsonObject, type FetchLike, type GeminiCall } from "./gemini.ts";

const MAX_CANDIDATE_URLS = 10;
const MAX_RECIPES = 10;
const PAGE_TIMEOUT_MS = 6_000;
const MAX_PAGE_BYTES = 2.5 * 1024 * 1024;
const MAX_REDIRECTS = 4;

export interface RecipeRequest {
  query: string;
  mealSlot: string;
  diet: string;
  exclusions: string[];
  /** Food words the person liked, didn't like, and recipes they already saw. */
  likes: string[];
  dislikes: string[];
  avoidTitles: string[];
  withCoverage?: boolean;
}

export interface PublishedNutrition {
  calories: number;
  proteinGrams: number;
  carbGrams: number;
  fatGrams: number;
  fiberGrams?: number;
  sugarGrams?: number;
  sodiumMg?: number;
}

export interface IngredientGrams {
  food: string;
  grams: number;
}

export interface VerifiedRecipe {
  id: string;
  title: string;
  url: string;
  sourceName: string;
  image?: string;
  servings?: number;
  category?: string;
  cuisine?: string;
  prepMinutes?: number;
  ingredients: string[];
  steps: string[];
  rating?: number;
  ratingCount?: number;
  /** "published": per-serving numbers from the page. "calculate": the app
   *  computes nutrition from `ingredientGrams` with USDA data. */
  nutritionBasis: "published" | "calculate";
  nutrition?: PublishedNutrition;
  ingredientGrams?: IngredientGrams[];
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function normalizeRecipeRequest(record: Record<string, unknown>): RecipeRequest | { error: string } {
  const query = cleanText(record.query ?? record.prompt, 400);
  if (!query) return { error: "Say what kind of recipe you want." };
  const list = (value: unknown, max: number, chars: number) =>
    Array.isArray(value)
      ? value.map((x) => cleanText(x, chars)).filter(Boolean).slice(0, max)
      : [];
  return {
    query,
    mealSlot: cleanText(record.mealSlot, 20),
    diet: cleanText(record.diet, 40),
    exclusions: list(record.exclusions, 20, 40),
    likes: list(record.likes, 8, 30),
    dislikes: list(record.dislikes, 8, 30),
    avoidTitles: list(record.avoidTitles, 12, 80),
    withCoverage: record.withCoverage === true,
  };
}

/* ---------- URL safety (the server fetches pages Gemini suggested) ---------- */

export function safeRecipeUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.port && url.port !== "443") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") return null;
  if (/^[\d.]+$/.test(host) || host.includes(":") || host.startsWith("[")) return null; // IP literals
  return url;
}

async function readCappedText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    out += decoder.decode(value, { stream: true });
    if (size > limit) {
      await reader.cancel();
      break; // JSON-LD sits in <head>; a truncated tail is fine
    }
  }
  return out + decoder.decode();
}

/** Fetch a page, following up to four redirects, each re-checked. */
export async function fetchRecipePage(fetchImpl: FetchLike, raw: string): Promise<{ url: string; html: string } | null> {
  let current = safeRecipeUrl(raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    for (let hop = 0; current && hop <= MAX_REDIRECTS; hop++) {
      const response = await fetchImpl(current.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: "text/html,application/xhtml+xml", "user-agent": "MikeRecipeReader/1.0" },
      });
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get("location");
        current = next ? safeRecipeUrl(new URL(next, current).toString()) : null;
        continue;
      }
      if (!response.ok) return null;
      const type = response.headers.get("content-type") ?? "";
      if (type && !type.includes("html")) return null;
      return { url: current.toString(), html: await readCappedText(response, MAX_PAGE_BYTES) };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- schema.org Recipe extraction ---------- */

function isRecipeNode(node: unknown): node is Record<string, unknown> {
  if (!node || typeof node !== "object") return false;
  const type = (node as { "@type"?: unknown })["@type"];
  return type === "Recipe" || (Array.isArray(type) && type.includes("Recipe"));
}

function collectRecipeNodes(value: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 5 || !value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectRecipeNodes(item, out, depth + 1);
    return;
  }
  if (isRecipeNode(value)) out.push(value);
  const graph = (value as { "@graph"?: unknown })["@graph"];
  if (graph) collectRecipeNodes(graph, out, depth + 1);
  const main = (value as { mainEntity?: unknown }).mainEntity;
  if (main) collectRecipeNodes(main, out, depth + 1);
}

export function extractRecipeNodes(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const pattern = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(pattern)) {
    try {
      collectRecipeNodes(JSON.parse(match[1].trim()), out);
    } catch {
      // A broken block on the page is skipped, never guessed at.
    }
  }
  return out;
}

/** "350 calories", "350 kcal", "12 g", "12.5g", "410 mg" → the number. */
export function nutrientAmount(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  const match = normalized.match(/^\s*(\d+(?:\.\d+)?)/);
  if (!match) return undefined;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? amount : undefined;
}

function milligrams(value: unknown): number | undefined {
  const amount = nutrientAmount(value);
  if (amount == null || typeof value !== "string") return amount;
  return /\bg\b|\dg\b/i.test(value) && !/mg/i.test(value) ? amount * 1000 : amount;
}

export function publishedNutrition(node: Record<string, unknown>): PublishedNutrition | undefined {
  const nutrition = node.nutrition as Record<string, unknown> | undefined;
  if (!nutrition || typeof nutrition !== "object") return undefined;
  if (/^(?:per\s+)?100\s*g(?:rams?)?\b/i.test(String(nutrition.servingSize ?? "").trim())) return undefined;
  const rawCalories = nutrition.calories;
  if (typeof rawCalories === "string" && /kj\b/i.test(rawCalories)) return undefined;
  const calories = nutrientAmount(rawCalories);
  const proteinGrams = nutrientAmount(nutrition.proteinContent);
  const carbGrams = nutrientAmount(nutrition.carbohydrateContent);
  const fatGrams = nutrientAmount(nutrition.fatContent);
  if (calories == null || proteinGrams == null || carbGrams == null || fatGrams == null) return undefined;
  if (calories <= 0 || calories > 3000) return undefined;
  const out: PublishedNutrition = { calories, proteinGrams, carbGrams, fatGrams };
  const fiber = nutrientAmount(nutrition.fiberContent);
  const sugar = nutrientAmount(nutrition.sugarContent);
  const sodium = milligrams(nutrition.sodiumContent);
  if (fiber != null) out.fiberGrams = fiber;
  if (sugar != null) out.sugarGrams = sugar;
  if (sodium != null) out.sodiumMg = sodium;
  return out;
}

export function ratingOf(node: Record<string, unknown>): { rating: number; count: number } | null {
  const aggregate = node.aggregateRating as Record<string, unknown> | undefined;
  if (!aggregate || typeof aggregate !== "object") return null;
  const value = nutrientAmount(aggregate.ratingValue);
  const count = nutrientAmount(aggregate.ratingCount) ?? nutrientAmount(aggregate.reviewCount);
  const best = nutrientAmount(aggregate.bestRating) ?? 5;
  if (value == null || count == null || best <= 0) return null;
  return { rating: Math.round((value / best) * 5 * 100) / 100, count: Math.round(count) };
}

function servingsOf(value: unknown): number | undefined {
  const first = Array.isArray(value) ? value.find((item) => /^\d+(?:\s+servings?)?$/i.test(String(item))) ?? value[0] : value;
  if (typeof first === "string" && /\b(?:cups?|grams?|ounces?|loaves?)\b/i.test(first)) return undefined;
  const amount = nutrientAmount(first);
  return amount && amount >= 1 && amount <= 50 ? amount : undefined;
}

function imageOf(value: unknown): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  const url = typeof first === "string" ? first : (first as { url?: unknown })?.url;
  return typeof url === "string" && url.startsWith("https://") ? url : undefined;
}

/** "PT1H15M" → 75. */
export function isoMinutes(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = value.match(/^P(?:\d+D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
  if (!match) return undefined;
  const minutes = Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
  return minutes > 0 && minutes < 24 * 60 ? minutes : undefined;
}

function stepsOf(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 3 || out.length >= 30) return out;
  if (typeof value === "string") {
    for (const line of value.split(/\n+/)) {
      const text = cleanText(line, 400);
      if (text) out.push(text);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) stepsOf(item, out, depth + 1);
  } else if (value && typeof value === "object") {
    const node = value as Record<string, unknown>;
    if (node.itemListElement) stepsOf(node.itemListElement, out, depth + 1);
    else {
      const text = cleanText(node.text ?? node.name, 400);
      if (text) out.push(text);
    }
  }
  return out.slice(0, 30);
}

function hashId(input: string): string {
  let hash = 5381;
  for (let i = 0; i < input.length; i++) hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/** A page’s recipe, or null when the page does not publish usable ingredients. */
export function toVerifiedRecipe(node: Record<string, unknown>, pageUrl: string): VerifiedRecipe | null {
  const rating = ratingOf(node);
  const title = cleanText(node.name, 120);
  const ingredients = (Array.isArray(node.recipeIngredient) ? node.recipeIngredient : [])
    .map((line) => cleanText(line, 160))
    .filter(Boolean)
    .slice(0, 40);
  if (!title || ingredients.length === 0) return null;
  const host = new URL(pageUrl).hostname.replace(/^www\./, "");
  const nutrition = publishedNutrition(node);
  const tags = (value: unknown) => cleanText(Array.isArray(value) ? value.join(", ") : value, 100) || undefined;
  const recipe: VerifiedRecipe = {
    id: `web-${hashId(pageUrl)}`,
    title,
    url: pageUrl,
    sourceName: host,
    servings: servingsOf(node.recipeYield),
    category: tags(node.recipeCategory),
    cuisine: tags(node.recipeCuisine),
    ingredients,
    steps: stepsOf(node.recipeInstructions),
    ...(rating ? { rating: rating.rating, ratingCount: rating.count } : {}),
    nutritionBasis: nutrition ? "published" : "calculate",
  };
  const image = imageOf(node.image);
  if (image) recipe.image = image;
  const minutes = isoMinutes(node.totalTime) ?? ((isoMinutes(node.prepTime) ?? 0) + (isoMinutes(node.cookTime) ?? 0));
  if (minutes) recipe.prepMinutes = minutes;
  if (nutrition) recipe.nutrition = nutrition;
  return recipe;
}

/* ---------- Gemini steps ---------- */

export const DISCOVERY_SYSTEM_PROMPT = [
  "You find real, popular recipe pages on the web for a nutrition app.",
  "Use Google Search. Prefer well-known recipe sites whose pages show star ratings and nutrition facts.",
  "Match the requested meal, ingredients, and calories per serving. For a request around a calorie target, search within 10% of it.",
  "Try multiple searches for high or unusual calorie targets. Prefer a page with the matching serving calories in its published nutrition.",
  "Respect the diet and the foods to avoid. Lean toward what they enjoy, away from what they don't, and give fresh recipes rather than ones already shown.",
  'Reply with one JSON object and nothing else: {"urls": ["https://...", ...]} — up to 8 direct recipe page URLs, no search or category pages.',
].join("\n");

export function buildDiscoveryPrompt(request: RecipeRequest): string {
  const lines = [`Find recipes for: ${request.query}`];
  if (request.mealSlot) lines.push(`Meal: ${request.mealSlot}`);
  if (request.diet && request.diet !== "none") lines.push(`Diet: ${request.diet}`);
  if (request.exclusions.length) lines.push(`Must not contain: ${request.exclusions.join(", ")}`);
  if (request.likes.length) lines.push(`They enjoy: ${request.likes.join(", ")}`);
  if (request.dislikes.length) lines.push(`They don't enjoy (avoid): ${request.dislikes.join(", ")}`);
  if (request.avoidTitles.length) lines.push(`Already shown, pick different recipes: ${request.avoidTitles.join("; ")}`);
  return lines.join("\n");
}

export function discoveryUrls(text: string, sources: string[]): string[] {
  const listed = (firstJsonObject(text) as { urls?: unknown } | null)?.urls;
  const fromText = Array.isArray(listed) ? listed.filter((u): u is string => typeof u === "string") : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [...fromText, ...sources]) {
    const url = safeRecipeUrl(raw);
    if (!url) continue;
    url.hash = "";
    const key = url.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= MAX_CANDIDATE_URLS) break;
  }
  return out;
}

export const INGREDIENT_SYSTEM_PROMPT = [
  "You convert recipe ingredient lines into food names and gram weights for a USDA nutrition lookup.",
  "For each line give the food as a USDA database would name it (e.g. 'flour, all-purpose', 'butter, salted', 'chicken breast, raw') and the grams for the WHOLE recipe.",
  "Convert cups, spoons, ounces and pieces to grams using standard kitchen weights.",
  "Use grams 0 for water, salt to taste, or optional garnish. Never give calories or nutrients.",
].join("\n");

export const INGREDIENT_SCHEMA = {
  type: "OBJECT",
  properties: {
    recipes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          id: { type: "STRING" },
          ingredients: {
            type: "ARRAY",
            items: {
              type: "OBJECT",
              properties: { food: { type: "STRING" }, grams: { type: "NUMBER" } },
              required: ["food", "grams"],
            },
          },
        },
        required: ["id", "ingredients"],
      },
    },
  },
  required: ["recipes"],
};

export function parseIngredientGrams(text: string, ids: Set<string>): Map<string, IngredientGrams[]> {
  const out = new Map<string, IngredientGrams[]>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return out;
  }
  const recipes = (parsed as { recipes?: unknown })?.recipes;
  if (!Array.isArray(recipes)) return out;
  for (const raw of recipes) {
    const id = (raw as { id?: unknown })?.id;
    const lines = (raw as { ingredients?: unknown })?.ingredients;
    if (typeof id !== "string" || !ids.has(id) || !Array.isArray(lines)) continue;
    const items: IngredientGrams[] = [];
    for (const line of lines) {
      const food = cleanText((line as { food?: unknown })?.food, 80);
      const grams = Number((line as { grams?: unknown })?.grams);
      if (!food || !Number.isFinite(grams) || grams < 0 || grams > 5000) continue;
      items.push({ food, grams: Math.round(grams) });
    }
    if (items.length) out.set(id, items);
  }
  return out;
}

/** Search snippets suggest where to look. Recipe data comes from the page itself. */
export async function discoverRecipeUrls(call: GeminiCall, request: RecipeRequest): Promise<string[]> {
  const grounded = await callGemini(call, {
    system: DISCOVERY_SYSTEM_PROMPT,
    parts: [{ text: buildDiscoveryPrompt(request) }],
    googleSearch: true,
    temperature: 0.2,
    maxOutputTokens: 3000,
  });
  if (!grounded.sources.length) throw new Error("Google Search returned no grounding");
  return discoveryUrls(grounded.text, grounded.sources);
}

export interface RecipeSearchResult {
  recipes: VerifiedRecipe[];
  checkedPages: number;
}

export async function searchVerifiedRecipes(
  call: GeminiCall,
  pageFetch: FetchLike,
  request: RecipeRequest,
): Promise<RecipeSearchResult> {
  const urls = await discoverRecipeUrls(call, request);
  const pages = await Promise.all(urls.map((url) => fetchRecipePage(pageFetch, url)));

  const recipes: VerifiedRecipe[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    if (!page) continue;
    for (const node of extractRecipeNodes(page.html)) {
      const recipe = toVerifiedRecipe(node, page.url);
      if (!recipe || seen.has(recipe.title.toLowerCase())) continue;
      seen.add(recipe.title.toLowerCase());
      recipes.push(recipe);
      break; // one recipe per page
    }
  }
  recipes.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.ratingCount ?? 0) - (a.ratingCount ?? 0));
  const top = recipes.slice(0, MAX_RECIPES);

  const needGrams = top.filter((recipe) => recipe.servings && (recipe.nutritionBasis === "calculate" || request.withCoverage));
  if (needGrams.length > 0) {
    try {
      const converted = await callGemini(call, {
        system: INGREDIENT_SYSTEM_PROMPT,
        parts: [{
          text: JSON.stringify({
            recipes: needGrams.map((recipe) => ({ id: recipe.id, ingredients: recipe.ingredients })),
          }),
        }],
        schema: INGREDIENT_SCHEMA,
        temperature: 0,
        maxOutputTokens: 4500,
      });
      const grams = parseIngredientGrams(converted.text, new Set(needGrams.map((recipe) => recipe.id)));
      for (const recipe of needGrams) {
        const items = grams.get(recipe.id);
        if (items) recipe.ingredientGrams = items;
      }
    } catch {
      // Without gram weights these recipes are dropped below; nothing is guessed.
    }
  }
  return {
    recipes: top.filter((recipe) => recipe.nutritionBasis === "published" || recipe.ingredientGrams),
    checkedPages: pages.filter(Boolean).length,
  };
}
