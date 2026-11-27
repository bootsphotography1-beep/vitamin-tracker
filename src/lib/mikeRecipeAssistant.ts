import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import type { NutrientId } from "../data/nutrients";
import { NUTRIENT_MAP } from "../data/nutrients";
import {
  containsHoney,
  EXCLUSION_LABELS,
  hasExplicitGlutenGrain,
  hasGluten,
  inferTextExclusionTags,
} from "./allergens";
import {
  checkAppleIntelligenceAvailability,
  generateAppleIntelligenceRecipeReply,
  type AppleIntelligenceHistoryTurn,
  type AppleIntelligenceRecipeResult,
} from "./appleIntelligence";
import { suggestMealRecipes, type EvaluatedMealRecipe } from "./mealRecipes";
import type { NutritionProfile } from "./nutrientReference";
import type { MealSlot } from "./nutrition";

/**
 * Interactive "Ask Mike" recipe finder — 100% free ($0/month) by default!
 *
 * Works in three layers:
 *   1. Instant on-device natural-language intent parser (meal type, ingredients,
 *      flavor/cuisine, prep speed, protein/vitamin goals) matching our curated
 *      USDA-verified recipes with exact nutrition & 1-tap Diary logging.
 *   2. Live free online recipe discovery via TheMealDB public API
 *      (https://www.themealdb.com — zero API key, $0 cost, real meal photos,
 *      full ingredients & cooking steps) using native CapacitorHttp on iOS so
 *      WKWebView has zero CORS issues, and standard fetch on web.
 *   3. Optional cloud LLM proxy (`VITE_RECIPE_AI_URL`) if you later attach a
 *      free-tier Cloudflare Worker / Supabase Edge Function calling Gemini Flash
 *      or Groq — never placing any secret API key in the app bundle.
 *
 * Every single returned recipe (curated AND live online) is filtered
 * fail-closed against the user's Eating Pattern and Allergens & Exclusions
 * using ONE shared detector (`src/lib/allergens.ts`).
 */

const MEALDB_BASE = "https://www.themealdb.com/api/json/v1/1";

export interface DiscoveredOnlineRecipe {
  kind: "online";
  id: string;
  title: string;
  image: string;
  category: string;
  area?: string;
  ingredients: string[];
  steps: string[];
  sourceUrl?: string;
  sourceName: string;
}

export interface CuratedRecipeSuggestion {
  kind: "curated";
  evaluated: EvaluatedMealRecipe;
}

/** An on-device Apple Intelligence draft. It never claims USDA nutrition and
 * is only shown after clearing the same fail-closed preference filter as
 * online recipes.*/
export interface GeneratedAiRecipe {
  kind: "ai";
  id: string;
  title: string;
  prepMinutes: number;
  mealSlot?: MealSlot;
  ingredients: string[];
  steps: string[];
  sourceName: "Apple Intelligence";
}

export type MikeRecipeSuggestion = CuratedRecipeSuggestion | DiscoveredOnlineRecipe | GeneratedAiRecipe;

export interface AskMikeRecipesReply {
  reply: string;
  suggestions: MikeRecipeSuggestion[];
  searchedOnline: boolean;
  onlineError?: boolean;
  usedCloudAi?: boolean;
  usedAppleIntelligence?: boolean;
  thoughts?: string[];
  thinkingMs?: number;
}

export interface AskMikeRecipesParams {
  prompt: string;
  /** Short user-facing prompt label when `prompt` carries merged follow-up context. */
  displayPrompt?: string;
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
  profile?: NutritionProfile;
  focusNutrients?: readonly NutrientId[];
  /** Last few conversation turns, so follow-up questions carry context. */
  history?: readonly AppleIntelligenceHistoryTurn[];
  excludeRecipeIds?: readonly string[];
  signal?: AbortSignal;
  lookingFor?: string;
  onThought?: (thought: string) => void;
}

interface CapacitorHttpResponse {
  status: number;
  data: unknown;
}

interface CapacitorHttpRequestOpts {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  data?: unknown;
  connectTimeout?: number;
  readTimeout?: number;
}

type NativeHttpInvoker = (options: CapacitorHttpRequestOpts) => Promise<CapacitorHttpResponse>;

function getNativeCapacitorHttp(): NativeHttpInvoker | null {
  try {
    const cap = (globalThis as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        nativePromise?: (
          plugin: string,
          method: string,
          options: CapacitorHttpRequestOpts,
        ) => Promise<CapacitorHttpResponse>;
        Plugins?: { CapacitorHttp?: { request?: NativeHttpInvoker } };
      };
    }).Capacitor;
    if (!cap?.isNativePlatform?.()) return null;
    if (typeof cap.nativePromise === "function") {
      return (opts) => cap.nativePromise!("CapacitorHttp", "request", opts);
    }
    if (typeof cap.Plugins?.CapacitorHttp?.request === "function") {
      return (opts) => cap.Plugins!.CapacitorHttp!.request!(opts);
    }
  } catch {
    // Non-native environment.
  }
  return null;
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === "AbortError") return true;
  return typeof err === "object" && err !== null && (err as { name?: string }).name === "AbortError";
}

async function fetchJson<T>(
  url: string,
  options: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<T> {
  const { method = "GET", body, signal, timeoutMs = 6500 } = options;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const nativeHttp = getNativeCapacitorHttp();
  if (nativeHttp) {
    const resp = await raceWithAbort(
      nativeHttp({
        method,
        url,
        headers: body !== undefined ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
        ...(body !== undefined ? { data: body } : {}),
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
      }),
      signal,
    );
    if (resp.status < 200 || resp.status >= 300) throw new Error(`HTTP ${resp.status}`);
    return (typeof resp.data === "string" ? JSON.parse(resp.data) : resp.data) as T;
  }

  // Web: a hard deadline so a hanging request can never block the answer.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("Request timed out", "TimeoutError")),
    timeoutMs,
  );
  // A caller abort always surfaces as a clean AbortError, even when the
  // caller aborted with a custom, non-DOMException reason ("user cancelled").
  const onCallerAbort = () => controller.abort(new DOMException("Aborted", "AbortError"));
  if (signal) signal.addEventListener("abort", onCallerAbort, { once: true });
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onCallerAbort);
  }
}

function configuredRecipeAiUrl(): string | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const fromVite = env?.VITE_RECIPE_AI_URL?.trim();
  if (fromVite) return fromVite;
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromProc = proc?.env?.VITE_RECIPE_AI_URL?.trim();
  return fromProc || null;
}

interface ParsedIntent {
  mealSlot?: MealSlot;
  /** True when the slot was carried over from a previous turn (never an
   *  explicit slot in THIS prompt). Apple Intelligence may override it. */
  mealSlotInherited?: boolean;
  quickOnly: boolean;
  maxPrepMinutes?: number;
  alternatives: boolean;
  highProtein: boolean;
  highFiber: boolean;
  requestedNutrients: NutrientId[];
  keywords: string[];
  searchTerms: string[];
  cuisineTerm?: string;
}

const STOP_WORDS = new Set([
  "a", "an", "and", "another", "any", "anything", "are", "ask", "avoid", "avoiding", "be", "can", "cannot",
  "cant", "could", "craving", "dish", "dishes", "do", "dont", "eat", "easy", "else", "extra", "fast",
  "faster", "feel", "feeling", "find", "food", "for", "free", "from", "get", "give", "good", "have", "healthy",
  "help", "hi", "hey", "how", "i", "idea", "ideas", "im", "in", "instead", "intolerant", "is",
  "it", "just", "late", "like", "looking", "make", "maybe", "me", "meal", "meals", "mike", "more", "my", "need",
  "new", "nice", "night", "of", "on", "one", "or", "please", "quick", "quicker", "really", "recipe",
  "recipes", "recommend", "search", "show", "simple", "skip", "some", "something", "suggest", "super",
  "that", "thats", "the", "to", "today", "tonight", "try", "very", "want", "what", "with", "without", "would",
  "you", "yummy", "delicious", "tasty", "high", "rich", "low", "allergic", "allergy",
  "under", "within", "less", "than", "cozy", "bowl", "bowls", "brunch", "morning", "supper", "midday", "noon", "evening", "afternoon", "bite", "bites", "which", "does", "only", "found",
  "breakfast", "lunch", "dinner", "snack", "snacks", "protein", "fiber", "iron", "calcium",
  "vitamin", "vitamins", "potassium", "magnesium", "folate", "zinc", "vegan", "vegetarian",
]);

/** Strip exclusion/allergy clauses before extracting positive search keywords. */
const PROMPT_EXCLUSION_CLAUSE_RE =
  /\b(?:without|no|avoid(?:ing)?|skip(?:ping)?|free\s+(?:of|from)|allergic\s+to|allergy\s+to|intolerant\s+to|(?:can['’]?t|cannot|don['’]?t|do\s+not)\s+(?:eat|have|tolerate))\s+(?:dairy|milk|lactose|cheese|butter|cream|eggs?|fish|seafood|meat|peanuts?|(?:tree[- ]?)?nuts?|gluten|wheat)(?:\s*(?:,|\/|\band\b|\bor\b|\bnor\b)\s*(?:dairy|milk|lactose|cheese|butter|cream|eggs?|fish|seafood|meat|peanuts?|(?:tree[- ]?)?nuts?|gluten|wheat))*\b/gi;

/** Style/goal phrases. They describe HOW the person wants the food, never an
 *  ingredient worth searching a recipe database for. */
const MODIFIER_TOKENS = new Set([
  "high-protein", "low-carb", "low-fat", "high-fiber", "gluten-free", "dairy-free",
  "plant-based", "no-cook", "meal-prep", "quick-easy", "low-sodium", "sugar-free",
  "heart-healthy", "one-pot", "sheet-pan", "slow-cooker", "air-fryer", "high-iron",
  "high-calcium", "nutrient-dense", "vitamin-rich", "budget-friendly", "kid-friendly",
  "high-carb", "low-sugar", "high-fat", "family-friendly", "no-added-sugar",
  "light-meal", "quick-and-easy",
]);

/** Bare units & duration words that must never become a search term. */
const UNIT_TOKENS = new Set([
  "min", "mins", "minute", "minutes", "hr", "hrs", "hour", "hours",
  "gram", "grams", "gramme", "grammes", "kilogram", "kilograms", "oz", "ounce", "ounces",
  "ml", "litre", "litres", "liter", "liters", "serving", "servings", "cup", "cups",
  "tbsp", "tsp", "tablespoon", "tablespoons", "teaspoon", "teaspoons",
]);

/** "10", "10-min", "45 minutes" … never an ingredient. */
const DURATION_TOKEN_RE = /^\d+(?:[-–]\d+)?\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|s)$/;

const MEALDB_CUISINES = [
  "mexican", "italian", "indian", "japanese", "thai", "greek", "chinese", "french",
  "mediterranean", "spanish", "moroccan", "turkish", "vietnamese", "korean", "american",
];

const MEALDB_CATEGORY_BY_CUE: ReadonlyArray<[RegExp, string]> = [
  [/\b(pasta|spaghetti|noodle|lasagna)\b/i, "Pasta"],
  [/\b(seafood|salmon|shrimp|prawn|fish|tuna|cod)\b/i, "Seafood"],
  [/\b(chicken|poultry)\b/i, "Chicken"],
  [/\b(breakfast|brunch|morning|oat|pancake|omelet|omelette|egg)\b/i, "Breakfast"],
  [/\b(vegan|plant[\s-]?based)\b/i, "Vegan"],
  [/\b(vegetarian|veggie|meatless)\b/i, "Vegetarian"],
];

/**
 * Turn a prompt into candidate ingredient/keyword tokens.
 *
 * Duration and style modifiers ("Quick 10-min breakfast", "High-protein
 * dinner") are removed, and hyphenated words are split so a single stop-word
 * part never hides a real ingredient part.
 */
function tokenizePrompt(lower: string): string[] {
  const positiveOnly = lower.replace(PROMPT_EXCLUSION_CLAUSE_RE, " ");
  const rawTokens = positiveOnly.replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const raw of rawTokens) {
    if (raw.length < 3) continue;
    if (DURATION_TOKEN_RE.test(raw)) continue;
    if (MODIFIER_TOKENS.has(raw)) continue;
    if (UNIT_TOKENS.has(raw)) continue;
    if (raw.includes("-")) {
      for (const part of raw.split("-")) {
        if (part.length < 3) continue;
        if (/^\d+$/.test(part)) continue;
        if (STOP_WORDS.has(part)) continue;
        if (MODIFIER_TOKENS.has(part)) continue;
        if (UNIT_TOKENS.has(part)) continue;
        if (DURATION_TOKEN_RE.test(part)) continue;
        out.push(part);
      }
      continue;
    }
    if (STOP_WORDS.has(raw)) continue;
    out.push(raw);
  }
  return out;
}

export function parseRecipeIntent(rawPrompt: string): ParsedIntent {
  const lower = rawPrompt.toLowerCase();
  let mealSlot: MealSlot | undefined;
  if (/\b(breakfast|morning|brunch)\b/.test(lower)) mealSlot = "breakfast";
  else if (/\b(lunch|midday|noon)\b/.test(lower)) mealSlot = "lunch";
  else if (/\b(dinner|supper|tonight|evening)\b/.test(lower)) mealSlot = "dinner";
  else if (/\b(snack|snacks|bite|afternoon)\b/.test(lower)) mealSlot = "snacks";

  const duration = lower.match(/\b(\d+)\s*[- ]?\s*(?:min(?:ute)?s?)\b/);
  const maxPrepMinutes = duration ? Number(duration[1]) : undefined;
  const quickOnly = maxPrepMinutes !== undefined || /\b(quick|quicker|fast|faster|easy|5\s*min|10\s*min|15\s*min|under\s*15|busy|no[\s-]?cook)\b/.test(lower);
  const highProtein = /\b(high[\s-]?protein|protein|filling|post[\s-]?workout|muscle)\b/.test(lower);
  const highFiber = /\b(fiber|fibre|gut|digestion)\b/.test(lower);

  const requestedNutrients: NutrientId[] = [];
  if (/\b(vitamin\s*c|vit\s*c|immune|citrus)\b/.test(lower)) requestedNutrients.push("vitaminC");
  if (/\b(vitamin\s*d|vit\s*d)\b/.test(lower)) requestedNutrients.push("vitaminD");
  if (/\b(vitamin\s*a|vit\s*a)\b/.test(lower)) requestedNutrients.push("vitaminA");
  if (/\b(vitamin\s*b12|b12)\b/.test(lower)) requestedNutrients.push("vitaminB12");
  if (/\b(iron|energy|fatigue)\b/.test(lower)) requestedNutrients.push("iron");
  if (/\b(calcium|bones?)\b/.test(lower)) requestedNutrients.push("calcium");
  if (/\b(potassium)\b/.test(lower)) requestedNutrients.push("potassium");
  if (/\b(magnesium)\b/.test(lower)) requestedNutrients.push("magnesium");
  if (/\b(folate|folic)\b/.test(lower)) requestedNutrients.push("folateDfe");
  if (/\b(zinc)\b/.test(lower)) requestedNutrients.push("zinc");
  if (highFiber) requestedNutrients.push("fiber");

  const tokens = tokenizePrompt(lower);

  const cuisineTerm = MEALDB_CUISINES.find((c) => tokens.includes(c));
  const keywords = Array.from(new Set(tokens));

  const searchTerms: string[] = [];
  for (const kw of keywords) {
    if (kw !== cuisineTerm && searchTerms.length < 2) {
      searchTerms.push(kw);
    }
  }
  if (searchTerms.length === 0 && cuisineTerm) {
    searchTerms.push(cuisineTerm);
  }

  return {
    mealSlot,
    quickOnly,
    maxPrepMinutes,
    alternatives: /\bor\b/.test(lower),
    highProtein,
    highFiber,
    requestedNutrients,
    keywords,
    searchTerms,
    cuisineTerm,
  };
}

/* ── Fail-closed dietary & allergen filter for live online recipes ───────────── */

/**
 * A traditional cheese bread made with a naturally gluten-free starch
 * (tapioca, cassava, cornmeal, almond flour, …) is literally a "bread" but
 * contains no wheat. Its generic FORM word must not tag the recipe as gluten
 * on its own — but ONLY when the ingredients actually back that up and
 * nothing else in the recipe fails closed.
 */
const NATURALLY_GF_STARCH_RE =
  /\b(tapioca|cassava|cornmeal|polenta|masa|almond\s+flours?|coconut\s+flours?|rice\s+flours?|chickpea\s+flours?|oat\s+flours?|buckwheat|sorghum\s+flours?|quinoa\s+flours?|millet\s+flours?|potato\s+starch|corn\s*starch|arrowroot)\b/i;

/**
 * Detect every dietary/allergen tag of an online recipe with the ONE shared
 * detector (`src/lib/allergens.ts`), so the web search, the curated library
 * and the on-device assistant can never disagree.
 *
 * Every part (title, each ingredient, each step) is screened ON ITS OWN and
 * the tags are unioned. Screening them together would let a "Gluten Free …"
 * title swallow the wheat hidden in the ingredient list, because the safe-word
 * strip could then run straight across the two fields.
 *
 * The TITLE gets the full detector for every non-gluten allergen, but gluten
 * is special: an explicit grain in the title always fails closed, while a
 * generic form word is excused only when the ingredients are backed by a
 * naturally gluten-free starch and nothing else failed closed.
 */
function detectOnlineRecipeTags(
  title: string,
  ingredients: readonly string[],
  steps: readonly string[],
  category?: string,
): Set<ExclusionTag> {
  const tags = new Set<ExclusionTag>();
  const cat = (category ?? "").toLowerCase();
  if (cat === "beef" || cat === "pork" || cat === "chicken" || cat === "lamb" || cat === "goat") {
    tags.add("meat");
  }
  if (cat === "seafood") {
    tags.add("fish");
  }

  // Ingredients and steps are ALWAYS screened with the full detector.
  let ingredientsOrStepsHaveGluten = false;
  for (const part of [...ingredients, ...steps]) {
    if (typeof part !== "string" || !part.trim()) continue;
    const partTags = inferTextExclusionTags(part);
    if (partTags.includes("gluten")) ingredientsOrStepsHaveGluten = true;
    for (const tag of partTags) tags.add(tag);
  }

  // Title: every non-gluten allergen from the full detector, plus an EXPLICIT
  // gluten grain. A generic form word alone can be excused (see below).
  if (typeof title === "string" && title.trim()) {
    for (const tag of inferTextExclusionTags(title)) {
      if (tag !== "gluten") tags.add(tag);
    }
    const titleHasExplicitGrain = hasExplicitGlutenGrain(title);
    if (titleHasExplicitGrain) {
      tags.add("gluten");
    } else if (hasGluten(title)) {
      const backedByNaturallyGfStarch = ingredients.some(
        (ing) => typeof ing === "string" && NATURALLY_GF_STARCH_RE.test(ing),
      );
      // Excuse the title's generic form word ONLY when nothing else failed
      // closed and a naturally GF starch actually backs the recipe.
      if (ingredientsOrStepsHaveGluten || !backedByNaturallyGfStarch) {
        tags.add("gluten");
      }
    }
  }

  return tags;
}

/**
 * Fail-closed check for a live/AI/cloud recipe.
 *
 * The cooking STEPS are screened exactly like the ingredients: TheMealDB and
 * cloud recipes often mention the allergen only in the method ("finish with
 * butter", "toast the pine nuts"), never in the ingredient list.
 *
 * A recipe with zero parseable ingredients ALWAYS fails closed — even when
 * steps are present — because an unreadable ingredient list cannot be proven
 * safe.
 */
export function onlineRecipeMatchesPreferences(
  title: string,
  category: string,
  ingredients: readonly string[],
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  steps: readonly string[] = [],
): boolean {
  // Fail closed when the payload is not the shape we expect or has no
  // parseable ingredients. A string such as "butter and honey" must never be
  // spread character-by-character (or crash `.join()`) in place of an array.
  if (!Array.isArray(ingredients)) return false;
  const cleanIngredients = ingredients.filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
  if (cleanIngredients.length === 0) return false;
  if (steps !== undefined && !Array.isArray(steps)) return false;
  const cleanSteps = (steps ?? []).filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
  const tags = detectOnlineRecipeTags(title, cleanIngredients, cleanSteps, category);
  if (diet === "vegetarian" && (tags.has("meat") || tags.has("fish"))) return false;
  if (diet === "vegan" && (tags.has("meat") || tags.has("fish") || tags.has("dairy") || tags.has("eggs"))) {
    return false;
  }
  // Honey isn't vegan even though it's not an allergen exclusion tag.
  if (diet === "vegan" && containsHoney(`${title} ${cleanIngredients.join(" ")} ${cleanSteps.join(" ")}`)) {
    return false;
  }
  if (exclusions.some((ex) => tags.has(ex))) return false;
  return true;
}

interface MealDbMeal {
  idMeal?: string;
  strMeal?: string;
  strCategory?: string;
  strArea?: string;
  strInstructions?: string;
  strMealThumb?: string;
  strSource?: string;
  [key: string]: unknown;
}

function parseMealDbRecord(meal: MealDbMeal): DiscoveredOnlineRecipe | null {
  const id = meal.idMeal?.trim();
  const title = meal.strMeal?.trim();
  const image = meal.strMealThumb?.trim();
  if (!id || !title || !image) return null;

  const ingredients: string[] = [];
  for (let i = 1; i <= 20; i++) {
    const ing = String(meal[`strIngredient${i}`] ?? "").trim();
    if (!ing) continue;
    const measure = String(meal[`strMeasure${i}`] ?? "").trim();
    ingredients.push(measure ? `${measure} ${ing}` : ing);
  }

  const rawSteps = (meal.strInstructions ?? "")
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((s) => s.replace(/^(step\s*\d+[:.)\s-]*|\d+[.)]\s*)/i, "").trim())
    .filter((s) => s.length >= 12);

  const steps =
    rawSteps.length > 0
      ? rawSteps.slice(0, 6)
      : ["Prepare and cook the listed ingredients until tender and nicely seasoned, then serve warm."];

  const sourceUrl = meal.strSource?.trim();
  return {
    kind: "online",
    id: `themealdb-${id}`,
    title,
    image,
    category: meal.strCategory?.trim() || "Recipe",
    area: meal.strArea?.trim() || undefined,
    ingredients,
    steps,
    sourceUrl: sourceUrl && /^https?:\/\//i.test(sourceUrl) ? sourceUrl : undefined,
    sourceName: "TheMealDB",
  };
}

/**
 * Validate an untrusted cloud-proxy recipe before it ever reaches the UI.
 *
 * The proxy is an arbitrary HTTP endpoint, so a malformed sibling must be
 * dropped cleanly without crashing (or weakening) the valid recipes beside it.
 * Arrays are required for `ingredients` and `steps` — a bare string must never
 * be spread character-by-character — and only http(s) URLs survive.
 */
function sanitizeCloudRecipe(raw: unknown, index: number): DiscoveredOnlineRecipe | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;

  const title = typeof rec.title === "string" ? rec.title.trim().slice(0, 140) : "";
  if (!title) return null;

  if (!Array.isArray(rec.ingredients)) return null;
  const ingredients = rec.ingredients
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());
  if (ingredients.length === 0) return null;

  if (rec.steps !== undefined && rec.steps !== null && !Array.isArray(rec.steps)) return null;
  const steps = (Array.isArray(rec.steps) ? rec.steps : [])
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim());

  const image = typeof rec.image === "string" && /^https?:\/\//i.test(rec.image.trim())
    ? rec.image.trim()
    : "";
  const rawSourceUrl = typeof rec.sourceUrl === "string" ? rec.sourceUrl.trim() : "";
  const sourceUrl = /^https?:\/\//i.test(rawSourceUrl) ? rawSourceUrl : undefined;

  const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `cloud-${index}-${aiRecipeId(title)}`;
  const category = typeof rec.category === "string" && rec.category.trim() ? rec.category.trim() : "Recipe";
  const area = typeof rec.area === "string" && rec.area.trim() ? rec.area.trim() : undefined;
  const sourceName =
    typeof rec.sourceName === "string" && rec.sourceName.trim() ? rec.sourceName.trim() : "Online Recipe";

  return {
    kind: "online",
    id,
    title,
    image,
    category,
    ...(area ? { area } : {}),
    ingredients,
    steps,
    ...(sourceUrl ? { sourceUrl } : {}),
    sourceName,
  };
}

/**
 * Smart, diet-safe TheMealDB categories for the current intent.
 *
 * `Chicken` is skipped when meat is excluded (vegetarian/vegan), `Seafood` is
 * skipped when fish is excluded, and every lookup is still filtered
 * fail-closed afterwards — the categories only decide WHAT to look up.
 */
function smartCategories(
  intent: ParsedIntent,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): string[] {
  const categories: string[] = [];
  const push = (category: string) => {
    if (category && !categories.includes(category)) categories.push(category);
  };
  const haystack = `${intent.keywords.join(" ")} ${intent.cuisineTerm ?? ""}`;
  const meatBanned = exclusions.includes("meat") || diet === "vegetarian" || diet === "vegan";
  const fishBanned = exclusions.includes("fish") || diet === "vegan";

  if (diet === "vegan") push("Vegan");
  else if (diet === "vegetarian") push("Vegetarian");

  if (intent.mealSlot === "breakfast") push("Breakfast");
  if (intent.mealSlot === "snacks") push("Miscellaneous");

  if (/\b(pasta|spaghetti|macaroni|penne|lasagna|fettuccine|linguine|noodles?)\b/i.test(haystack)) {
    push("Pasta");
  }

  if (intent.highProtein || intent.mealSlot === "dinner" || intent.mealSlot === "lunch") {
    if (!meatBanned) push("Chicken");
    if (!fishBanned) push("Seafood");
  }

  for (const [re, category] of MEALDB_CATEGORY_BY_CUE) {
    if (!re.test(haystack)) continue;
    if (category === "Chicken" && meatBanned) continue;
    if (category === "Seafood" && fishBanned) continue;
    push(category);
  }

  if (categories.length === 0) {
    if (!meatBanned) push("Chicken");
    if (!fishBanned) push("Seafood");
  }

  return categories.slice(0, 3);
}

async function searchTheMealDb(
  intent: ParsedIntent,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  signal?: AbortSignal,
  termsOverride?: readonly string[],
): Promise<DiscoveredOnlineRecipe[]> {
  const collected = new Map<string, MealDbMeal>();

  // Network bookkeeping: the caller must be able to tell "the live lookup is
  // down" apart from "the live lookup worked but nothing matched". Aborts are
  // NEVER swallowed — they are re-thrown immediately.
  let attempted = 0;
  let succeeded = 0;
  let firstNetworkError: unknown = null;

  const recordRejection = (err: unknown): void => {
    if (isAbortError(err)) throw err;
    if (firstNetworkError === null) firstNetworkError = err;
  };

  const addMeals = (meals: MealDbMeal[] | null | undefined) => {
    if (!Array.isArray(meals)) return;
    for (const m of meals) {
      if (m?.idMeal && !collected.has(m.idMeal)) {
        collected.set(m.idMeal, m);
      }
    }
  };

  const terms = (termsOverride ?? intent.searchTerms).filter(Boolean).slice(0, 2);

  // 1) Direct name search for user keywords (returns full recipes with ingredients & steps in 1 call!)
  if (terms.length > 0) {
    const searches = await Promise.allSettled(
      terms.map((term) =>
        fetchJson<{ meals?: MealDbMeal[] | null }>(
          `${MEALDB_BASE}/search.php?s=${encodeURIComponent(term)}`,
          { signal },
        ),
      ),
    );
    attempted += searches.length;
    for (const res of searches) {
      if (res.status === "fulfilled") {
        succeeded += 1;
        addMeals(res.value.meals);
      } else {
        recordRejection(res.reason);
      }
    }
  }

  const safeFromCollected = (): DiscoveredOnlineRecipe[] => {
    const out: DiscoveredOnlineRecipe[] = [];
    for (const meal of collected.values()) {
      const parsed = parseMealDbRecord(meal);
      if (
        parsed &&
        onlineRecipeMatchesPreferences(
          parsed.title,
          parsed.category,
          parsed.ingredients,
          diet,
          exclusions,
          parsed.steps,
        )
      ) {
        out.push(parsed);
      }
    }
    return out;
  };

  let safe = safeFromCollected();

  // If every direct search failed with a network/HTTP error (zero succeeded),
  // fail fast instead of stacking 5+ more doomed timeouts across fallback steps.
  if (attempted > 0 && succeeded === 0 && firstNetworkError !== null) {
    throw firstNetworkError;
  }

  const hydrate = async (ids: string[]) => {
    if (ids.length === 0) return;
    const details = await Promise.allSettled(
      ids.map((id) =>
        fetchJson<{ meals?: MealDbMeal[] | null }>(
          `${MEALDB_BASE}/lookup.php?i=${encodeURIComponent(id)}`,
          { signal },
        ),
      ),
    );
    attempted += details.length;
    for (const d of details) {
      if (d.status === "fulfilled") {
        succeeded += 1;
        addMeals(d.value.meals);
      } else {
        recordRejection(d.reason);
      }
    }
  };

  // 2) Ingredient lookup for the searched terms (best-effort, parallel).
  if (safe.length < 3 && terms.length > 0) {
    const lists = await Promise.allSettled(
      terms.map((term) =>
        fetchJson<{ meals?: Array<{ idMeal?: string }> | null }>(
          `${MEALDB_BASE}/filter.php?i=${encodeURIComponent(term)}`,
          { signal },
        ),
      ),
    );
    attempted += lists.length;
    const ids: string[] = [];
    for (const list of lists) {
      if (list.status !== "fulfilled") {
        recordRejection(list.reason);
        continue;
      }
      succeeded += 1;
      for (const meal of list.value.meals ?? []) {
        const id = meal.idMeal;
        if (id && !collected.has(id) && !ids.includes(id)) ids.push(id);
      }
    }
    const picked = ids.slice(0, 5);
    if (picked.length > 0) {
      try {
        await hydrate(picked);
      } catch (err) {
        if (isAbortError(err)) throw err;
        if (firstNetworkError === null) firstNetworkError = err;
      }
      safe = safeFromCollected();
    }
  }

  // 3) Fall through to a smart diet-safe category lookup for broad prompts
  //    ("High-protein dinner", "Quick 10-min breakfast") or direct category
  //    cues ("pasta", "chicken", "salmon"). Never swap in unrelated generic
  //    category hits (like Miscellaneous oils/sauces) when the user asked for
  //    a specific ingredient ("apple snack") whose matches were filtered out.
  const hasExplicitIngredient = terms.length > 0;
  const termMatchesCategoryCue =
    hasExplicitIngredient && MEALDB_CATEGORY_BY_CUE.some(([re]) => re.test(terms.join(" ")));
  if (safe.length < 3 && (!hasExplicitIngredient || (termMatchesCategoryCue && collected.size === 0))) {
    const lookups = smartCategories(intent, diet, exclusions).filter(
      (category) => !hasExplicitIngredient || category !== "Miscellaneous",
    );
    for (const category of lookups) {
      attempted += 1;
      try {
        const listResp = await fetchJson<{ meals?: Array<{ idMeal?: string }> | null }>(
          `${MEALDB_BASE}/filter.php?c=${encodeURIComponent(category)}`,
          { signal },
        );
        succeeded += 1;
        const ids = (listResp.meals ?? [])
          .map((m) => m.idMeal)
          .filter((id): id is string => Boolean(id && !collected.has(id)))
          .slice(0, 4);
        if (ids.length === 0) continue;
        await hydrate(ids);
        safe = safeFromCollected();
        if (safe.length >= 3) break;
      } catch (err) {
        if (isAbortError(err)) throw err;
        if (firstNetworkError === null) firstNetworkError = err;
        if (succeeded === 0) break;
      }
    }
  }

  // Every live lookup failed for a network reason (offline / DNS / HTTP 5xx):
  // report it honestly instead of pretending "nothing matched your filters".
  if (safe.length === 0 && attempted > 0 && succeeded === 0 && firstNetworkError !== null) {
    throw firstNetworkError;
  }

  return safe.slice(0, 3);
}

function scoreCuratedForPrompt(item: EvaluatedMealRecipe, intent: ParsedIntent): number {
  const haystack = [
    item.recipe.title,
    item.recipe.tagline,
    item.recipe.meal,
    ...item.recipe.ingredients.map((i) => i.display),
    ...item.recipe.seasonings,
  ]
    .join(" ")
    .toLowerCase();

  let score = 0;
  if (intent.mealSlot && item.recipe.meal === intent.mealSlot) score += 28;
  if (intent.quickOnly && item.recipe.prepMinutes <= 12) score += 22;
  if (intent.highProtein && item.protein >= 20) score += 24;
  if (intent.highFiber && item.fiber >= 8) score += 20;

  for (const nut of intent.requestedNutrients) {
    if (item.highlights.some((h) => h.id === nut) || item.matchedFocus.includes(nut)) {
      score += 32;
    }
  }

  let keywordHits = 0;
  for (const kw of intent.keywords) {
    if (haystack.includes(kw)) {
      score += 34;
      keywordHits++;
    }
  }

  // Slight boost for overall nutrient density when query is broad
  if (keywordHits > 0 || intent.mealSlot || intent.highProtein || intent.quickOnly || intent.requestedNutrients.length > 0) {
    score += Math.min(18, Math.round(item.nutrientScore / 25));
  }
  return score;
}

function rankCuratedSuggestions(
  pool: EvaluatedMealRecipe[],
  intent: ParsedIntent,
  include: (suggestion: CuratedRecipeSuggestion) => boolean,
): CuratedRecipeSuggestion[] {
  return pool
    .filter((item) => include({ kind: "curated", evaluated: item }))
    .map((item) => ({ item, score: scoreCuratedForPrompt(item, intent) }))
    .filter((x) => x.score > 0 || intent.keywords.length === 0)
    .sort((a, b) => {
      if (intent.quickOnly) {
        const aQuick = a.item.recipe.prepMinutes <= 12 ? 1 : 0;
        const bQuick = b.item.recipe.prepMinutes <= 12 ? 1 : 0;
        if (bQuick !== aQuick) return bQuick - aQuick;
        if (b.score !== a.score) return b.score - a.score;
        return a.item.recipe.prepMinutes - b.item.recipe.prepMinutes;
      }
      return b.score - a.score;
    })
    .slice(0, 2)
    .map((x): CuratedRecipeSuggestion => ({ kind: "curated", evaluated: x.item }));
}

/** Apple's search terms lead the live + curated lookups, while our local NLU
 * terms remain as a fallback. Duplicate terms are collapsed.
 *
 *  Slot precedence: the user's OWN explicit slot always wins; the model's
 *  slot beats a slot merely INHERITED from the previous turn; an inherited
 *  slot is the last resort. */
function mergeAppleIntent(intent: ParsedIntent, ai: AppleIntelligenceRecipeResult): ParsedIntent {
  const userSlot = intent.mealSlot;
  const wasInherited = intent.mealSlotInherited === true;
  // The user's OWN explicit slot always wins; the model's slot beats a slot
  // merely inherited from the previous turn; an inherited slot is the last
  // resort.
  const resolvedSlot =
    userSlot && !wasInherited ? userSlot : (ai.mealSlot ?? userSlot);
  const aiKeywords = ai.searchTerms.flatMap((term) => tokenizePrompt(term.toLowerCase()));
  return {
    ...intent,
    mealSlot: resolvedSlot,
    // Only an inherited slot that survived stays inherited.
    mealSlotInherited: wasInherited && resolvedSlot === userSlot,
    keywords: Array.from(new Set([...aiKeywords, ...intent.keywords])),
    searchTerms: Array.from(new Set([...ai.searchTerms, ...intent.searchTerms])).slice(0, 4),
  };
}

function aiRecipeId(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "recipe";
  let hash = 0;
  for (let i = 0; i < title.length; i++) hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  return `ai-${slug}-${hash.toString(36)}`;
}

/* ── Preference-safe reply helpers ─────────────────────────────────────────── */

/** Tags a diet pattern forbids, regardless of the user's exclusion chips. */
const DIET_BANNED_TAGS: Record<DietPattern, readonly ExclusionTag[]> = {
  none: [],
  vegetarian: ["meat", "fish"],
  vegan: ["meat", "fish", "dairy", "eggs"],
};

/**
 * Prose negations that govern a GENERIC category label.
 *
 * "Since you avoid meat, this chickpea bowl is great" must NOT be rejected
 * because of the word "meat" — the sentence explicitly excludes it. The
 * pattern only ever eats generic category words ("meat", "dairy", "gluten",
 * ...) and NEVER a specific ingredient ("butter", "chicken", "salmon",
 * "almonds", "pasta"), so a real allergen can never be talked away.
 */
const PROSE_NEGATION_RE =
  /\b(?:no|without|avoid(?:s|ing)?|skip(?:s|ping)?|free\s+(?:of|from)|zero)\s+(?:added\s+)?(?:(?:red\s+)?meat|meats|poultry|fish|seafood|shellfish|dairy|eggs?|peanuts?|tree\s+nuts?|nuts?|gluten|wheat|honey)(?:\s*(?:,|\/|\bor\b|\band\b)\s*(?:(?:red\s+)?meat|meats|poultry|fish|seafood|shellfish|dairy|eggs?|peanuts?|tree\s+nuts?|nuts?|gluten|wheat|honey))*\b/gi;

/**
 * Whether free-text prose (e.g. an on-device reply) mentions something the
 * user must not eat. Uses the same shared detector as the recipe filters.
 */
export function textViolatesPreferences(
  text: string,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): boolean {
  if (!text.trim()) return false;
  // Strip the explicit "no X / without X" prose first, so a helpful sentence
  // that explains the exclusion is not mistaken for a violation.
  const cleaned = text.replace(PROSE_NEGATION_RE, " ");
  const tags = inferTextExclusionTags(cleaned);
  if (DIET_BANNED_TAGS[diet].some((tag) => tags.includes(tag))) return true;
  if (exclusions.some((tag) => tags.includes(tag))) return true;
  if (diet === "vegan" && containsHoney(cleaned)) return true;
  return false;
}

/** " Filtered for your vegan, dairy-free preferences." (empty when no rules). */
function buildPrefNote(diet: DietPattern, exclusions: readonly ExclusionTag[]): string {
  if (diet === "none" && exclusions.length === 0) return "";
  const parts: string[] = [];
  if (diet !== "none") parts.push(diet);
  if (exclusions.length > 0) {
    parts.push(`${exclusions.map((tag) => (EXCLUSION_LABELS[tag] ?? tag).toLowerCase()).join("/")}-free`);
  }
  return ` Filtered for your ${parts.join(", ")} preferences.`;
}

/** True when the reply already tells the person their preferences were applied. */
function mentionsPreferences(reply: string): boolean {
  return /\b(filtered for|preferences|diet|dairy[\s-]?free|gluten[\s-]?free|egg[\s-]?free|peanut[\s-]?free|fish[\s-]?free|nut[\s-]?free|vegan|vegetarian)\b/i.test(
    reply,
  );
}

/** A clean, safe summary of the cards that actually cleared the filters. */
function buildSafeSummary(
  suggestions: MikeRecipeSuggestion[],
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): string {
  const titles = suggestions
    .slice(0, 3)
    .map((item) => (item.kind === "curated" ? item.evaluated.recipe.title : item.title));
  const head =
    titles.length > 0
      ? `Here ${titles.length === 1 ? "is one option that clears" : `are ${titles.length} options that clear`} your filters: ${titles.join(", ")}.`
      : "I could not find anything that clears all of your current filters right now.";
  return `${head}${buildPrefNote(diet, exclusions)}`;
}

/**
 * The ONE place where an AI-written reply becomes the reply the person sees.
 *
 * Both the on-device (Apple Intelligence) branch and the optional cloud proxy
 * branch go through it, so a cloud reply can never be treated more leniently
 * than an on-device one:
 *   - unsafe prose  -> replaced by the safe summary of the cards that cleared
 *     the filters (with the preference disclosure),
 *   - safe prose    -> kept, with the preference note appended when missing.
 */
const UNVERIFIED_NUTRITION = /\b(?:\d[\d.,]*\s*(?:kcals?|calories?|(?:g|mg|mcg|grams?)\s+(?:of\s+)?(?:protein|carbs?|fat|fiber|vitamin|iron|calcium))|(?:calories|protein|carbs|fat|fiber|iron|calcium)\s*[:=]\s*\d)/i;

function finalizeAiReply(
  rawReply: string,
  suggestions: MikeRecipeSuggestion[],
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): string {
  const prefNote = buildPrefNote(diet, exclusions);
  const reply = rawReply?.trim().replace(/^(?:on[- ]device|apple intelligence)\s*(?:recipe |meal )?idea\s*:\s*/i, "") ?? "";
  if (reply.length === 0) {
    return `Here are fresh recipe ideas tailored to your request and preferences.${prefNote}`;
  }
  if (/apple intelligence|on[- ]device/i.test(reply) || UNVERIFIED_NUTRITION.test(reply) ||
      textViolatesPreferences(reply, diet, exclusions)) {
    return buildSafeSummary(suggestions, diet, exclusions);
  }
  if (prefNote && !mentionsPreferences(reply)) {
    return `${reply}${prefNote}`;
  }
  return reply;
}

/** Merge two online result lists, keeping the first occurrence of each recipe. */
function mergeOnlineRecipes(
  first: readonly DiscoveredOnlineRecipe[],
  second: readonly DiscoveredOnlineRecipe[],
): DiscoveredOnlineRecipe[] {
  const seen = new Set(first.map((r) => r.id));
  const out = [...first];
  for (const recipe of second) {
    if (seen.has(recipe.id)) continue;
    seen.add(recipe.id);
    out.push(recipe);
  }
  return out;
}

/* ── Local multi-turn context (P2-21) ──────────────────────────────────────── */

const FOLLOW_UP_STARTERS =
  /^(make\s+it|swap|what\s+about|how\s+about|something\s+with|instead|quicker|that\s+one|more\s+of|the\s+same|and\s+)/i;

/**
 * Carry the meal slot of the previous turn into a follow-up question
 * ("make it quicker", "high protein") so the answer stays in context.
 *
 * A follow-up is a prompt that asks to MODIFY the previous answer: it either
 * starts with a follow-up phrase or names no ingredient at all. A brand-new
 * dish request ("chicken soup") is NOT a follow-up, so the previous slot is
 * never carried over and the new dish keeps its own meal type.
 */
function applyFollowUpContext(
  intent: ParsedIntent,
  prompt: string,
  history?: readonly AppleIntelligenceHistoryTurn[],
): ParsedIntent {
  if (intent.mealSlot) return intent;
  if (!history || history.length === 0) return intent;
  const lastUser = [...history].reverse().find((turn) => turn.role === "user");
  if (!lastUser || !lastUser.text.trim()) return intent;
  const trimmed = prompt.trim();
  const looksLikeFollowUp = FOLLOW_UP_STARTERS.test(trimmed) || intent.keywords.length === 0;
  if (!looksLikeFollowUp) return intent;
  const previousSlot = parseRecipeIntent(lastUser.text).mealSlot;
  return previousSlot ? { ...intent, mealSlot: previousSlot, mealSlotInherited: true } : intent;
}

/**
 * Ask Mike for tailored recipes using on-device Apple Intelligence when the
 * device supports it, otherwise our USDA-verified library + live free online
 * recipe lookup (TheMealDB), with an optional free-tier cloud AI proxy
 * (`VITE_RECIPE_AI_URL`) when configured.
 */
const LOOKING_FOR_MEAL: Readonly<Record<string, MealSlot | undefined>> = {
  breakfast: "breakfast", lunch: "lunch", dinner: "dinner", snack: "snacks",
};

const PROTEIN_RICH_RE =
  /\b(chicken|turkey|beef|pork|lamb|salmon|tuna|fish|seafood|shrimp|prawn|cod|haddock|tofu|tempeh|seitan|eggs?|omelet|omelette|yogurt|cottage\s+cheese|lentils?|chickpeas?|beans?|edamame|quinoa|protein|steak|meat)\b/i;

const BREAKFAST_CUE_RE =
  /\b(breakfast|brunch|oat|oats|oatmeal|egg|eggs|omelet|omelette|scramble|shakshuka|pancake|waffle|yogurt|parfait|smoothie|toast|avocado\s+toast|granola|porridge|frittata|muffin|chia|skillet|hash)\b/i;

const SNACK_CUE_RE =
  /\b(snack|bite|bites|bar|bars|dip|hummus|yogurt|parfait|apple|berry|berries|chickpea|smoothie|wrap|toast|cracker|popcorn|trail\s+mix|fruit|crunch|cup)\b/i;

const SLOW_COOK_RE =
  /\b(slow[\s-]?cook|braise|roast\s+for\s+[1-9]\s*hour|marinate\s+overnight|overnight|stew\s+for\s+[1-9]\s*hour|bake\s+for\s+(?:4[5-9]|5\d|6\d|[7-9]\d)\s*min)\b/i;

function suggestionTitle(suggestion: MikeRecipeSuggestion): string {
  return suggestion.kind === "curated" ? suggestion.evaluated.recipe.title : suggestion.title;
}

function suggestionPrepMinutes(suggestion: MikeRecipeSuggestion): number {
  if (suggestion.kind === "curated") return suggestion.evaluated.recipe.prepMinutes;
  return suggestion.kind === "ai" ? suggestion.prepMinutes : Infinity;
}

export function recipeMatchesLookingFor(suggestion: MikeRecipeSuggestion, lookingFor?: string): boolean {
  if (!lookingFor || lookingFor === "anything") return true;
  const meal = LOOKING_FOR_MEAL[lookingFor];
  if (meal) {
    if (suggestion.kind === "curated") return suggestion.evaluated.recipe.meal === meal;
    if (suggestion.kind === "ai") return suggestion.mealSlot ? suggestion.mealSlot === meal : true;
    const cat = suggestion.category.toLowerCase();
    if (cat === "dessert") return false;
    const text = `${suggestion.title} ${suggestion.ingredients.join(" ")}`;
    if (meal === "breakfast") return cat === "breakfast" || BREAKFAST_CUE_RE.test(text);
    if (meal === "snacks") return ["starter", "side", "miscellaneous", "snack"].includes(cat) || SNACK_CUE_RE.test(text);
    return cat !== "breakfast";
  }
  if (lookingFor === "quick & easy") {
    if (suggestion.kind === "online") {
      return !SLOW_COOK_RE.test(`${suggestion.title} ${suggestion.steps.join(" ")}`);
    }
    return suggestionPrepMinutes(suggestion) <= 15;
  }
  if (lookingFor === "high protein") {
    if (suggestion.kind === "curated") {
      const minProtein = suggestion.evaluated.recipe.meal === "breakfast" || suggestion.evaluated.recipe.meal === "snacks" ? 15 : 20;
      return suggestion.evaluated.protein >= minProtein;
    }
    const text = `${suggestionTitle(suggestion)} ${suggestion.kind === "online" ? suggestion.category : ""} ${suggestion.ingredients.join(" ")}`;
    return PROTEIN_RICH_RE.test(text);
  }
  if (lookingFor === "vitamin boost") {
    if (suggestion.kind !== "curated") return true;
    return suggestion.evaluated.highlights.some((nutrient) => nutrient.pctOfReference >= 20);
  }
  return true;
}

function recipeMatchesIntent(
  suggestion: MikeRecipeSuggestion,
  intent: ParsedIntent,
  options?: { relaxQuickTo20?: boolean },
): boolean {
  if (intent.mealSlot) {
    const slotKey = intent.mealSlot === "snacks" ? "snack" : intent.mealSlot;
    if (!recipeMatchesLookingFor(suggestion, slotKey)) return false;
  }
  if (intent.maxPrepMinutes != null) {
    if (suggestion.kind !== "online" && suggestionPrepMinutes(suggestion) > intent.maxPrepMinutes) return false;
  } else if (intent.quickOnly) {
    if (suggestion.kind === "online") {
      if (SLOW_COOK_RE.test(`${suggestion.title} ${suggestion.steps.join(" ")}`)) return false;
    } else if (suggestionPrepMinutes(suggestion) > (options?.relaxQuickTo20 ? 20 : 15)) {
      return false;
    }
  }
  if (intent.highProtein && !recipeMatchesLookingFor(suggestion, "high protein")) return false;
  if (intent.highFiber && suggestion.kind === "curated" && suggestion.evaluated.fiber < 6) return false;
  if (
    suggestion.kind === "curated" &&
    intent.requestedNutrients.some(
      (id) =>
        id !== "fiber" &&
        !suggestion.evaluated.matchedFocus.includes(id) &&
        !suggestion.evaluated.highlights.some((h) => h.id === id),
    )
  ) {
    return false;
  }

  const ingredients = suggestion.kind === "curated"
    ? [...suggestion.evaluated.recipe.ingredients.map((ingredient) => ingredient.display), ...suggestion.evaluated.recipe.seasonings]
    : suggestion.ingredients;
  const descriptor = suggestion.kind === "curated" ? suggestion.evaluated.recipe.tagline
    : suggestion.kind === "online" ? `${suggestion.category} ${suggestion.area ?? ""}` : "";
  const words = `${suggestionTitle(suggestion)} ${descriptor} ${ingredients.join(" ")}`.toLowerCase().split(/[^a-z0-9]+/);
  const matches = (keyword: string) => words.some((word) => word === keyword || word === `${keyword}s` || `${word}s` === keyword);
  if (intent.keywords.length === 0) return true;
  if (intent.keywords.length === 1) return matches(intent.keywords[0]);
  return intent.keywords.some(matches);
}

function distinctRecipes(suggestions: MikeRecipeSuggestion[]): MikeRecipeSuggestion[] {
  const titles = new Set<string>();
  return suggestions.filter((suggestion) => {
    const title = suggestionTitle(suggestion).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (titles.has(title)) return false;
    titles.add(title);
    return true;
  });
}

function describeIntentFilter(intent: ParsedIntent, diet: DietPattern, exclusions: readonly ExclusionTag[]): string {
  const parts: string[] = [];
  if (intent.quickOnly) parts.push("quick");
  if (intent.highProtein) parts.push("high-protein");
  if (intent.mealSlot) parts.push(intent.mealSlot === "snacks" ? "snack" : intent.mealSlot);
  else parts.push("meal");
  if (diet !== "none") parts.push(diet);
  if (exclusions.length > 0) parts.push(`no ${exclusions.map((tag) => (EXCLUSION_LABELS[tag] ?? tag).toLowerCase()).join("/")}`);
  return `Looking for ${parts.join(", ")} ideas…`;
}

export async function askMikeForRecipes(params: AskMikeRecipesParams): Promise<AskMikeRecipesReply> {
  const startedAt = performance.now();
  const { prompt, diet, exclusions, profile = {}, focusNutrients = [], signal, history, excludeRecipeIds = [], lookingFor, onThought } = params;
  const thoughts: string[] = [];
  const report = (thought: string) => {
    signal?.throwIfAborted();
    thoughts.push(thought);
    onThought?.(thought);
  };
  const seen = new Set(excludeRecipeIds);
  const isNew = (recipe: MikeRecipeSuggestion) => !seen.has(recipe.kind === "curated" ? recipe.evaluated.recipe.id : recipe.id);
  const trimmed = prompt.trim();
  const requested = applyFollowUpContext(parseRecipeIntent(trimmed), trimmed, history);
  const selectedMeal = lookingFor ? LOOKING_FOR_MEAL[lookingFor] : undefined;
  const intent: ParsedIntent = {
    ...requested,
    mealSlot: requested.mealSlot ?? selectedMeal,
    highProtein: requested.highProtein || lookingFor === "high protein",
    quickOnly: requested.quickOnly || lookingFor === "quick & easy",
  };
  report(describeIntentFilter(intent, diet, exclusions));
  const matches = (
    suggestion: MikeRecipeSuggestion,
    matchIntent = intent,
    options?: { relaxQuickTo20?: boolean },
  ) =>
    isNew(suggestion) &&
    recipeMatchesIntent(suggestion, matchIntent, options) &&
    recipeMatchesLookingFor(suggestion, lookingFor);
  const finish = (result: AskMikeRecipesReply): AskMikeRecipesReply => ({
    ...result, thoughts, thinkingMs: performance.now() - startedAt,
  });

  // Combine user's today focus nutrients with any nutrient explicitly requested in chat
  const combinedFocus = Array.from(new Set<NutrientId>([...intent.requestedNutrients, ...focusNutrients]));

  const curatedPool = suggestMealRecipes({
    diet,
    exclusions,
    mealFilter: intent.mealSlot ?? "all",
    profile,
    focusNutrients: combinedFocus,
  });

  let rankedCurated = rankCuratedSuggestions(curatedPool, intent, (suggestion) => matches(suggestion));
  if (rankedCurated.length === 0 && intent.quickOnly && intent.maxPrepMinutes == null) {
    rankedCurated = rankCuratedSuggestions(curatedPool, intent, (suggestion) =>
      matches(suggestion, intent, { relaxQuickTo20: true }),
    );
  }
  report(
    rankedCurated.length > 0
      ? `Found ${rankedCurated.length} matching USDA meal${rankedCurated.length === 1 ? "" : "s"}…`
      : "Checked the USDA meal library…",
  );

  let onlineRecipes: DiscoveredOnlineRecipe[] = [];
  let onlineError = false;
  let onlineFetched = false;

  // Step 1: on-device Apple Intelligence. Its search terms still drive the same
  // live TheMealDB + USDA-verified lookup, and a draft recipe is shown ONLY
  // after clearing the full diet/allergen filter.
  let ai: AppleIntelligenceRecipeResult | null = null;
  let aiAvailable = false;
  try {
    aiAvailable = (await checkAppleIntelligenceAvailability({ signal })).available;
  } catch (err) {
    if (isAbortError(err)) throw err;
    aiAvailable = false;
  }

  if (aiAvailable) {
    // The on-device generation and the live recipe search run CONCURRENTLY so
    // the answer is never the sum of two round trips.
    report("Looking up recipes and drafting ideas…");
    const [aiOutcome, onlineOutcome] = await Promise.allSettled([
      generateAppleIntelligenceRecipeReply({
        prompt: trimmed,
        diet,
        exclusions,
        focusNutrients: combinedFocus,
        history,
        signal,
      }),
      searchTheMealDb(intent, diet, exclusions, signal),
    ]);

    // A caller abort must win even when one branch already fulfilled: never
    // resolve with partial results after the person cancelled the request.
    if (aiOutcome.status === "rejected" && isAbortError(aiOutcome.reason)) {
      throw aiOutcome.reason;
    }
    if (onlineOutcome.status === "rejected" && isAbortError(onlineOutcome.reason)) {
      throw onlineOutcome.reason;
    }
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (onlineOutcome.status === "fulfilled") {
      onlineRecipes = onlineOutcome.value;
      onlineFetched = true;
    } else {
      onlineError = true;
      onlineFetched = true;
    }

    if (aiOutcome.status === "fulfilled") {
      ai = aiOutcome.value;
    }
  }

  if (ai) {
    const aiIntent = mergeAppleIntent(intent, ai);
    // Only look up again when Apple produced search terms we have NOT tried yet.
    const newTerms = ai.searchTerms.filter((term) => !intent.searchTerms.includes(term));
    if (newTerms.length > 0) {
      try {
        const extra = await searchTheMealDb(aiIntent, diet, exclusions, signal, newTerms);
        onlineRecipes = mergeOnlineRecipes(onlineRecipes, extra);
      } catch (err) {
        if (isAbortError(err)) throw err;
        onlineError = true;
      }
    }

    const aiCuratedPool =
      aiIntent.mealSlot !== intent.mealSlot
        ? suggestMealRecipes({
            diet,
            exclusions,
            mealFilter: aiIntent.mealSlot ?? "all",
            profile,
            focusNutrients: combinedFocus,
          })
        : curatedPool;
    const matchIntent = { ...intent, mealSlot: aiIntent.mealSlot };
    let aiRankedCurated = rankCuratedSuggestions(aiCuratedPool, aiIntent, (suggestion) =>
      matches(suggestion, matchIntent),
    );
    if (aiRankedCurated.length === 0 && aiIntent.quickOnly && aiIntent.maxPrepMinutes == null) {
      aiRankedCurated = rankCuratedSuggestions(aiCuratedPool, aiIntent, (suggestion) =>
        matches(suggestion, matchIntent, { relaxQuickTo20: true }),
      );
    }

    const draft = ai.customRecipe;
    const safeDraft =
      draft &&
      ![draft.title, ...draft.steps].some((part) => UNVERIFIED_NUTRITION.test(part)) &&
      onlineRecipeMatchesPreferences(
        draft.title,
        draft.mealSlot ?? ai.mealSlot ?? "Recipe",
        draft.ingredients,
        diet,
        exclusions,
        draft.steps,
      )
        ? draft
        : null;

    const suggestions: MikeRecipeSuggestion[] = [];
    if (safeDraft) {
      // The person's own meal slot always wins over the model's guess.
      const slot = safeDraft.mealSlot ?? ai.mealSlot ?? aiIntent.mealSlot;
      suggestions.push({
        kind: "ai",
        id: aiRecipeId(safeDraft.title),
        title: safeDraft.title,
        prepMinutes: safeDraft.prepMinutes,
        ...(slot ? { mealSlot: slot } : {}),
        ingredients: safeDraft.ingredients,
        steps: safeDraft.steps,
        sourceName: "Apple Intelligence",
      });
    }
    suggestions.push(...onlineRecipes.filter((item) => matches(item, matchIntent)).slice(0, 2));
    for (const item of aiRankedCurated) {
      suggestions.push(item);
    }

    // The on-device prose is checked with the SAME fail-closed detector: if it
    // mentions something the person must not eat, it is replaced by a clean
    // summary of the cards that actually cleared the filters.
    const newSuggestions = distinctRecipes(suggestions.filter((item) => matches(item, matchIntent))).slice(0, 4);
    const reply = seen.size > 0 && newSuggestions.length === 0
      ? "I’m out of new matches for that request. Try another ingredient or meal."
      : newSuggestions.length < suggestions.length || newSuggestions.length === 0
        ? buildSafeSummary(newSuggestions, diet, exclusions)
        : finalizeAiReply(ai.reply, newSuggestions, diet, exclusions);
    report("Kept the recipes that match your request…");
    return finish({ reply, suggestions: newSuggestions, searchedOnline: true, onlineError, usedAppleIntelligence: true });
  }

  // Optional free-tier cloud LLM proxy (e.g. Cloudflare Worker / Supabase Edge Function -> Gemini Flash / Groq)
  const cloudUrl = configuredRecipeAiUrl();
  if (cloudUrl) {
    try {
      report("Looking up more recipe ideas…");
      const cloudResp: unknown = await fetchJson<unknown>(cloudUrl, {
        method: "POST",
        body: { prompt: trimmed, diet, exclusions, focusNutrients: combinedFocus },
        signal,
        timeoutMs: 9000,
      });
      const cloudData =
        typeof cloudResp === "object" && cloudResp !== null && !Array.isArray(cloudResp)
          ? (cloudResp as { reply?: unknown; recipes?: unknown })
          : null;
      const replyStr = typeof cloudData?.reply === "string" ? cloudData.reply : "";
      const rawRecipes = Array.isArray(cloudData?.recipes) ? cloudData.recipes : [];
      const safeOnline = rawRecipes
        .map((raw, index) => sanitizeCloudRecipe(raw, index))
        .filter((r): r is DiscoveredOnlineRecipe => r !== null)
        .filter(isNew)
        .filter((r) => ![r.title, ...r.steps].some((part) => UNVERIFIED_NUTRITION.test(part)))
        .filter((r) =>
          onlineRecipeMatchesPreferences(r.title, r.category, r.ingredients, diet, exclusions, r.steps),
        );
      if (replyStr || safeOnline.length > 0) {
        const cloudSuggestions: MikeRecipeSuggestion[] = [
          ...safeOnline.slice(0, 3),
          ...rankedCurated.slice(0, 1),
        ];
        const suggestions = distinctRecipes(cloudSuggestions.filter((item) => matches(item)));
        report("Checked those recipes against your request and preferences…");
        return finish({
          reply: suggestions.length < cloudSuggestions.length || suggestions.length === 0
            ? buildSafeSummary(suggestions, diet, exclusions)
            : finalizeAiReply(replyStr, suggestions, diet, exclusions),
          suggestions, searchedOnline: true, usedCloudAi: true,
        });
      }
    } catch (err) {
      if (isAbortError(err)) throw err;
      // Gracefully fall through to free on-device NLU + live TheMealDB search
    }
  }

  // Always search TheMealDB live for fresh recipes beyond our 16 curated USDA meals
  if (!onlineFetched) {
    try {
      report("Searching online recipes…");
      onlineRecipes = await searchTheMealDb(intent, diet, exclusions, signal);
    } catch (err) {
      if (isAbortError(err)) throw err;
      onlineError = true;
    }
  }
  onlineRecipes = onlineRecipes.filter((item) => matches(item));

  // Prefer fresh online results alongside USDA-verified matches (up to 4 cards total)
  const shownOnline = onlineRecipes.slice(0, 2);
  const shownCurated = rankedCurated.slice(0, 2);
  const suggestions: MikeRecipeSuggestion[] =
    intent.keywords.length > 0 && shownOnline.length > 0
      ? [...shownOnline, ...shownCurated]
      : [...shownCurated, ...shownOnline];
  const matchesForReply = distinctRecipes(suggestions);
  const onlineCount = matchesForReply.filter((item) => item.kind === "online").length;
  const curatedCount = matchesForReply.length - onlineCount;

  const displayLabel = (params.displayPrompt ?? trimmed).trim() || trimmed;
  const prefNote = buildPrefNote(diet, exclusions);
  const quickNote =
    intent.quickOnly && /\b(faster|quicker)\b/i.test(trimmed)
      ? " Showing quicker options."
      : "";

  const nutrientNote =
    intent.requestedNutrients.length > 0
      ? ` Prioritizing ${intent.requestedNutrients.map((n) => NUTRIENT_MAP[n].label).join(" & ")}.`
      : "";

  let reply: string;
  if (matchesForReply.length === 0) {
    reply = seen.size > 0
      ? "I’m out of new matches for that request. Try another ingredient or meal."
      : onlineError
      ? `I couldn't reach online recipes right now and didn't find a match for "${displayLabel}" under your current preferences. Try asking for an ingredient like "tofu", "oats", or "sweet potato".`
      : `I searched online and my USDA library for "${displayLabel}", but nothing matched your request and food preferences.${prefNote} Try another ingredient or cuisine!`;
  } else if (onlineCount > 0 && curatedCount > 0) {
    reply = `I found ${onlineCount} fresh online recipe${onlineCount === 1 ? "" : "s"} plus ${curatedCount} USDA-verified meal${curatedCount === 1 ? "" : "s"} you can log in one tap.${quickNote}${nutrientNote}${prefNote}`;
  } else if (onlineCount > 0) {
    reply = `I found ${onlineCount} fresh online recipe${onlineCount === 1 ? "" : "s"} for "${displayLabel}".${quickNote}${prefNote}`;
  } else if (onlineError) {
    reply = `Online search is offline right now. I found ${curatedCount} USDA-verified meal${curatedCount === 1 ? "" : "s"} that match.${quickNote}${nutrientNote}${prefNote}`;
  } else {
    reply = `Here ${curatedCount === 1 ? "is a USDA-verified meal" : `are ${curatedCount} USDA-verified meals`} that match your request.${quickNote}${nutrientNote}${prefNote}`;
  }

  report("Kept the recipes that match your request and preferences…");
  return finish({ reply, suggestions: matchesForReply, searchedOnline: true, onlineError, usedCloudAi: false });
}
