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
import { didFoodModeSwitch, foodModeMealSlot, normalizeFoodMode } from "./foodModes";
import { matchesRecipePreferences, suggestMealRecipes, type EvaluatedMealRecipe } from "./mealRecipes";
import type { MikeChatContext } from "./mikeChat";
import type { NutritionProfile } from "./nutrientReference";
import type { MealSlot } from "./nutrition";
import { readStoredSession, readSupabaseConfig } from "./supabaseAuth";
import { hasCompletePlanNutrition } from "./weeklyMealPlan";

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
  mealSlots?: MealSlot[];
  ingredients: string[];
  steps: string[];
  sourceUrl?: string;
  sourceName: string;
  /** Total prep + cook time the SOURCE reported, in minutes. */
  prepMinutes?: number;
  /** Calories the SOURCE estimated. Never USDA-verified. */
  estimatedCalories?: number;
  /** Where the calorie number came from. Web sources are always estimates. */
  nutritionBasis?: "source-estimate" | "usda-myplate";
  /** Exact grams of protein the SOURCE published. Never inferred. */
  proteinGrams?: number;
  /** Exact grams of carbohydrate the SOURCE published. Never inferred. */
  carbGrams?: number;
  /** Exact grams of total fat the SOURCE published. Never inferred. */
  fatGrams?: number;
  /** Exact grams of dietary fiber the SOURCE published. Never inferred. */
  fiberGrams?: number;
  /** Vitamins and minerals the SOURCE published, with their own units. */
  micronutrients?: Array<{
    id: NutrientId;
    label: string;
    amount: number;
    unit: string;
    pctOfReference?: number;
  }>;
}

/**
 * The one shape every provider (on-device model, cloud proxy) is allowed to
 * see about a recipe card.
 *
 * It is a PROJECTION of a card that already cleared the fail-closed dietary
 * and allergen filters and the numeric budgets — never a free-form recipe
 * object — so a provider can only ever talk about dishes Mike is actually
 * showing.
 */
export interface RecipeCandidate {
  id: string;
  title: string;
  calories?: number;
  proteinGrams?: number;
  carbGrams?: number;
  fatGrams?: number;
  fiberGrams?: number;
  prepMinutes?: number;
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
  /** Soft freshness list: skipped on the first pass (e.g. after switching modes) and relaxed only if zero unseen matches exist. */
  preferFreshRecipeIds?: readonly string[];
  /**
   * The cards Mike showed in the latest preceding turn.
   *
   * A coaching follow-up ("?", "why?", "try again") uses these to explain
   * the ACTUAL picks instead of searching again. An EMPTY array is a
   * meaningful value: it says "Mike showed nothing last time".
   */
  previousSuggestions?: readonly MikeRecipeSuggestion[];
  /** Today's diary context, shared with the on-device model and the cloud. */
  context?: MikeChatContext;
  signal?: AbortSignal;
  lookingFor?: string;
  /** Food mode active on the preceding turn, used to detect mode switches. */
  previousLookingFor?: string;
  /** Explicitly signals that the user switched food modes before this turn. */
  modeSwitched?: boolean;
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
  disableRedirects?: boolean;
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

/** Statuses worth one more try: a gateway hiccup, a rate limit, a timeout. */
const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Whether a failed request is worth ONE more try.
 *
 * A dead socket, a timeout and a gateway error are transient and often pass
 * on the next attempt. A caller abort and a 4xx are not: the person asked to
 * stop, or the request itself is wrong, and repeating it helps nobody.
 */
function isTransientFetchError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (err instanceof DOMException && err.name === "TimeoutError") return true;
  if (err instanceof TypeError) return true;
  const message = err instanceof Error ? err.message : String(err ?? "");
  const status = Number(message.match(/^HTTP (\d{3})$/)?.[1] ?? Number.NaN);
  return TRANSIENT_STATUS.has(status);
}

interface FetchJsonOptions {
  method?: "GET" | "POST";
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Extra request headers (e.g. the anon key and the user's own JWT). */
  headers?: Record<string, string>;
  /** Redirect policy for the web fetch. `manual` never follows a redirect. */
  redirect?: "follow" | "manual" | "error";
}

async function fetchJsonOnce<T>(
  url: string,
  options: FetchJsonOptions,
): Promise<T> {
  const { method = "GET", body, signal, timeoutMs = 6500, headers, redirect } = options;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const requestHeaders: Record<string, string> = {
    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    Accept: "application/json",
    ...(headers ?? {}),
  };
  const nativeHttp = getNativeCapacitorHttp();
  if (nativeHttp) {
    const resp = await raceWithAbort(
      nativeHttp({
        method,
        url,
        headers: requestHeaders,
        ...(body !== undefined ? { data: body } : {}),
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
        ...(redirect === "manual" || redirect === "error" ? { disableRedirects: true } : {}),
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
      headers: requestHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(redirect ? { redirect } : {}),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onCallerAbort);
  }
}

/**
 * One JSON request with ONE bounded retry.
 *
 * A transient failure (dead socket, gateway error, rate limit) gets a
 * single second attempt — never more, so a broken network can never turn
 * into a pile of doomed timeouts. An abort is never retried, and a POST is
 * never repeated.
 */
async function fetchJson<T>(
  url: string,
  options: FetchJsonOptions = {},
): Promise<T> {
  const { method = "GET", body, signal, timeoutMs = 6500 } = options;
  try {
    return await fetchJsonOnce<T>(url, { method, body, signal, timeoutMs, headers: options.headers, redirect: options.redirect });
  } catch (err) {
    if (method !== "GET") throw err;
    if (signal?.aborted) throw err;
    if (!isTransientFetchError(err)) throw err;
    return await fetchJsonOnce<T>(url, { method, body, signal, timeoutMs, headers: options.headers, redirect: options.redirect });
  }
}

function configuredRecipeAiUrl(): string | null {
  // Static `import.meta.env.VITE_*` property access is required so Vite
  // inlines the public endpoint URL into production web & Capacitor bundles.
  const fromVite =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env.VITE_RECIPE_AI_URL as string | undefined)?.trim()
      : undefined;
  if (fromVite) return fromVite;
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const fromProc = proc?.env?.VITE_RECIPE_AI_URL?.trim();
  return fromProc || null;
}

function guestCloudAllowed(): boolean {
  const fromVite =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env.VITE_RECIPE_AI_ALLOW_GUEST as string | undefined)?.trim().toLowerCase()
      : undefined;
  if (fromVite === "true") return true;
  if (fromVite === "false") return false;
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.VITE_RECIPE_AI_ALLOW_GUEST?.trim().toLowerCase() === "true";
}

interface ParsedIntent extends NumericClauses {
  mealSlot?: MealSlot;
  /** True when the slot was carried over from a previous turn (never an
   *  explicit slot in THIS prompt). Apple Intelligence may override it. */
  mealSlotInherited?: boolean;
  quickOnly: boolean;
  maxPrepMinutes?: number;
  alternatives: boolean;
  highProtein: boolean;
  highFiber: boolean;
  /** "low carb", "keto", "carb conscious" — a soft preference for meals with
   *  fewer carbohydrates, honoured by sorting the matching meals by carbs. */
  lowCarb: boolean;
  /** "low fat", "lean" — a soft preference for meals with less fat. */
  lowFat: boolean;
  /** Active "vitamin boost" food mode — prioritize vitamin/mineral density. */
  vitaminBoost?: boolean;
  requestedNutrients: NutrientId[];
  keywords: string[];
  searchTerms: string[];
  /** Conversational filler recognised in the prompt ("things", "cook", …). */
  casualTerms: string[];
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
  // Macro vocabulary. These describe HOW MUCH of a macro, never WHAT to cook,
  // so they must never become an ingredient search term (?q=carbs is a bug).
  "carb", "carbs", "carbohydrate", "carbohydrates", "fat", "fats", "macro", "macros", "net",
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
  "light-meal", "quick-and-easy", "post-workout", "pre-workout", "postworkout",
  "carb-conscious", "protein-rich", "calorie-controlled",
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

/**
 * A quantity with a unit ("50g", "100 kcal", "2 tbsp") is a MEASUREMENT of
 * something, never an ingredient. Without this, "under 50g carbs" would leak
 * "50g" into the search terms and no meal could ever match.
 */
const MEASUREMENT_TOKEN_RE =
  /^\d+(?:[.,]\d+)?\s*(?:[-–]\s*\d+(?:[.,]\d+)?\s*)?(?:g|grams?|gm|mg|mcg|kg|kilograms?|oz|ounces?|lb|lbs|ml|l|litres?|liters?|kcal|cals?|calories?|tbsp|tsp|tbsps|tsps|cups?|serving|servings|pieces?|slices?)$/i;

/** A bare number on its own ("500", "30", "120") is never an ingredient. */
const BARE_NUMBER_RE = /^\d+(?:[.,]\d+)?$/;

/** Every spelling of the calorie unit. The longest alternatives come first so
 *  "kcal" is never read as "cal" plus "ories". */
const CALORIE_UNIT = "(?:kcals?|calories?|cals?)";

/** The protein unit ("30 g", "30g", "30 grams"). */
const GRAM_UNIT = "(?:grams?|gm|g)";

/** The carbohydrate word, optionally prefixed with "net". */
const CARB_UNIT = "(?:net\\s+)?(?:carbs?|carbohydrates?)";

/** The fat word ("fat", "fats"). */
const FAT_UNIT = "(?:fats?)";

/** An optional gram unit between the number and the nutrient word. */
const GRAM_OPTIONAL = "(?:(?:g|grams?|gm)\\s*)?";

/** Qualifiers that turn a number into a hard cap. */
const CAP_QUALIFIER = "(?:under|below|less\\s+than|at\\s+most|no\\s+more\\s+than|maximum\\s+of|max(?:imum)?)";

/** Qualifiers that turn a number into a hard floor. */
const FLOOR_QUALIFIER = "(?:over|above|at\\s+least|more\\s+than|minimum\\s+of|min(?:imum)?)";

/** Qualifiers that turn a number into a soft target. */
const TARGET_QUALIFIER = "(?:around|about|approx\\.?|approximately|roughly|nearly|close\\s+to|near|circa)";

/** Connectors, qualifiers and style words. They describe HOW the person wants
 *  the food — never WHAT it is — so they must never become a search term. */
const FILLER_TOKENS = new Set([
  // Calorie words that survive the numeric clause strip.
  "cal", "cals", "kcal", "kcals", "calorie", "calories",
  // Softeners and qualifiers in front of a number.
  "while", "around", "about", "approx", "approximately", "roughly", "nearly", "close",
  // Connectors and verbs.
  "keeping", "keep", "stay", "staying", "hitting", "hit", "between",
  "option", "options", "style", "type", "kind", "trying", "actually",
  // Style words.
  "best", "great", "solid", "hearty", "filling", "light", "fresh", "warm", "cold", "hot",
  "sweet", "savory", "savoury",
]);

/**
 * Conversational filler: how people actually talk about food when they are
 * not naming a dish, an ingredient or a constraint.
 *
 * "Give me some good breakfast THINGS that are quick to COOK" must still read
 * as "breakfast, quick, around 500 calories" — never as an ingredient search
 * for "things" or "cook". Every word here describes the REQUEST, never the
 * food, so it is dropped before a keyword or a search term is built.
 *
 * A deliberate ingredient ("oats", "tofu", "salmon") is never in this list,
 * so a real ingredient is never lost.
 */
const CONVERSATIONAL_FILLER_TOKENS = new Set([
  // Nouns that stand in for a dish.
  "thing", "things", "stuff",
  // Cooking verbs (the request, not an ingredient).
  "cook", "cooking", "cooked", "bake", "baking",
  "prep", "prepping", "prepare", "ready", "grab", "whip", "throw", "together",
  // Portion / quantity talk.
  "packed", "loaded", "lots", "lot", "plenty", "ton", "tons",
  "few", "couple", "several",
  // Planning talk.
  "menu", "plan", "plate", "plates", "pick", "picks", "choice", "choices", "list",
  // Where and when the food is eaten.
  "gym", "workout", "office", "home", "work", "day", "days", "week", "time",
  // Degree and quantity adverbs.
  "bit", "little", "much", "many", "way", "ways",
  // Grammatical glue.
  "going", "using", "use", "used", "got", "left", "still", "even", "also", "plus",
  "pretty", "quite", "too", "well", "then", "now", "right", "here", "there",
  "where", "when", "they", "them", "their", "this", "these", "those",
  "into", "onto", "after", "before", "during", "because", "since",
  // Judgement words.
  "proper", "decent", "clean", "real", "actual",
]);

/**
 * Tokens that are known to be non-ingredient / conversational.
 *
 * Used by the zero-result broadening: only these may ever be dropped from a
 * search, never a deliberate ingredient and never an explicit cap.
 */
const SOFT_DESCRIPTORS = new Set(["delightful", "dependable", "tasting", "convenient", "wholesome"]);

/** A style word that also opens a real ingredient name ("sweet potato",
 *  "hot sauce") stays, so the ingredient is never lost. */
const STYLE_WORD_KEEPERS = new Set([
  "potato", "potatoes", "sauce", "corn", "pepper", "peppers", "dog", "dogs",
]);

interface NumericClauses {
  targetCalories?: number;
  maxCalories?: number;
  minCalories?: number;
  minProteinGrams?: number;
  maxCaloriesExclusive?: boolean;
  minCaloriesExclusive?: boolean;
  /** Hard carbohydrate cap in grams ("under 100 carbs", "below 40g carbs"). */
  maxCarbs?: number;
  maxCarbsExclusive?: boolean;
  /** Hard carbohydrate floor in grams ("over 30g carbs"). */
  minCarbs?: number;
  minCarbsExclusive?: boolean;
  /** Soft carbohydrate target in grams ("around 50g carbs"). */
  targetCarbs?: number;
  /** Hard fat cap in grams ("under 20g fat"). */
  maxFat?: number;
  maxFatExclusive?: boolean;
}

/**
 * Read every numeric clause out of a prompt and report what it said.
 *
 * The clauses are consumed in order of how specific they are, so the most
 * meaningful reading wins: "between 400 and 600 calories" beats "600
 * calories", and "under 400 calories" beats "400 calories".
 *
 * A qualifier turns a bare number into a hard cap ("under", "less than",
 * "at most", "no more than"), a hard floor ("over", "at least", "more
 * than") or a soft target ("around", "about", "approximately", "roughly",
 * "nearly", "close to", "~"). A bare number with no qualifier is a soft
 * target too — "a 500 cal breakfast" means "near 500 calories".
 */
function parseNumericClauses(text: string): { clauses: NumericClauses; rest: string } {
  let rest = text;
  const clauses: NumericClauses = {};

  const consume = (pattern: RegExp, assign: (match: RegExpMatchArray) => void) => {
    const match = rest.match(pattern);
    if (!match || match.index === undefined) return;
    assign(match);
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
  };

  /** Every occurrence of a clause, so "under 50g carbs and under 30g fat"
   *  leaves neither phrase behind as a search term. */
  const consumeAll = (pattern: RegExp, assign: (match: RegExpMatchArray) => void) => {
    const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
    for (let guard = 0; guard < 24; guard++) {
      // `exec` (not `String.match`) is what reports the match INDEX.
      global.lastIndex = 0;
      const match = global.exec(rest);
      if (!match || match.index === undefined) return;
      assign(match);
      rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
    }
  };

  consume(
    new RegExp(
      `\\bbetween\\s+(?:of\\s+)?(\\d{1,4})\\s*(?:and|to|-|–)\\s*(\\d{1,4})\\s*(?:${CALORIE_UNIT})\\b`,
    ),
    (m) => {
      const low = Number(m[1]);
      const high = Number(m[2]);
      clauses.minCalories = Math.min(low, high);
      clauses.maxCalories = Math.max(low, high);
    },
  );
  consume(
    new RegExp(
      `\\b(under|below|less\\s+than|at\\s+most|no\\s+more\\s+than|maximum\\s+of|max(?:imum)?)\\s+(?:of\\s+)?(\\d{1,4})\\s*(?:${CALORIE_UNIT})\\b`,
    ),
    (m) => {
      clauses.maxCalories = Number(m[2]);
      clauses.maxCaloriesExclusive = /^(?:under|below|less)/.test(m[1]);
    },
  );
  consume(
    new RegExp(
      `\\b(over|above|at\\s+least|more\\s+than|minimum\\s+of|min(?:imum)?)\\s+(?:of\\s+)?(\\d{1,4})\\s*(?:${CALORIE_UNIT})\\b`,
    ),
    (m) => {
      clauses.minCalories = Number(m[2]);
      clauses.minCaloriesExclusive = /^(?:over|above|more)/.test(m[1]);
    },
  );
  consume(
    new RegExp(
      `(?:\\b(?:around|about|approx\\.?|approximately|roughly|nearly|close\\s+to|near|circa)\\s*(?:of\\s+)?|~)(\\d{1,4})\\s*(?:${CALORIE_UNIT})\\b`,
    ),
    (m) => {
      clauses.targetCalories = Number(m[1]);
    },
  );
  consume(
    new RegExp(`\\b(\\d{1,4})\\s*(?:${CALORIE_UNIT})\\b`),
    (m) => {
      if (clauses.targetCalories == null) clauses.targetCalories = Number(m[1]);
    },
  );
  consume(
    new RegExp(
      `\\b(?:at\\s+least|over|more\\s+than|minimum\\s+of|min(?:imum)?)?\\s*(?:of\\s+)?(\\d{1,3})\\s*(?:${GRAM_UNIT})\\s*(?:of\\s+)?protein\\b`,
    ),
    (m) => {
      clauses.minProteinGrams = Number(m[1]);
    },
  );
  consume(
    new RegExp(`\\bprotein\\s+(?:of\\s+)?(\\d{1,3})\\s*(?:${GRAM_UNIT})\\b`),
    (m) => {
      if (clauses.minProteinGrams == null) clauses.minProteinGrams = Number(m[1]);
    },
  );

  // ── Carbohydrate and fat budgets ──────────────────────────────────────────
  // These are read (and REMOVED) before the prompt is tokenized, so a phrase
  // like "under 100 carbs" can never leak into a keyword or a search term.
  consumeAll(
    new RegExp(`\\b(${CAP_QUALIFIER})\\s+(?:of\\s+)?(\\d{1,4})\\s*${GRAM_OPTIONAL}${CARB_UNIT}\\b`),
    (m) => {
      clauses.maxCarbs = Number(m[2]);
      clauses.maxCarbsExclusive = /^(?:under|below|less)/.test(m[1]);
    },
  );
  consumeAll(
    new RegExp(`\\b(${FLOOR_QUALIFIER})\\s+(?:of\\s+)?(\\d{1,4})\\s*${GRAM_OPTIONAL}${CARB_UNIT}\\b`),
    (m) => {
      clauses.minCarbs = Number(m[2]);
      clauses.minCarbsExclusive = /^(?:over|above|more)/.test(m[1]);
    },
  );
  consumeAll(
    new RegExp(`(?:\\b(${TARGET_QUALIFIER})\\s*(?:of\\s+)?|~)(\\d{1,4})\\s*${GRAM_OPTIONAL}${CARB_UNIT}\\b`),
    (m) => {
      if (clauses.targetCarbs == null) clauses.targetCarbs = Number(m[2]);
    },
  );
  consumeAll(
    new RegExp(`\\b(\\d{1,4})\\s*${GRAM_OPTIONAL}${CARB_UNIT}\\b`),
    (m) => {
      if (clauses.targetCarbs == null) clauses.targetCarbs = Number(m[1]);
    },
  );
  consumeAll(
    new RegExp(`\\b(${CAP_QUALIFIER})\\s+(?:of\\s+)?(\\d{1,4})\\s*${GRAM_OPTIONAL}${FAT_UNIT}\\b`),
    (m) => {
      clauses.maxFat = Number(m[2]);
      clauses.maxFatExclusive = /^(?:under|below|less)/.test(m[1]);
    },
  );

  return { clauses, rest };
}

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
 *
 * Bare numbers ("500") and filler words ("while", "around", "cals",
 * "best", "hearty") are removed too: they describe the request, never an
 * ingredient worth searching a recipe database for. The same is true for
 * everyday conversational filler ("things", "stuff", "cook", "prepped",
 * "packed", "gym", "tonight") — it describes HOW the person is talking, never
 * WHAT to cook, so it never becomes a keyword or a search term.
 */
function tokenizePromptDetailed(lower: string): { keywords: string[]; casual: string[] } {
  const positiveOnly = lower.replace(PROMPT_EXCLUSION_CLAUSE_RE, " ");
  const rawTokens = positiveOnly.replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  const casual: string[] = [];
  const noteCasual = (token: string) => {
    if (!casual.includes(token)) casual.push(token);
  };
  for (let index = 0; index < rawTokens.length; index++) {
    const raw = rawTokens[index];
    if (raw.length < 3) continue;
    if (DURATION_TOKEN_RE.test(raw)) continue;
    if (MEASUREMENT_TOKEN_RE.test(raw)) continue;
    if (MODIFIER_TOKENS.has(raw)) continue;
    if (UNIT_TOKENS.has(raw)) continue;
    if (BARE_NUMBER_RE.test(raw)) continue;
    if (CONVERSATIONAL_FILLER_TOKENS.has(raw)) {
      // Conversational filler is remembered (so a zero-result search knows it
      // may broaden) but never becomes a keyword or a search term.
      noteCasual(raw);
      continue;
    }
    if (FILLER_TOKENS.has(raw)) {
      // "sweet potato" / "hot sauce": a style word that opens a real
      // ingredient name stays, so the ingredient is never lost.
      const next = rawTokens[index + 1];
      if (next && STYLE_WORD_KEEPERS.has(next)) out.push(raw);
      continue;
    }
    if (raw.includes("-")) {
      for (const part of raw.split("-")) {
        if (part.length < 3) continue;
        if (/^\d+$/.test(part)) continue;
        if (STOP_WORDS.has(part)) continue;
        if (MODIFIER_TOKENS.has(part)) continue;
        if (UNIT_TOKENS.has(part)) continue;
        if (FILLER_TOKENS.has(part)) continue;
        if (CONVERSATIONAL_FILLER_TOKENS.has(part)) {
          noteCasual(part);
          continue;
        }
        if (DURATION_TOKEN_RE.test(part)) continue;
        if (MEASUREMENT_TOKEN_RE.test(part)) continue;
        out.push(part);
      }
      continue;
    }
    if (STOP_WORDS.has(raw)) continue;
    out.push(raw);
  }
  return { keywords: out, casual };
}

/** Just the deliberate tokens of a prompt. */
function tokenizePrompt(lower: string): string[] {
  return tokenizePromptDetailed(lower).keywords;
}

export function parseRecipeIntent(rawPrompt: string): ParsedIntent {
  const lower = rawPrompt.toLowerCase();
  // Every numeric clause ("around 500 cals", "30g protein") is read first and
  // taken out of the text, so it can never leak into a keyword or a search
  // term.
  const { clauses, rest } = parseNumericClauses(lower);
  let mealSlot: MealSlot | undefined;
  if (/\b(breakfast|morning|brunch)\b/.test(lower)) mealSlot = "breakfast";
  else if (/\b(lunch|midday|noon)\b/.test(lower)) mealSlot = "lunch";
  else if (/\b(dinner|supper|tonight|evening)\b/.test(lower)) mealSlot = "dinner";
  else if (/\b(snack|snacks|bite|afternoon)\b/.test(lower)) mealSlot = "snacks";

  const duration = lower.match(/\b(\d+)\s*[- ]?\s*(?:min(?:ute)?s?)\b/);
  const maxPrepMinutes = duration ? Number(duration[1]) : undefined;
  const quickOnly =
    maxPrepMinutes !== undefined ||
    /\b(quick|quicker|fast|faster|easy|5\s*min|10\s*min|15\s*min|under\s*15\s*min|busy|no[\s-]?cook)\b/.test(lower);
  const highProtein = /\b(high[\s-]?protein|protein|filling|post[\s-]?workout|muscle)\b/.test(lower);
  const highFiber = /\b(fiber|fibre|gut|digestion)\b/.test(lower);
  // Style flags: a soft "go lower on this macro" preference. An explicit
  // gram budget ("under 100 carbs") is a hard cap and always wins.
  const lowCarb = /\b(low[\s-]?carb|keto|carb[\s-]?conscious)\b/i.test(lower);
  const lowFat = /\b(low[\s-]?fat|lean)\b/i.test(lower);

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

  const { keywords: tokens, casual: casualTerms } = tokenizePromptDetailed(rest);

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
    lowCarb,
    lowFat,
    requestedNutrients,
    keywords,
    searchTerms,
    casualTerms,
    cuisineTerm,
    ...clauses,
  };
}

/**
 * An AI search term is only usable when it still names something to cook
 * after every numeric clause and filler word has been removed. "500 cals"
 * or "quick breakfast" describe the request; they are not ingredients.
 */
function sanitizeSearchTerm(term: string): string | null {
  const { rest } = parseNumericClauses(term.toLowerCase());
  const cleaned = rest.replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  if (tokenizePrompt(cleaned).length === 0) return null;
  return cleaned;
}

/** The AI's own terms, kept only when they still name something to cook. */
function sanitizeSearchTerms(terms: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const term of terms) {
    const clean = sanitizeSearchTerm(term);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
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
  strYoutube?: string;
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
    // A short step still carries an allergen ("Add milk."), so NO step is
    // dropped before the fail-closed filter gets to see it.
    .filter((s) => s.length >= 4);

  const steps =
    rawSteps.length > 0
      ? rawSteps
      : ["Prepare and cook the listed ingredients until tender and nicely seasoned, then serve warm."];

  // The direct link to the recipe: the publisher's own page first, the
  // video second, and TheMealDB's own recipe page as the last resort — so a
  // card always leads somewhere real.
  const publisher = (meal.strSource ?? "").trim();
  const video = (meal.strYoutube ?? "").trim();
  const sourceUrl =
    publisher && /^https?:\/\//i.test(publisher)
      ? publisher
      : video && /^https?:\/\//i.test(video)
        ? video
        : `https://www.themealdb.com/meal/${encodeURIComponent(id)}`;
  return {
    kind: "online",
    id: `themealdb-${id}`,
    title,
    image,
    category: meal.strCategory?.trim() || "Recipe",
    area: meal.strArea?.trim() || undefined,
    ingredients,
    steps,
    sourceUrl,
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

  if (intent.mealSlot === "breakfast") push("Breakfast");
  if (diet === "vegan") push("Vegan");
  else if (diet === "vegetarian") push("Vegetarian");

  if (intent.mealSlot === "snacks") push("Miscellaneous");

  if (/\b(pasta|spaghetti|macaroni|penne|lasagna|fettuccine|linguine|noodles?)\b/i.test(haystack)) {
    push("Pasta");
  }

  if (intent.mealSlot !== "breakfast" && (intent.highProtein || intent.mealSlot === "dinner" || intent.mealSlot === "lunch")) {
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
  avoidIds?: ReadonlySet<string>,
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

  const directSafeCount = safeFromCollected().length;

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

  // A broad request browses the meal category and relevant protein ingredients
  // together. Explicit ingredient lookups remain tied to that ingredient.
  const proteinTerms = intent.highProtein ? proteinIngredientSearches(intent.mealSlot, diet, exclusions) : [];
  const ingredientTerms = terms.length > 0 ? terms : proteinTerms;
  const lookupFilters = async (filters: readonly { key: "c" | "i"; value: string; limit: number }[]) => {
    const lists = await Promise.allSettled(filters.map(({ key, value }) =>
      fetchJson<{ meals?: Array<{ idMeal?: string }> | null }>(
        `${MEALDB_BASE}/filter.php?${key}=${encodeURIComponent(value)}`, { signal },
      ),
    ));
    attempted += lists.length;
    const ids = new Set<string>();
    for (const [index, list] of lists.entries()) {
      if (list.status === "rejected") {
        recordRejection(list.reason);
        continue;
      }
      succeeded += 1;
      if (!Array.isArray(list.value?.meals)) continue;
      const available = list.value.meals
        .map((meal) => meal?.idMeal)
        .filter((id): id is string => Boolean(id && !collected.has(id) && !ids.has(id)));
      const ordered = avoidIds?.size
        ? [
            ...available.filter((id) => !avoidIds.has(`themealdb-${id}`)),
            ...available.filter((id) => avoidIds.has(`themealdb-${id}`)),
          ]
        : available;
      for (const id of ordered.slice(0, filters[index].limit)) ids.add(id);
    }
    await hydrate([...ids]);
  };

  const ingredients = ingredientTerms.map((value) => ({ key: "i" as const, value, limit: 2 }));
  const categories = smartCategories(intent, diet, exclusions).map((value) => ({
    key: "c" as const, value, limit: value === "Breakfast" ? 6 : 4,
  }));
  if (terms.length === 0) {
    await lookupFilters([...categories, ...ingredients]);
  } else if (directSafeCount < 3) {
    await lookupFilters(ingredients);
    if (collected.size === 0 && MEALDB_CATEGORY_BY_CUE.some(([re]) => re.test(terms.join(" ")))) {
      await lookupFilters(categories.filter(({ value }) => value !== "Miscellaneous"));
    }
  }

  if (attempted > 0 && succeeded === 0 && firstNetworkError !== null) throw firstNetworkError;
  return safeFromCollected();
}

/* ── DummyJSON: a second, independent free recipe source ─────────────────── */

const DUMMYJSON_BASE = "https://dummyjson.com/recipes";

/** The meal-type slug DummyJSON uses for each of our meal slots. */
const DUMMYJSON_MEAL_TYPE: Readonly<Record<MealSlot, string>> = {
  breakfast: "Breakfast",
  lunch: "Lunch",
  dinner: "Dinner",
  snacks: "Snack",
};

interface DummyJsonRecipe {
  id?: number | string;
  name?: string;
  image?: string;
  cuisine?: string;
  category?: string;
  mealType?: string[];
  tags?: string[];
  ingredients?: string[];
  instructions?: string[];
  prepTimeMinutes?: number;
  cookTimeMinutes?: number;
  caloriesPerServing?: number;
  [key: string]: unknown;
}

/**
 * Map one DummyJSON record onto our own online-recipe shape.
 *
 * The calories are the SOURCE'S OWN ESTIMATE — never a USDA-verified number —
 * and the prep time is the source's own prep + cook total. Nothing is
 * inferred: a recipe with no reported calories simply has none, and no
 * protein is ever guessed from its ingredient list.
 */
function parseDummyJsonRecord(recipe: DummyJsonRecipe, requestedSlot?: MealSlot): DiscoveredOnlineRecipe | null {
  if (!recipe || typeof recipe !== "object") return null;
  const title = typeof recipe.name === "string" ? recipe.name.trim() : "";
  if (!title || !Array.isArray(recipe.ingredients) || !Array.isArray(recipe.instructions)) return null;
  if ([...recipe.ingredients, ...recipe.instructions].some((part) => typeof part !== "string")) return null;
  const ingredients = recipe.ingredients.map((ingredient) => ingredient.trim()).filter(Boolean);
  const steps = recipe.instructions.map((step) => step.trim()).filter(Boolean);
  if (ingredients.length === 0 || steps.length === 0) return null;

  const mealTypes = Array.isArray(recipe.mealType)
    ? recipe.mealType.filter((type) => typeof type === "string").map((type) => type.trim().toLowerCase())
    : [];
  const mealSlots = (Object.keys(DUMMYJSON_MEAL_TYPE) as MealSlot[]).filter((slot) => {
    const type = DUMMYJSON_MEAL_TYPE[slot].toLowerCase();
    return mealTypes.includes(type) || (slot === "snacks" && mealTypes.includes("snacks"));
  });
  if (requestedSlot && !mealSlots.includes(requestedSlot)) return null;
  const category = requestedSlot ? DUMMYJSON_MEAL_TYPE[requestedSlot]
    : mealSlots[0] ? DUMMYJSON_MEAL_TYPE[mealSlots[0]] : "Recipe";

  const prep = recipe.prepTimeMinutes;
  const cook = recipe.cookTimeMinutes;
  const prepMinutes = typeof prep === "number" && typeof cook === "number" &&
    Number.isFinite(prep) && Number.isFinite(cook) && prep >= 0 && cook >= 0 ? prep + cook : undefined;
  const calories = recipe.caloriesPerServing;
  const estimatedCalories = typeof calories === "number" && Number.isFinite(calories) && calories > 0 ? calories : undefined;
  const image = typeof recipe.image === "string" && /^https?:\/\//i.test(recipe.image.trim()) ? recipe.image.trim() : "";
  const area = typeof recipe.cuisine === "string" ? recipe.cuisine.trim() || undefined : undefined;
  const id = recipe.id != null ? String(recipe.id) : aiRecipeId(title);

  return {
    kind: "online", id: `dummyjson-${id}`, title, image, category, area, mealSlots, ingredients, steps,
    sourceUrl: `https://dummyjson.com/recipes/${encodeURIComponent(id)}`,
    sourceName: "DummyJSON", prepMinutes, estimatedCalories,
    ...(estimatedCalories != null ? { nutritionBasis: "source-estimate" as const } : {}),
  };
}

async function searchDummyJson(
  intent: ParsedIntent,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  signal?: AbortSignal,
  termsOverride?: readonly string[],
): Promise<DiscoveredOnlineRecipe[]> {
  const terms = (termsOverride ?? intent.searchTerms).filter(Boolean).slice(0, 2);
  const mealType = intent.mealSlot ? DUMMYJSON_MEAL_TYPE[intent.mealSlot] : undefined;
  const urls = terms.length > 0
    ? terms.map((term) => `${DUMMYJSON_BASE}/search?q=${encodeURIComponent(term)}&limit=12`)
    : [mealType ? `${DUMMYJSON_BASE}/meal-type/${encodeURIComponent(mealType)}?limit=12` : `${DUMMYJSON_BASE}?limit=12`];
  const responses = await Promise.allSettled(
    urls.map((url) => fetchJson<{ recipes?: DummyJsonRecipe[] | null }>(url, { signal })),
  );
  const records: DummyJsonRecipe[] = [];
  let succeeded = false;
  let firstNetworkError: unknown;
  for (const response of responses) {
    if (response.status === "fulfilled") {
      succeeded = true;
      if (Array.isArray(response.value?.recipes)) records.push(...response.value.recipes);
    } else {
      if (isAbortError(response.reason)) throw response.reason;
      firstNetworkError ??= response.reason;
    }
  }
  if (!succeeded) throw firstNetworkError;

  return records
    .map((record) => parseDummyJsonRecord(record, intent.mealSlot))
    .filter((parsed): parsed is DiscoveredOnlineRecipe => Boolean(parsed && onlineRecipeMatchesPreferences(
      parsed.title, parsed.category, parsed.ingredients, diet, exclusions, parsed.steps,
    )));
}

/* ── USDA MyPlate Kitchen (myplate.food) ──────────────────────────────────── */

const MYPLATE_BASE = "https://myplate.food/api/v1";
const MYPLATE_SOURCE_NAME = "USDA MyPlate Kitchen";
/** How many list rows are opened in full for ONE request. */
const MYPLATE_DETAIL_LIMIT = 5;
type MyPlateBudget = { details: number; onDetails: () => void };

interface MyPlateListItem {
  slug?: string;
  name?: string;
  description?: string;
  category?: string | null;
  food_groups?: string[] | null;
  calories?: number | null;
  image_url?: string | null;
  recipe_url?: string | null;
  [key: string]: unknown;
}

interface MyPlateListResponse {
  results?: MyPlateListItem[] | null;
  count?: number;
  total?: number;
}

interface MyPlateIngredient {
  text?: string;
  note?: string | null;
}

interface MyPlateNutritionRow {
  name?: string;
  key?: string;
  amount?: number | null;
  unit?: string | null;
  group?: string | null;
}

interface MyPlateDetail {
  slug?: string;
  name?: string;
  description?: string;
  category?: string | null;
  ingredients?: MyPlateIngredient[] | null;
  directions?: string | string[] | null;
  notes?: string | null;
  nutrition?: MyPlateNutritionRow[] | null;
  image_url?: string | null;
  recipe_url?: string | null;
  prep_time?: number | null;
  total_time?: number | null;
  [key: string]: unknown;
}

/**
 * MyPlate nutrition keys → our nutrient registry.
 *
 * Only the identifiers the source actually publishes are mapped; a key we do
 * not recognise is ignored rather than guessed.
 */
const MYPLATE_NUTRIENT_IDS: Readonly<Record<string, NutrientId>> = {
  calcium: "calcium",
  phosphorus: "phosphorus",
  magnesium: "magnesium",
  iron: "iron",
  zinc: "zinc",
  potassium: "potassium",
  sodium: "sodium",
  copper: "copper",
  manganese: "manganese",
  selenium: "selenium",
  iodine: "iodine",
  fluoride: "fluoride",
  chloride: "chloride",
  molybdenum: "molybdenum",
  chromium: "chromium",
  vitamin_a: "vitaminA",
  vitamin_c: "vitaminC",
  vitamin_d: "vitaminD",
  vitamin_e: "vitaminE",
  vitamin_k: "vitaminK",
  thiamin: "thiamin",
  riboflavin: "riboflavin",
  niacin: "niacin",
  vitamin_b6: "vitaminB6",
  folate: "folateDfe",
  vitamin_b12: "vitaminB12",
  pantothenic_acid: "pantothenicAcid",
  biotin: "biotin",
  choline: "choline",
};

/**
 * Whether a source unit may be read as the canonical unit of a nutrient.
 *
 * Only a COMPATIBLE unit is accepted; a mismatched one is dropped, never
 * converted. MyPlate publishes selenium in milligrams while selenium is
 * carried in micrograms, so a "6 mg" selenium row is a 1000x error if it is
 * converted — it is therefore dropped. The same rule protects Vitamin A
 * (µg RAE) and folate (µg DFE), whose forms are never interchangeable with a
 * plain "mcg".
 */
function unitIsCompatible(canonical: string, source: string | null | undefined): boolean {
  const s = (source ?? "").trim().toLowerCase().replace(/\./g, "");
  const c = canonical.trim().toLowerCase();
  if (!s) return false;
  if (s === c) return true;
  if (c === "g") return s === "g" || s === "gram" || s === "grams";
  if (c === "mg") return s === "mg" || s === "milligram" || s === "milligrams";
  if (c === "mcg") {
    return s === "mcg" || s === "ug" || s === "µg" || s === "microgram" || s === "micrograms";
  }
  if (c === "kcal") return s === "kcal" || s === "cal" || s === "calorie" || s === "calories";
  if (c === "mcg rae") return s === "mcg rae" || s === "ug rae" || s === "µg rae";
  if (c === "mcg dfe") return s === "mcg dfe" || s === "ug dfe" || s === "µg dfe";
  return false;
}

/**
 * Split a MyPlate direction string into readable steps.
 *
 * The live API returns ONE long prose string, so it is split on sentence
 * boundaries (never on a decimal point) and on line breaks.
 */
function splitMyPlateDirections(text: string): string[] {
  const out: string[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let current = "";
    for (let index = 0; index < trimmed.length; index += 1) {
      const char = trimmed[index];
      current += char;
      if (char !== "." && char !== "!" && char !== "?") continue;
      // A sentence ends here only when a new capitalised word follows; a
      // decimal ("1.5 cups") is never a sentence end.
      const next = trimmed.slice(index + 1).match(/^\s+([A-Za-z])/);
      if (!next) continue;
      const step = current.trim();
      if (step) out.push(step);
      current = "";
    }
    const tail = current.trim();
    if (tail) out.push(tail);
  }
  return out.filter((step) => step.length >= 8);
}

function parseMyPlateDirections(directions: unknown): string[] {
  if (Array.isArray(directions)) {
    return directions
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length >= 8);
  }
  if (typeof directions === "string") return splitMyPlateDirections(directions);
  return [];
}

/**
 * Map one MyPlate detail payload onto our own online-recipe shape.
 *
 * Every number is the SOURCE's own published number: calories come from the
 * `total_calories` nutrition row, the macros from their own rows, and the
 * vitamins and minerals from rows whose unit is compatible with our
 * registry. A row that is missing, unitless where a unit is required, or
 * published in a mismatched unit is simply absent — never estimated.
 */
function parseMyPlateDetail(
  detail: MyPlateDetail,
  listItem: MyPlateListItem | undefined,
): DiscoveredOnlineRecipe | null {
  const title = (detail.name ?? listItem?.name ?? "").trim();
  const slug = (detail.slug ?? listItem?.slug ?? "").trim();
  if (!title || !slug) return null;

  const ingredients: string[] = [];
  for (const raw of Array.isArray(detail.ingredients) ? detail.ingredients : []) {
    if (!raw || typeof raw.text !== "string") continue;
    const text = raw.text.trim();
    if (!text) continue;
    const note = typeof raw.note === "string" ? raw.note.trim() : "";
    ingredients.push(note ? `${text} (${note})` : text);
  }
  if (ingredients.length === 0) return null;

  const steps = parseMyPlateDirections(detail.directions);
  if (steps.length === 0) return null;

  let estimatedCalories: number | undefined;
  let proteinGrams: number | undefined;
  let carbGrams: number | undefined;
  let fatGrams: number | undefined;
  let fiberGrams: number | undefined;
  const micronutrients: NonNullable<DiscoveredOnlineRecipe["micronutrients"]> = [];

  for (const row of Array.isArray(detail.nutrition) ? detail.nutrition : []) {
    if (!row || typeof row !== "object") continue;
    const key = typeof row.key === "string" ? row.key.trim().toLowerCase() : "";
    const amount = typeof row.amount === "number" && Number.isFinite(row.amount) ? row.amount : undefined;
    if (!key || amount == null) continue;

    if (key === "total_calories") {
      // The calories row carries no unit.
      if (!row.unit && estimatedCalories == null) estimatedCalories = amount;
      continue;
    }
    if (key === "protein") {
      if (unitIsCompatible("g", row.unit) && proteinGrams == null) proteinGrams = amount;
      continue;
    }
    if (key === "carbohydrates") {
      if (unitIsCompatible("g", row.unit) && carbGrams == null) carbGrams = amount;
      continue;
    }
    if (key === "total_fat") {
      if (unitIsCompatible("g", row.unit) && fatGrams == null) fatGrams = amount;
      continue;
    }
    if (key === "dietary_fiber") {
      if (unitIsCompatible("g", row.unit) && fiberGrams == null) fiberGrams = amount;
      continue;
    }
    const nutrientId = MYPLATE_NUTRIENT_IDS[key];
    if (!nutrientId) continue;
    const def = NUTRIENT_MAP[nutrientId];
    if (!unitIsCompatible(def.unit, row.unit)) continue;
    const dailyValue = def.dailyValue;
    const pct =
      dailyValue && dailyValue > 0 && !def.referenceFormNote
        ? Math.round((amount / dailyValue) * 100)
        : undefined;
    micronutrients.push({
      id: nutrientId,
      label: def.label,
      amount,
      unit: def.unit,
      ...(pct != null ? { pctOfReference: pct } : {}),
    });
  }

  // The list row carries the number and the category when the detail does
  // not — a fallback, never an invention.
  if (estimatedCalories == null && typeof listItem?.calories === "number" && Number.isFinite(listItem.calories)) {
    estimatedCalories = listItem.calories;
  }
  const category =
    (typeof detail.category === "string" && detail.category.trim()) ||
    (typeof listItem?.category === "string" && listItem.category.trim()) ||
    "Recipe";

  // The live detail has no prep_time / total_time, so the time stays
  // UNKNOWN. Speed is never inferred from the wording of the directions.
  const reportedPrep =
    typeof detail.prep_time === "number" && Number.isFinite(detail.prep_time) && detail.prep_time > 0
      ? detail.prep_time
      : typeof detail.total_time === "number" && Number.isFinite(detail.total_time) && detail.total_time > 0
        ? detail.total_time
        : undefined;

  const image = typeof detail.image_url === "string" && /^https?:\/\//i.test(detail.image_url.trim())
    ? detail.image_url.trim()
    : typeof listItem?.image_url === "string" && /^https?:\/\//i.test(listItem.image_url.trim())
      ? listItem.image_url.trim()
      : "";
  const sourceUrl = typeof detail.recipe_url === "string" && /^https?:\/\//i.test(detail.recipe_url.trim())
    ? detail.recipe_url.trim()
    : typeof listItem?.recipe_url === "string" && /^https?:\/\//i.test(listItem.recipe_url.trim())
      ? listItem.recipe_url.trim()
      : undefined;

  return {
    kind: "online",
    id: `myplate-${slug}`,
    title,
    image,
    category,
    ingredients,
    steps,
    ...(sourceUrl ? { sourceUrl } : {}),
    sourceName: MYPLATE_SOURCE_NAME,
    ...(reportedPrep != null ? { prepMinutes: reportedPrep } : {}),
    nutritionBasis: "usda-myplate",
    ...(estimatedCalories != null ? { estimatedCalories } : {}),
    ...(proteinGrams != null ? { proteinGrams } : {}),
    ...(carbGrams != null ? { carbGrams } : {}),
    ...(fatGrams != null ? { fatGrams } : {}),
    ...(fiberGrams != null ? { fiberGrams } : {}),
    ...(micronutrients.length > 0 ? { micronutrients } : {}),
  };
}

// Cache source facts only. Each caller screens these details against its own preferences.
const myPlateCache = new Map<string, DiscoveredOnlineRecipe>();

export function clearMyPlateCache(): void {
  myPlateCache.clear();
}

async function hydrateMyPlateItem(item: MyPlateListItem, budget: MyPlateBudget, signal?: AbortSignal) {
  const slug = item.slug;
  if (!slug) return null;
  const cached = myPlateCache.get(slug);
  if (cached) return cached;
  if (budget.details <= 0) return null;
  budget.details -= 1;
  const detail = await fetchJsonOnce<MyPlateDetail>(`${MYPLATE_BASE}/recipes/${encodeURIComponent(slug)}`, { signal });
  signal?.throwIfAborted();
  const parsed = parseMyPlateDetail(detail, item);
  if (parsed) myPlateCache.set(slug, parsed);
  return parsed;
}

/** How well a MyPlate list row matches the request (slot, protein, keywords). */
function myPlateItemScore(item: MyPlateListItem, intent: ParsedIntent): number {
  const name = (item.name ?? "").toLowerCase();
  const description = (item.description ?? "").toLowerCase();
  const haystack = `${name} ${description}`;
  let score = 0;
  if (intent.mealSlot === "breakfast" && (item.category ?? "").toLowerCase() === "breakfast") score += 40;
  const groups = Array.isArray(item.food_groups)
    ? item.food_groups.map((group) => String(group).toLowerCase())
    : [];
  if (intent.highProtein && groups.includes("protein-foods")) score += 30;
  for (const keyword of intent.keywords) {
    if (haystack.includes(keyword)) score += 25;
  }
  return score;
}

/** The rows worth opening in full: unseen recipes first, then calorie proximity and slot/keywords. */
function prioritizeMyPlateItems(
  items: readonly MyPlateListItem[],
  intent: ParsedIntent,
  avoidIds?: ReadonlySet<string>,
): MyPlateListItem[] {
  const target = intent.targetCalories;
  return [...items]
    .map((item) => ({
      item,
      seen: Boolean(avoidIds && item.slug && avoidIds.has(`myplate-${item.slug}`)),
      score: myPlateItemScore(item, intent),
      distance:
        target != null
          ? calorieDistance(typeof item.calories === "number" ? item.calories : undefined, target)
          : 0,
    }))
    .sort((a, b) => {
      if (a.seen !== b.seen) return Number(a.seen) - Number(b.seen);
      if (target != null && a.distance !== b.distance) return a.distance - b.distance;
      if (b.score !== a.score) return b.score - a.score;
      return (a.item.name ?? "").localeCompare(b.item.name ?? "");
    })
    .slice(0, MYPLATE_DETAIL_LIMIT)
    .map((entry) => entry.item);
}

/**
 * Look up USDA MyPlate Kitchen recipes.
 *
 * The list query is scoped to the request (breakfast category, protein food
 * group, a hard calorie cap, an ingredient word) and the rows that survive
 * are opened one by one so the real ingredients and directions can be put
 * through the SAME fail-closed preference filter as every other source.
 */
async function searchMyPlate(
  intent: ParsedIntent,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  budget: MyPlateBudget,
  signal?: AbortSignal,
  termsOverride?: readonly string[],
  avoidIds?: ReadonlySet<string>,
): Promise<DiscoveredOnlineRecipe[]> {
  const params = new URLSearchParams();
  params.set("limit", "12");
  if (intent.mealSlot === "breakfast") params.set("category", "Breakfast");
  if (intent.highProtein) params.set("food_group", "protein-foods");
  if (intent.maxCalories != null) params.set("max_calories", String(Math.round(intent.maxCalories)));
  const terms = (termsOverride ?? intent.searchTerms).filter(Boolean).slice(0, 1);
  if (terms.length > 0) params.set("q", terms[0]);

  const list = await fetchJson<MyPlateListResponse>(`${MYPLATE_BASE}/recipes?${params.toString()}`, { signal });
  const items = Array.isArray(list?.results) ? list.results : [];
  if (items.length === 0) return [];

  const candidates = prioritizeMyPlateItems(items, intent, avoidIds).filter((item) => typeof item.slug === "string" && item.slug);
  if (candidates.length === 0) return [];

  budget.onDetails();
  const details = await Promise.allSettled(candidates.map((item) => hydrateMyPlateItem(item, budget, signal)));
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const out: DiscoveredOnlineRecipe[] = [];
  for (const result of details) {
    if (result.status === "rejected") {
      if (isAbortError(result.reason)) throw result.reason;
      continue;
    }
    const parsed = result.value;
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
}

/**
 * Protein-rich ingredients we may look up, narrowed by the person's diet
 * and exclusions so we never search for something they must not eat.
 */
function proteinIngredientSearches(
  mealSlot: MealSlot | undefined,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): string[] {
  const banned = new Set<ExclusionTag>([
    ...exclusions,
    ...(diet === "vegetarian" ? (["meat", "fish"] as ExclusionTag[]) : []),
    ...(diet === "vegan" ? (["meat", "fish", "dairy", "eggs"] as ExclusionTag[]) : []),
  ]);
  const candidates: ReadonlyArray<readonly [string, readonly ExclusionTag[]]> = [
    ["chicken", ["meat"]],
    ["salmon", ["fish"]],
    ["egg", ["eggs"]],
    ["cheese", ["dairy"]],
    ["tofu", []],
    ["lentils", []],
    ["chickpeas", []],
    ["beans", []],
    ["quinoa", []],
  ];
  const forSlot = mealSlot === "breakfast" ? candidates.filter(([name]) => ["egg", "tofu", "quinoa"].includes(name)) : candidates;
  return forSlot
    .filter(([, tags]) => !tags.some((tag) => banned.has(tag)))
    .map(([name]) => name)
    .slice(0, 3);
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
  if (intent.highProtein) score += Math.min(20, Math.round(item.protein / 3));
  if (intent.highFiber && item.fiber >= 8) score += 20;
  // A soft "go lower on this macro" preference: the genuinely light meals
  // float to the top of the matching set.
  if (intent.lowCarb && item.carbohydrates <= 35) score += 18;
  if (intent.lowFat && item.totalFat <= 12) score += 10;
  if (intent.vitaminBoost) {
    score += Math.min(35, Math.round(item.nutrientScore / 10)) + item.highlights.length * 8;
  }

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

/**
 * Rank the curated (USDA-verified) meals for this request.
 *
 * `limit` lets a caller ask for MORE than the usual two cards when a hard
 * macro-gram budget is active: the only honest way to satisfy "under 100
 * carbs" is to show several verified meals that really pass the cap.
 */
function rankCuratedSuggestions(
  pool: EvaluatedMealRecipe[],
  intent: ParsedIntent,
  include: (suggestion: CuratedRecipeSuggestion) => boolean,
  limit = 2,
): CuratedRecipeSuggestion[] {
  return pool
    .filter((item) => include({ kind: "curated", evaluated: item }))
    .map((item) => ({ item, score: scoreCuratedForPrompt(item, intent) }))
    .filter((x) => x.score > 0 || intent.keywords.length === 0)
    .sort((a, b) => {
      // A stated calorie target is the closest thing to an explicit number
      // the person gave us, so it decides the order.
      if (intent.targetCalories != null) {
        const distance =
          calorieDistance(a.item.kcal, intent.targetCalories) -
          calorieDistance(b.item.kcal, intent.targetCalories);
        if (distance !== 0) return distance;
      }
      if (intent.quickOnly) {
        const aQuick = a.item.recipe.prepMinutes <= 12 ? 1 : 0;
        const bQuick = b.item.recipe.prepMinutes <= 12 ? 1 : 0;
        if (bQuick !== aQuick) return bQuick - aQuick;
      }
      // A carbohydrate target or a "low carb" preference puts the lightest
      // matching meals first — the person asked for less carbohydrate, so
      // less carbohydrate leads.
      if (intent.targetCarbs != null) {
        const distance =
          Math.abs(a.item.carbohydrates - intent.targetCarbs) -
          Math.abs(b.item.carbohydrates - intent.targetCarbs);
        if (distance !== 0) return distance;
      }
      if (intent.lowCarb && a.item.carbohydrates !== b.item.carbohydrates) {
        return a.item.carbohydrates - b.item.carbohydrates;
      }
      if (intent.lowFat && a.item.totalFat !== b.item.totalFat) {
        return a.item.totalFat - b.item.totalFat;
      }
      if (b.score !== a.score) return b.score - a.score;
      return a.item.recipe.prepMinutes - b.item.recipe.prepMinutes;
    })
    .slice(0, Math.min(4, Math.max(1, limit)))
    .map((x): CuratedRecipeSuggestion => ({ kind: "curated", evaluated: x.item }));
}

/** Apple's search terms lead the live + curated lookups, while our local NLU
 * terms remain as a fallback. Duplicate terms are collapsed.
 *
 *  Slot precedence: the user's OWN explicit slot always wins; the model's
 *  slot beats a slot merely INHERITED from the previous turn; an inherited
 *  slot is the last resort.
 *
 *  The model's terms are sanitized first: a term that only carries a calorie
 *  budget ("500 cals") or a goal ("high protein") is not an ingredient and
 *  must never become a search term. */
function mergeAppleIntent(intent: ParsedIntent, ai: AppleIntelligenceRecipeResult): ParsedIntent {
  const userSlot = intent.mealSlot;
  const wasInherited = intent.mealSlotInherited === true;
  // The user's OWN explicit slot always wins; the model's slot beats a slot
  // merely inherited from the previous turn; an inherited slot is the last
  // resort.
  const resolvedSlot =
    userSlot && !wasInherited ? userSlot : (ai.mealSlot ?? userSlot);
  const aiKeywords = ai.searchTerms.flatMap((term) => tokenizePrompt(term.toLowerCase()));
  const aiTerms = sanitizeSearchTerms(ai.searchTerms);
  return {
    ...intent,
    mealSlot: resolvedSlot,
    // Only an inherited slot that survived stays inherited.
    mealSlotInherited: wasInherited && resolvedSlot === userSlot,
    keywords: Array.from(new Set([...aiKeywords, ...intent.keywords])),
    searchTerms: Array.from(new Set([...aiTerms, ...intent.searchTerms])).slice(0, 4),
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
    .slice(0, 2)
    .map(describeRecipePick);
  const head =
    titles.length > 0
      ? `Here ${titles.length === 1 ? "is one option that clears" : `are ${titles.length} options that clear`} your filters: ${titles.join(" and ")}.`
      : "I could not find anything that clears all of your current filters right now.";
  return `${head}${buildPrefNote(diet, exclusions)}`;
}

/**
 * The warm, meal-coach line that names the standout dish(es).
 *
 * Only a curated meal can carry numbers, so only a curated meal is quoted:
 * its calories, protein and carbohydrates are exact USDA values. A web
 * recipe is never given a macro it did not publish.
 */
function describeRecipePick(suggestion: MikeRecipeSuggestion): string {
  const title = suggestionTitle(suggestion);
  if (!isVerifiedSuggestion(suggestion)) return title;
  const calories = suggestionCalories(suggestion);
  const protein = suggestionProteinGrams(suggestion);
  const carbs = suggestionCarbGrams(suggestion);
  const prep = suggestionPrepMinutes(suggestion);
  const numbers = [
    calories == null ? "" : `${Math.round(calories)} kcal`,
    protein == null ? "" : `${Math.round(protein * 10) / 10} g protein`,
    carbs == null ? "" : `${Math.round(carbs * 10) / 10} g carbs`,
    Number.isFinite(prep) ? `${prep} min` : "",
  ].filter(Boolean);
  return numbers.length ? `${title} (${numbers.join(", ")})` : title;
}

function buildStandoutLine(suggestions: readonly MikeRecipeSuggestion[]): string {
  const picks = suggestions.slice(0, 2).map(describeRecipePick);
  return picks.length ? ` ${picks.length === 1 ? "My pick is" : "My picks are"} ${picks.join(" and ")}.` : "";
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
/**
 * A nutrition CLAIM that no source can stand behind.
 *
 * Only real nutrient quantities are blocked — "15 minutes", "2 ideas" and
 * "3 steps" are perfectly good prose and must survive, while "500 calories",
 * "42 g of protein" and "40 carbs" are claims Mike can never verify from a
 * model that made them up.
 */
export const UNVERIFIED_NUTRITION =
  /\b(?:\d[\d.,]*\s*(?:kcals?|calories?|(?:g|mg|mcg|grams?)\s+(?:of\s+)?(?:protein|carbs?|carbohydrates?|fat|fiber|fibre|vitamin|iron|calcium))|\d[\d.,]*\s*(?:of\s+)?(?:protein|carbs?|carbohydrates?|fat|fiber|fibre)\b|(?:calories|protein|carbs?|carbohydrates?|fat|fiber|fibre|iron|calcium)\s*[:=]\s*\d)/i;

function finalizeAiReply(
  rawReply: string,
  suggestions: MikeRecipeSuggestion[],
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  rejectedTitles: readonly string[] = [],
): string {
  const prefNote = buildPrefNote(diet, exclusions);
  const reply = rawReply?.trim().replace(/^(?:on[- ]device|apple intelligence)\s*(?:recipe |meal )?idea\s*:\s*/i, "") ?? "";
  if (reply.length === 0) {
    return `Here are fresh recipe ideas tailored to your request and preferences.${prefNote}`;
  }
  if (/apple intelligence|on[- ]device/i.test(reply) ||
      textViolatesPreferences(reply, diet, exclusions)) {
    return buildSafeSummary(suggestions, diet, exclusions);
  }
  // The prose may only talk about the cards Mike is showing. When in doubt
  // the local, grounded summary is used instead.
  const grounded = groundProviderReply(reply, suggestions, rejectedTitles);
  if (grounded == null) {
    return buildSafeSummary(suggestions, diet, exclusions);
  }
  if (prefNote && !mentionsPreferences(grounded)) {
    return `${grounded}${prefNote}`;
  }
  return grounded;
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

async function searchLiveRecipes(
  intent: ParsedIntent,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  myPlateBudget: MyPlateBudget,
  signal?: AbortSignal,
  termsOverride?: readonly string[],
  avoidIds?: ReadonlySet<string>,
) {
  const results = await Promise.allSettled([
    // USDA MyPlate Kitchen leads: it publishes real calories and macros.
    searchMyPlate(intent, diet, exclusions, myPlateBudget, signal, termsOverride, avoidIds),
    searchTheMealDb(intent, diet, exclusions, signal, termsOverride, avoidIds),
    searchDummyJson(intent, diet, exclusions, signal, termsOverride),
  ]);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  for (const result of results) {
    if (result.status === "rejected" && isAbortError(result.reason)) throw result.reason;
  }
  const [myPlate, mealDb, dummy] = results.map((result) => result.status === "fulfilled" ? result.value : []);
  const recipes: DiscoveredOnlineRecipe[] = [...myPlate];
  for (let index = 0; index < Math.max(mealDb.length, dummy.length); index++) {
    if (mealDb[index]) recipes.push(mealDb[index]);
    if (dummy[index]) recipes.push(dummy[index]);
  }
  return { recipes: mergeOnlineRecipes([], recipes), offline: results.every((result) => result.status === "rejected") };
}

/* ── Local multi-turn context (P2-21) ──────────────────────────────────────── */

/**
 * Keep only the trailing conversation turns belonging to the active food mode.
 *
 * Switching food modes works like switching model modes: earlier turns from a
 * previous mode (e.g. Breakfast) are held back from model context so neither
 * Apple Intelligence nor the cloud coach clings to the old meal type or
 * repeats the old dish, while turns within the SAME mode keep full continuity.
 */
export function historyForActiveMode(
  history: readonly AppleIntelligenceHistoryTurn[] | undefined,
  lookingFor?: string,
  previousLookingFor?: string,
  modeSwitched = false,
): AppleIntelligenceHistoryTurn[] {
  if (!history || history.length === 0) return [];
  const activeMode = normalizeFoodMode(lookingFor);
  const switched = Boolean(modeSwitched || didFoodModeSwitch(lookingFor, previousLookingFor));
  const kept: AppleIntelligenceHistoryTurn[] = [];
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const turn = history[index]!;
    if (turn.lookingFor) {
      if (normalizeFoodMode(turn.lookingFor) !== activeMode) break;
      kept.push(turn);
      continue;
    }
    if (switched) break;
    kept.push(turn);
  }
  return kept.reverse();
}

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
  if (suggestion.kind === "ai") return suggestion.prepMinutes;
  // A web source only knows a prep time when it reported one.
  return suggestion.prepMinutes ?? Infinity;
}

/**
 * The calories we can actually stand behind.
 *
 * A curated meal carries its exact USDA-verified calories; a web source
 * carries only the estimate IT published; an on-device draft carries none
 * at all. Nothing is ever invented for a recipe that reports nothing.
 */
function suggestionCalories(suggestion: MikeRecipeSuggestion): number | undefined {
  if (suggestion.kind === "curated") return suggestion.evaluated.kcal;
  if (suggestion.kind === "online") return suggestion.estimatedCalories;
  return undefined;
}

/**
 * Grams of protein — curated meals and sources that publish their own grams.
 *
 * A web recipe's protein is NEVER inferred from its ingredient list: a
 * generic ingredient says nothing about grams, so those recipes simply
 * carry no protein number. A source that publishes real grams (USDA MyPlate
 * Kitchen) is used as-is.
 */
function suggestionProteinGrams(suggestion: MikeRecipeSuggestion): number | undefined {
  if (suggestion.kind === "curated") return suggestion.evaluated.protein;
  if (suggestion.kind === "online") return suggestion.proteinGrams;
  return undefined;
}

/** Grams of carbohydrate, when the source publishes them. */
function suggestionCarbGrams(suggestion: MikeRecipeSuggestion): number | undefined {
  if (suggestion.kind === "curated") return suggestion.evaluated.carbohydrates;
  if (suggestion.kind === "online") return suggestion.carbGrams;
  return undefined;
}

/** Grams of total fat, when the source publishes them. */
function suggestionFatGrams(suggestion: MikeRecipeSuggestion): number | undefined {
  if (suggestion.kind === "curated") return suggestion.evaluated.totalFat;
  if (suggestion.kind === "online") return suggestion.fatGrams;
  return undefined;
}

/** Grams of dietary fiber, when the source publishes them. */
function suggestionFiberGrams(suggestion: MikeRecipeSuggestion): number | undefined {
  if (suggestion.kind === "curated") return suggestion.evaluated.fiber;
  if (suggestion.kind === "online") return suggestion.fiberGrams;
  return undefined;
}

/**
 * The grams of protein a "high protein" request demands.
 *
 * A breakfast or a snack needs 15 g; a lunch or a dinner needs 20 g.
 */
function proteinFloorForSlot(slot: MealSlot | undefined): number {
  if (slot === "lunch" || slot === "dinner") return 20;
  return 15;
}

/** The meal slot a card belongs to, when it is knowable. */
function suggestionMealSlot(suggestion: MikeRecipeSuggestion): MealSlot | undefined {
  if (suggestion.kind === "curated") return suggestion.evaluated.recipe.meal;
  if (suggestion.kind === "ai") return suggestion.mealSlot;
  if (suggestion.mealSlots && suggestion.mealSlots.length > 0) return suggestion.mealSlots[0];
  const category = suggestion.category.toLowerCase();
  if (category === "breakfast") return "breakfast";
  if (category === "lunch") return "lunch";
  if (category === "dinner") return "dinner";
  if (["snack", "snacks", "miscellaneous", "starter", "side"].includes(category)) return "snacks";
  return undefined;
}

/** Grams of protein per 100 kcal — how dense a card is in protein. */
function proteinDensity(recipe: DiscoveredOnlineRecipe): number {
  const protein = recipe.proteinGrams;
  const calories = recipe.estimatedCalories;
  if (protein == null || calories == null || calories <= 0) return 0;
  return (protein / calories) * 100;
}

/**
 * Order the live cards and apply the protein-verification rule.
 *
 * A live card that PUBLISHES its protein is verified: it has to actually
 * reach the protein floor for its slot, and it always leads. A live card
 * that publishes no protein at all is unknown: it may still show, but it
 * never leads, and once two verified cards exist it steps aside entirely.
 * A card that says how long it takes is preferred over one whose time is
 * unknown — an unknown time is never treated as "quick".
 */
function orderOnlineRecipes(
  recipes: readonly DiscoveredOnlineRecipe[],
  intent: ParsedIntent,
): DiscoveredOnlineRecipe[] {
  const verified: DiscoveredOnlineRecipe[] = [];
  const unknown: DiscoveredOnlineRecipe[] = [];
  for (const recipe of recipes) {
    const protein = recipe.proteinGrams;
    if (protein == null) {
      unknown.push(recipe);
      continue;
    }
    verified.push(recipe);
  }
  const kept = intent.highProtein && verified.length >= 2 ? verified : [...verified, ...unknown];
  const target = intent.targetCalories;
  return [...kept].sort((a, b) => {
    const aVerified = a.proteinGrams != null ? 1 : 0;
    const bVerified = b.proteinGrams != null ? 1 : 0;
    if (aVerified !== bVerified) return bVerified - aVerified;
    if (target != null) {
      const distance =
        calorieDistance(a.estimatedCalories, target) - calorieDistance(b.estimatedCalories, target);
      if (distance !== 0) return distance;
    }
    if (intent.quickOnly) {
      const aQuick = a.prepMinutes != null && a.prepMinutes <= 15 ? 1 : 0;
      const bQuick = b.prepMinutes != null && b.prepMinutes <= 15 ? 1 : 0;
      if (aQuick !== bQuick) return bQuick - aQuick;
    }
    const density = proteinDensity(b) - proteinDensity(a);
    if (density !== 0) return density;
    return (a.prepMinutes ?? Infinity) - (b.prepMinutes ?? Infinity);
  });
}

/** How far a recipe sits from the requested calorie target. */
function calorieDistance(calories: number | undefined, target: number): number {
  if (calories == null) return Number.MAX_SAFE_INTEGER;
  return Math.abs(calories - target);
}

/**
 * Whether a HARD macro-gram budget is active.
 *
 * A live web recipe never publishes verified carb, fat or protein grams, so
 * it cannot be shown as compliant with such a budget. When one is active,
 * Mike answers with USDA-verified meals only — and with MORE of them, so the
 * person still gets a real choice.
 */
function hasHardMacroConstraint(intent: ParsedIntent): boolean {
  return (
    intent.maxCarbs != null ||
    intent.minCarbs != null ||
    intent.maxFat != null ||
    intent.minProteinGrams != null
  );
}

/** The calorie window around a soft target. */
function calorieTolerance(target: number, relaxed: boolean): number {
  return relaxed ? 220 : Math.min(150, Math.max(75, Math.round(target * 0.25)));
}

export function recipeMatchesLookingFor(
  suggestion: MikeRecipeSuggestion,
  lookingFor?: string,
  slotHint?: MealSlot,
): boolean {
  if (!lookingFor || lookingFor === "anything") return true;
  const meal = LOOKING_FOR_MEAL[lookingFor];
  if (meal) {
    if (suggestion.kind === "curated") return suggestion.evaluated.recipe.meal === meal;
    if (suggestion.kind === "ai") return suggestion.mealSlot ? suggestion.mealSlot === meal : true;
    if (suggestion.mealSlots) return suggestion.mealSlots.includes(meal);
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
      return suggestion.evaluated.protein >= proteinFloorForSlot(suggestion.evaluated.recipe.meal);
    }
    if (suggestion.kind === "online" && suggestion.proteinGrams != null) {
      // The source published its own grams, so the card is held to the floor
      // instead of being excused by a word in its title.
      return suggestion.proteinGrams >= proteinFloorForSlot(slotHint ?? suggestionMealSlot(suggestion));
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
  options?: { relaxQuickTo20?: boolean; calorieTolerance?: number },
): boolean {
  if (intent.mealSlot) {
    const slotKey = intent.mealSlot === "snacks" ? "snack" : intent.mealSlot;
    if (!recipeMatchesLookingFor(suggestion, slotKey)) return false;
  }
  const prep = suggestionPrepMinutes(suggestion);
  if (intent.maxPrepMinutes != null) {
    // A web source that reported a prep time is held to it; one that did
    // not report a time cannot be checked and is left alone.
    if (prep !== Infinity && prep > intent.maxPrepMinutes) return false;
  } else if (intent.quickOnly) {
    const limit = options?.relaxQuickTo20 ? 20 : 15;
    if (prep !== Infinity && prep > limit) return false;
    // A USDA MyPlate Kitchen recipe publishes no timing at all, so its
    // directions are never read as a promise about speed. An unknown time
    // simply means "not known to be quick", never "slow".
    if (
      suggestion.kind === "online" &&
      suggestion.nutritionBasis !== "usda-myplate" &&
      SLOW_COOK_RE.test(`${suggestion.title} ${suggestion.steps.join(" ")}`)
    ) {
      return false;
    }
  }
  if (intent.highProtein && !recipeMatchesLookingFor(suggestion, "high protein", intent.mealSlot)) return false;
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

  // Numeric budgets. A HARD cap or floor can only be honoured by a recipe
  // that actually reports its calories, so a recipe without a number fails
  // closed instead of being shown unchecked.
  const calories = suggestionCalories(suggestion);
  if (intent.maxCalories != null && (calories == null || calories > intent.maxCalories || (intent.maxCaloriesExclusive && calories === intent.maxCalories))) return false;
  if (intent.minCalories != null && (calories == null || calories < intent.minCalories || (intent.minCaloriesExclusive && calories === intent.minCalories))) return false;
  const proteinGrams = suggestionProteinGrams(suggestion);
  if (
    intent.minProteinGrams != null &&
    (proteinGrams == null || proteinGrams < intent.minProteinGrams)
  ) {
    return false;
  }
  // Carbohydrate and fat budgets. A recipe that publishes no carb/fat
  // grams cannot be checked and fails closed — Mike never presents an
  // unverified meal as "under 100 carbs".
  const carbohydrates = suggestionCarbGrams(suggestion);
  if (
    intent.maxCarbs != null &&
    (carbohydrates == null ||
      carbohydrates > intent.maxCarbs ||
      (intent.maxCarbsExclusive && carbohydrates === intent.maxCarbs))
  ) {
    return false;
  }
  if (
    intent.minCarbs != null &&
    (carbohydrates == null ||
      carbohydrates < intent.minCarbs ||
      (intent.minCarbsExclusive && carbohydrates === intent.minCarbs))
  ) {
    return false;
  }
  const totalFat = suggestionFatGrams(suggestion);
  if (
    intent.maxFat != null &&
    (totalFat == null ||
      totalFat > intent.maxFat ||
      (intent.maxFatExclusive && totalFat === intent.maxFat))
  ) {
    return false;
  }
  // A SOFT target narrows the field instead of emptying it: a recipe that
  // reports no calories cannot be shown to be off-target, so it stays.
  if (
    intent.targetCalories != null &&
    options?.calorieTolerance != null &&
    calories != null &&
    Math.abs(calories - intent.targetCalories) > options.calorieTolerance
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
  if (intent.vitaminBoost) parts.push("vitamin-rich");
  if (intent.mealSlot) parts.push(intent.mealSlot === "snacks" ? "snack" : intent.mealSlot);
  else parts.push("meal");
  if (diet !== "none") parts.push(diet);
  if (exclusions.length > 0) parts.push(`no ${exclusions.map((tag) => (EXCLUSION_LABELS[tag] ?? tag).toLowerCase()).join("/")}`);
  return `Looking for ${parts.join(", ")} ideas${describeCalorieGoal(intent)}…`;
}

/** The numeric goal in words, so the person can see what was understood. */
function describeCalorieGoal(intent: ParsedIntent, bracketed = false): string {
  const parts: string[] = [];
  if (intent.maxCalories != null) parts.push(`${intent.maxCaloriesExclusive ? "under" : "up to"} ${intent.maxCalories} calories`);
  else if (intent.minCalories != null) parts.push(`${intent.minCaloriesExclusive ? "over" : "with at least"} ${intent.minCalories} calories`);
  else if (intent.targetCalories != null) parts.push(`around ${intent.targetCalories} calories`);
  if (intent.minProteinGrams != null) parts.push(`with ${intent.minProteinGrams} g protein or more`);
  if (intent.maxCarbs != null) parts.push(`${intent.maxCarbsExclusive ? "under" : "up to"} ${intent.maxCarbs} g carbs`);
  else if (intent.minCarbs != null) parts.push(`${intent.minCarbsExclusive ? "over" : "with at least"} ${intent.minCarbs} g carbs`);
  else if (intent.targetCarbs != null) parts.push(`around ${intent.targetCarbs} g carbs`);
  if (intent.maxFat != null) parts.push(`${intent.maxFatExclusive ? "under" : "up to"} ${intent.maxFat} g fat`);
  if (parts.length === 0) return "";
  return bracketed ? ` (${parts.join(", ")})` : ` ${parts.join(", ")}`;
}

/** The numeric goal in kcal, for the live-search thought. */
function describeKcalGoal(intent: ParsedIntent): string {
  const parts: string[] = [];
  if (intent.maxCalories != null) parts.push(`${intent.maxCaloriesExclusive ? "under" : "up to"} ${intent.maxCalories} kcal`);
  else if (intent.minCalories != null) parts.push(`${intent.minCaloriesExclusive ? "over" : "with at least"} ${intent.minCalories} kcal`);
  else if (intent.targetCalories != null) parts.push(`around ${intent.targetCalories} kcal`);
  if (intent.minProteinGrams != null) parts.push(`with ${intent.minProteinGrams} g protein`);
  return parts.length > 0 ? ` ${parts.join(", ")}` : "";
}

/** The query the live lookups actually ran. */
function describeOnlineQuery(intent: ParsedIntent, terms: readonly string[]): string {
  const slot = intent.mealSlot === "snacks" ? "snack" : intent.mealSlot ?? "meal";
  const qualifiers = [
    intent.quickOnly ? "quick" : "",
    intent.highProtein ? "high-protein" : "",
    intent.vitaminBoost ? "vitamin-rich" : "",
  ].filter(Boolean);
  const description = qualifiers.length > 0 ? `${qualifiers.join(", ")} ${slot}` : `${slot} ideas`;
  return terms.length > 0 ? `${description} with “${terms.slice(0, 2).join("” and “")}”` : description;
}

/** The filter stage that actually ran, with the number it filtered on. */
function describeKeptStage(intent: ParsedIntent, kept: number): string {
  if (intent.maxCalories != null || intent.minCalories != null) return `Kept ${kept} recipe${kept === 1 ? "" : "s"} within your calorie limits…`;
  if (intent.targetCalories != null) return `Kept ${kept} recipe${kept === 1 ? "" : "s"} closest to ${intent.targetCalories} calories…`;
  if (intent.maxCarbs != null) return `Kept ${kept} USDA-verified meal${kept === 1 ? "" : "s"} under ${intent.maxCarbs} g carbs…`;
  if (intent.minCarbs != null) return `Kept ${kept} USDA-verified meal${kept === 1 ? "" : "s"} with at least ${intent.minCarbs} g carbs…`;
  if (intent.maxFat != null) return `Kept ${kept} USDA-verified meal${kept === 1 ? "" : "s"} under ${intent.maxFat} g fat…`;
  if (intent.minProteinGrams != null) return `Kept ${kept} recipe${kept === 1 ? "" : "s"} with ${intent.minProteinGrams} g protein or more…`;
  return `Kept ${kept} recipe${kept === 1 ? "" : "s"} that match your request and preferences…`;
}

/** The calorie note the person sees under the cards. */
function buildCalorieNote(intent: ParsedIntent): string {
  if (intent.maxCalories != null || intent.minCalories != null) return " Calories are shown per serving.";
  if (intent.targetCalories != null) return ` Closest reported calorie counts to ${intent.targetCalories} are shown first.`;
  return "";
}

/* ── Grounding provider prose to the cards Mike shows ──────────────────────── */

const GROUNDED_KCAL_RE = /(\d+(?:\.\d+)?)\s*(?:kcals?|calories?)\b/gi;
const GROUNDED_MACRO_RE = /(\d+(?:\.\d+)?)\s*(?:g|grams?)?\s*(?:of\s+)?(protein|carbs?|carbohydrates?|fat|fiber|fibre)\b/gi;
const GROUNDED_TIME_RE = /(\d+(?:\.\d+)?)\s*[-–]?\s*(?:minutes?|mins?)\b/gi;
const SPECIFIC_DISH_RE = /\b(?:omelett?es?|omelets?|pancakes?|salmon|tacos?|smoothies?|oatmeal|parfaits?|bowls?|pastas?|chicken|frittatas?|waffles?|porridge|sandwich(?:es)?|burgers?|toasts?|wraps?|salads?|soups?|stews?|curr(?:y|ies)|tofu|tuna|quiche|burritos?|noodles?)\b/gi;

function dishWord(word: string): string {
  return word.toLowerCase().replace(/omelettes?/, "omelet").replace(/sandwiches$/, "sandwich").replace(/s$/, "");
}

function replyMatchesShownCards(reply: string, suggestions: readonly MikeRecipeSuggestion[]): boolean {
  const titles = suggestions.map(suggestionTitle).join(" ");
  const shown = new Set(Array.from(titles.matchAll(SPECIFIC_DISH_RE), ([word]) => dishWord(word)));
  return Array.from(reply.matchAll(SPECIFIC_DISH_RE), ([word]) => dishWord(word)).every((word) => shown.has(word));
}

function numbersClose(candidates: readonly number[], value: number): boolean {
  return candidates.some((candidate) => Math.abs(candidate - value) <= 0.6);
}

/**
 * Keep provider prose only when it talks about the cards Mike is showing.
 *
 * A provider may mention the cards, their real published numbers and their
 * real timings — nothing else. A dish we did NOT show, or a number that
 * belongs to no card, means the prose cannot be trusted, so `null` is
 * returned and the caller falls back to the local grounded summary.
 */
export function groundProviderReply(
  reply: string,
  suggestions: readonly MikeRecipeSuggestion[],
  rejectedTitles: readonly string[] = [],
): string | null {
  const text = reply.trim();
  if (!text) return null;
  // When cards are shown, prose may only talk about those cards. For general
  // coaching Q&A with no cards, still verify nutrition numbers and safety.
  if (suggestions.length > 0 && !replyMatchesShownCards(text, suggestions)) return null;
  const lower = text.toLowerCase();
  for (const title of rejectedTitles) {
    const needle = title.trim().toLowerCase();
    if (needle.length >= 4 && lower.includes(needle)) return null;
  }
  const calories = suggestions.map(suggestionCalories).filter((value): value is number => value != null);
  const protein = suggestions.map(suggestionProteinGrams).filter((value): value is number => value != null);
  const carbs = suggestions.map(suggestionCarbGrams).filter((value): value is number => value != null);
  const fat = suggestions.map(suggestionFatGrams).filter((value): value is number => value != null);
  const fiber = suggestions.map(suggestionFiberGrams).filter((value): value is number => value != null);
  const prep = suggestions.map(suggestionPrepMinutes).filter((value) => Number.isFinite(value));
  for (const match of text.matchAll(GROUNDED_KCAL_RE)) {
    if (!numbersClose(calories, Number(match[1]))) return null;
  }
  for (const match of text.matchAll(GROUNDED_MACRO_RE)) {
    const value = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    const pool = unit.startsWith("protein")
      ? protein
      : unit.startsWith("carb")
        ? carbs
        : unit.startsWith("fat")
          ? fat
          : fiber;
    if (!numbersClose(pool, value)) return null;
  }
  for (const match of text.matchAll(GROUNDED_TIME_RE)) {
    if (!numbersClose(prep, Number(match[1]))) return null;
  }
  if (UNVERIFIED_NUTRITION.test(text.replace(GROUNDED_KCAL_RE, "").replace(GROUNDED_MACRO_RE, ""))) return null;
  return text;
}

/** The stable id of a card — the same id every provider sees. */
function suggestionId(suggestion: MikeRecipeSuggestion): string {
  return suggestion.kind === "curated" ? suggestion.evaluated.recipe.id : suggestion.id;
}

/**
 * The projection of the cards a provider is allowed to see.
 *
 * Only cards that already cleared the fail-closed dietary, allergen and
 * numeric filters are projected, and only their published numbers travel.
 */
function toRecipeCandidates(suggestions: readonly MikeRecipeSuggestion[]): RecipeCandidate[] {
  const out: RecipeCandidate[] = [];
  for (const suggestion of suggestions) {
    const candidate: RecipeCandidate = {
      id: suggestionId(suggestion),
      title: suggestionTitle(suggestion),
    };
    const calories = suggestionCalories(suggestion);
    if (calories != null) candidate.calories = calories;
    const protein = suggestionProteinGrams(suggestion);
    if (protein != null) candidate.proteinGrams = protein;
    const carbs = suggestionCarbGrams(suggestion);
    if (carbs != null) candidate.carbGrams = carbs;
    const fat = suggestionFatGrams(suggestion);
    if (fat != null) candidate.fatGrams = fat;
    const fiber = suggestionFiberGrams(suggestion);
    if (fiber != null) candidate.fiberGrams = fiber;
    const prep = suggestionPrepMinutes(suggestion);
    if (Number.isFinite(prep)) candidate.prepMinutes = prep;
    out.push(candidate);
  }
  return out;
}

/** True when the card carries numbers Mike can stand behind (USDA-backed). */
function isVerifiedSuggestion(suggestion: MikeRecipeSuggestion): boolean {
  if (suggestion.kind === "curated") return true;
  if (suggestion.kind === "online") return suggestion.nutritionBasis === "usda-myplate";
  return false;
}

/** Merge two candidate lists, keeping the first card of each id. */
function mergeCandidates(
  first: readonly RecipeCandidate[],
  second: readonly RecipeCandidate[],
  limit = 8,
): RecipeCandidate[] {
  const seen = new Set<string>();
  const out: RecipeCandidate[] = [];
  for (const candidate of [...first, ...second]) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

function prioritizeMatched(
  suggestions: MikeRecipeSuggestion[], intent: ParsedIntent, verifiedFirst = false,
): MikeRecipeSuggestion[] {
  const unique = distinctRecipes(suggestions);
  const hasProtein = (recipe: MikeRecipeSuggestion) => suggestionProteinGrams(recipe) != null;
  const verifiedProtein = unique.filter(hasProtein);
  const candidates = intent.highProtein && verifiedProtein.length >= 2 ? verifiedProtein : unique;
  const quickLimit = intent.maxPrepMinutes ?? 20;
  const knownQuick = (recipe: MikeRecipeSuggestion) => suggestionPrepMinutes(recipe) <= quickLimit;
  const density = (recipe: MikeRecipeSuggestion) => {
    const calories = suggestionCalories(recipe);
    return calories && calories > 0 ? (suggestionProteinGrams(recipe) ?? 0) / calories : 0;
  };
  const vitaminRichness = (recipe: MikeRecipeSuggestion) => {
    if (recipe.kind === "curated") return recipe.evaluated.highlights.length * 100 + recipe.evaluated.nutrientScore;
    if (recipe.kind === "online") return (recipe.micronutrients?.length ?? 0) * 50;
    return 0;
  };
  return candidates.sort((a, b) => {
    if (intent.highProtein && hasProtein(a) !== hasProtein(b)) return Number(hasProtein(b)) - Number(hasProtein(a));
    if (intent.quickOnly && knownQuick(a) !== knownQuick(b)) return Number(knownQuick(b)) - Number(knownQuick(a));
    if (intent.vitaminBoost && vitaminRichness(a) !== vitaminRichness(b)) {
      return vitaminRichness(b) - vitaminRichness(a);
    }
    if (verifiedFirst && isVerifiedSuggestion(a) !== isVerifiedSuggestion(b)) {
      return Number(isVerifiedSuggestion(b)) - Number(isVerifiedSuggestion(a));
    }
    if (intent.targetCalories != null) {
      const distance = calorieDistance(suggestionCalories(a), intent.targetCalories) -
        calorieDistance(suggestionCalories(b), intent.targetCalories);
      if (distance) return distance;
    }
    return intent.highProtein ? density(b) - density(a) : 0;
  });
}

/** The first-party Supabase Edge route Mike may talk to with a user token. */
const SUPABASE_CHAT_PATH = "/functions/v1/mike-chat";

interface CloudRoute {
  url: string;
  headers?: Record<string, string>;
}

function cloudRoute(): CloudRoute | null {
  const url = configuredRecipeAiUrl();
  if (!url) return null;
  const config = readSupabaseConfig();
  if (!config.configured || url !== `${config.url}${SUPABASE_CHAT_PATH}`) return { url };

  const session = readStoredSession();
  if (session && !session.accessToken.startsWith("local-") && session.expiresAt > Date.now()) {
    return { url, headers: { apikey: config.anonKey, Authorization: `Bearer ${session.accessToken}` } };
  }
  if (guestCloudAllowed()) {
    return { url, headers: { apikey: config.anonKey } };
  }
  return null;
}

function suggestionAllowed(suggestion: MikeRecipeSuggestion, diet: DietPattern, exclusions: readonly ExclusionTag[]): boolean {
  if (suggestion.kind === "curated") return matchesRecipePreferences(suggestion.evaluated.recipe, diet, exclusions);
  return onlineRecipeMatchesPreferences(
    suggestion.title,
    suggestion.kind === "online" ? suggestion.category : suggestion.mealSlot ?? "Recipe",
    suggestion.ingredients, diet, exclusions, suggestion.steps,
  );
}

async function requestRecipeProxy(
  route: CloudRoute,
  params: Pick<
    AskMikeRecipesParams,
    "prompt" | "diet" | "exclusions" | "focusNutrients" | "context" | "history" | "signal" | "lookingFor" | "previousLookingFor" | "modeSwitched"
  >,
  suggestions: readonly MikeRecipeSuggestion[],
) {
  const {
    prompt,
    diet,
    exclusions,
    focusNutrients,
    context,
    history,
    signal,
    lookingFor,
    previousLookingFor,
    modeSwitched,
  } = params;
  const candidateRecipes = toRecipeCandidates(suggestions.filter((suggestion) =>
    isVerifiedSuggestion(suggestion) && suggestionAllowed(suggestion, diet, exclusions),
  ).slice(0, 8));
  const cleanMode = lookingFor?.trim();
  const cleanPrevMode = previousLookingFor?.trim();
  try {
    const result = await fetchJson<unknown>(route.url, {
      method: "POST",
      body: {
        prompt,
        history: (history ?? []).slice(-8).map(({ role, text }) => ({ role, text: text.slice(0, 1000) })),
        diet,
        exclusions,
        focusNutrients: focusNutrients ?? [],
        ...(cleanMode ? { lookingFor: normalizeFoodMode(cleanMode) } : {}),
        ...(modeSwitched && cleanPrevMode ? { previousLookingFor: normalizeFoodMode(cleanPrevMode) } : {}),
        ...(modeSwitched ? { modeSwitched: true } : {}),
        context: {
          foodNames: [...new Set(context?.foodNames ?? [])].slice(0, 12),
          totals: Object.fromEntries(
            (["energy", "protein", "carbohydrates", "totalFat"] as const)
              .map((id) => [id, context?.totals[id]] as const).filter(([, total]) => total?.sum != null),
          ),
          targets: context?.targets ?? null,
          lowNutrients: context?.lowNutrients ?? [],
        },
        candidateRecipes,
      },
      headers: route.headers,
      redirect: route.headers ? "manual" : undefined,
      signal,
      timeoutMs: 9000,
    });
    signal?.throwIfAborted();
    if (!result || typeof result !== "object" || Array.isArray(result)) return null;
    const data = result as {
      reply?: unknown;
      selectedIds?: unknown;
      searchTerms?: unknown;
      wantsRecipes?: unknown;
      recipes?: unknown;
    };
    return {
      reply: typeof data.reply === "string" ? data.reply.trim().slice(0, 2000) : "",
      selectedIds: Array.isArray(data.selectedIds)
        ? data.selectedIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim())
        : [],
      searchTerms: Array.isArray(data.searchTerms) ? sanitizeSearchTerms(data.searchTerms.filter((term) => typeof term === "string")) : [],
      wantsRecipes: data.wantsRecipes,
      // Existing custom proxies may still return drafts. The first-party route only uses screened cards.
      recipes: !route.headers && Array.isArray(data.recipes) ? data.recipes : [],
    };
  } catch (error) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (isAbortError(error)) throw error;
    return null;
  }
}

export async function askMikeCloudCoach(
  params: AskMikeRecipesParams,
  options: { requirePreviousCard?: boolean } = {},
): Promise<string | null> {
  const route = cloudRoute();
  if (!route) return null;
  const modeChanged = Boolean(params.modeSwitched || didFoodModeSwitch(params.lookingFor, params.previousLookingFor));
  const scopedHistory = historyForActiveMode(params.history, params.lookingFor, params.previousLookingFor, modeChanged);
  const previous = modeChanged
    ? []
    : (params.previousSuggestions ?? []).filter((suggestion) =>
        isVerifiedSuggestion(suggestion) && suggestionAllowed(suggestion, params.diet, params.exclusions),
      );
  const response = await requestRecipeProxy(
    route,
    { ...params, history: scopedHistory, modeSwitched: modeChanged },
    previous,
  );
  if (!response?.reply || response.wantsRecipes === true ||
      /apple intelligence|on[- ]device/i.test(response.reply) ||
      textViolatesPreferences(response.reply, params.diet, params.exclusions) ||
      (options.requirePreviousCard && previous.length > 0 && !previous.some((suggestion) => response.reply.toLowerCase().includes(suggestionTitle(suggestion).toLowerCase())))) {
    return null;
  }
  return groundProviderReply(response.reply, previous);
}

/**
 * Zero-result broadening.
 *
 * When NOTHING matched — no USDA meal and no live recipe — Mike makes ONE
 * wider attempt. Only conversational filler may be dropped; a deliberate
 * ingredient and an explicit cap are never discarded, and the exclusion
 * guard still runs on everything the wider attempt finds.
 */
export async function askMikeForRecipes(params: AskMikeRecipesParams): Promise<AskMikeRecipesReply> {
  const startedAt = performance.now();
  const {
    prompt, diet, exclusions, profile = {}, focusNutrients = [], signal, history,
    excludeRecipeIds = [], preferFreshRecipeIds = [], lookingFor, previousLookingFor,
    modeSwitched, onThought, context, previousSuggestions,
  } = params;
  const thoughts: string[] = [];
  const report = (thought: string) => {
    signal?.throwIfAborted();
    thoughts.push(thought);
    onThought?.(thought);
  };
  const seen = new Set(excludeRecipeIds);
  const softAvoid = new Set(preferFreshRecipeIds);
  const avoidOnline = new Set<string>([...seen, ...softAvoid]);
  const isAllowedFreshness = (recipe: MikeRecipeSuggestion, respectSoftAvoid: boolean) => {
    const id = suggestionId(recipe);
    if (seen.has(id)) return false;
    if (respectSoftAvoid && softAvoid.has(id)) return false;
    return true;
  };
  const trimmed = prompt.trim();
  const explicit = parseRecipeIntent(trimmed);
  const activeMode = lookingFor ? normalizeFoodMode(lookingFor) : undefined;
  const selectedMeal = activeMode ? foodModeMealSlot(activeMode) : undefined;
  const lastUserTurn = history ? [...history].reverse().find((turn) => turn.role === "user") : undefined;
  const lastTurnSlot = lastUserTurn ? parseRecipeIntent(lastUserTurn.text).mealSlot : undefined;
  const implicitSlotSwitch = Boolean(
    selectedMeal && !explicit.mealSlot && lastTurnSlot && lastTurnSlot !== selectedMeal,
  );
  const inferredPreviousMode =
    previousLookingFor ?? [...(history ?? [])].reverse().find((turn) => turn.lookingFor)?.lookingFor;
  const modeChanged = Boolean(
    modeSwitched ||
      (lookingFor && didFoodModeSwitch(lookingFor, inferredPreviousMode)) ||
      implicitSlotSwitch,
  );
  const modeHistory = historyForActiveMode(history, lookingFor, inferredPreviousMode, modeChanged);
  // Active food mode works like a model mode: an explicit slot in THIS prompt
  // wins first, then the selected food mode, and history inheritance only runs
  // when neither is set and the user did NOT switch modes.
  const requested =
    explicit.mealSlot || selectedMeal || modeChanged
      ? explicit
      : applyFollowUpContext(explicit, trimmed, modeHistory);
  const intent: ParsedIntent = {
    ...requested,
    mealSlot: context?.weeklyPlanDay?.mealSlot ?? explicit.mealSlot ?? selectedMeal ?? requested.mealSlot,
    mealSlotInherited: explicit.mealSlot || selectedMeal ? false : requested.mealSlotInherited,
    highProtein: requested.highProtein || activeMode === "high protein",
    quickOnly: requested.quickOnly || activeMode === "quick & easy",
    vitaminBoost: activeMode === "vitamin boost",
  };
  report(describeIntentFilter(intent, diet, exclusions));
  // The window around a soft calorie target: strict first, and a softer one
  // only for a broad goal when the strict pass found nothing.
  const strictTolerance =
    intent.targetCalories != null ? calorieTolerance(intent.targetCalories, false) : undefined;
  const relaxedTolerance =
    intent.targetCalories != null ? calorieTolerance(intent.targetCalories, true) : undefined;
  const planDay = context?.weeklyPlanDay;
  const planAllowance = planDay ? Math.max(0, planDay.remainingKcal + (planDay.replaceKcal ?? 0)) : Infinity;
  const matches = (
    suggestion: MikeRecipeSuggestion,
    matchIntent = intent,
    options?: { relaxQuickTo20?: boolean; calorieTolerance?: number; respectSoftAvoid?: boolean },
  ) =>
    isAllowedFreshness(suggestion, options?.respectSoftAvoid ?? true) &&
    (!planDay || (suggestion.kind === "curated" &&
      hasCompletePlanNutrition(suggestion.evaluated.recipe) &&
      suggestion.evaluated.kcal <= planAllowance &&
      suggestion.evaluated.recipe.title !== planDay.replaceTitle)) &&
    recipeMatchesIntent(suggestion, matchIntent, options) &&
    (activeMode !== "vitamin boost" || recipeMatchesLookingFor(suggestion, "vitamin boost"));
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

  const pickCurated = (respectSoftAvoid: boolean) => {
    let picked = rankCuratedSuggestions(curatedPool, intent, (suggestion) =>
      matches(suggestion, intent, { calorieTolerance: strictTolerance, respectSoftAvoid }),
      hasHardMacroConstraint(intent) ? 4 : 2,
    );
    if (picked.length === 0 && intent.quickOnly && intent.maxPrepMinutes == null) {
      picked = rankCuratedSuggestions(curatedPool, intent, (suggestion) =>
        matches(suggestion, intent, { relaxQuickTo20: true, calorieTolerance: strictTolerance, respectSoftAvoid }),
        hasHardMacroConstraint(intent) ? 4 : 2,
      );
    }
    return picked;
  };
  let rankedCurated = pickCurated(true);
  if (rankedCurated.length === 0 && softAvoid.size > 0) {
    rankedCurated = pickCurated(false);
  }
  report(
    rankedCurated.length > 0
      ? `Found ${rankedCurated.length} matching USDA meal${rankedCurated.length === 1 ? "" : "s"}…`
      : "Checked the USDA meal library…",
  );

  if (planDay) {
    const action = planDay.replaceTitle ? `replace ${planDay.replaceTitle}` : "add a meal";
    const budget = `${planDay.dayLabel} has room for ${planAllowance.toLocaleString()} kcal to ${action} within the ${planDay.targetKcal.toLocaleString()} kcal target.`;
    return finish({
      reply: rankedCurated.length
        ? `${budget} These verified meals fit your request and preferences.`
        : `${budget} I couldn’t find a verified match. Try a different craving or swap a meal already in your plan.`,
      suggestions: rankedCurated,
      searchedOnline: false,
    });
  }

  const chooseMatches = (
    pool: EvaluatedMealRecipe[],
    online: DiscoveredOnlineRecipe[],
    matchIntent: ParsedIntent,
    rankingIntent = matchIntent,
    tolerance = strictTolerance,
  ) => {
    // A hard macro-gram budget can only be honoured by a meal that publishes
    // the grams, so Mike answers with MORE verified meals (up to four).
    const curatedLimit = hasHardMacroConstraint(matchIntent) ? 4 : 2;
    const runPass = (respectSoftAvoid: boolean) => {
      let options: { relaxQuickTo20?: boolean; calorieTolerance?: number; respectSoftAvoid?: boolean } = {
        calorieTolerance: tolerance,
        respectSoftAvoid,
      };
      const select = () => ({
        curated: rankCuratedSuggestions(pool, rankingIntent, (item) => matches(item, matchIntent, options), curatedLimit),
        online: orderOnlineRecipes(
          online.filter((item) => matches(item, matchIntent, options)),
          matchIntent,
        ),
      });
      let found = select();
      if (found.curated.length === 0 && matchIntent.quickOnly && matchIntent.maxPrepMinutes == null) {
        options = { ...options, relaxQuickTo20: true };
        found = select();
      }
      const hasCalories = () => found.curated.length > 0 || found.online.some((item) => item.estimatedCalories != null);
      if (matchIntent.keywords.length === 0 && relaxedTolerance != null && !hasCalories()) {
        options = { relaxQuickTo20: true, calorieTolerance: relaxedTolerance, respectSoftAvoid };
        found = select();
        report("Widening the calorie window for matching meals…");
        if (!hasCalories()) {
          options = { relaxQuickTo20: true, respectSoftAvoid };
          found = select();
        }
      }
      return { ...found, options };
    };
    const freshPass = runPass(true);
    if (freshPass.curated.length === 0 && freshPass.online.length === 0 && softAvoid.size > 0) {
      return runPass(false);
    }
    return freshPass;
  };

  let checkingMyPlate = false;
  const myPlateBudget = {
    details: MYPLATE_DETAIL_LIMIT,
    onDetails: () => {
      if (checkingMyPlate) return;
      checkingMyPlate = true;
      report("Checking recipe ingredients and nutrition…");
    },
  };
  const route = cloudRoute();
  const previousVerified = modeChanged
    ? []
    : (previousSuggestions ?? []).filter((suggestion) =>
        isVerifiedSuggestion(suggestion) &&
        suggestionAllowed(suggestion, diet, exclusions) &&
        recipeMatchesLookingFor(suggestion, lookingFor, intent.mealSlot),
      );
  const requestApple = async () => {
    const { available } = await checkAppleIntelligenceAvailability({ signal });
    if (!available) return null;
    return generateAppleIntelligenceRecipeReply({
      prompt: trimmed,
      diet,
      exclusions,
      focusNutrients: combinedFocus,
      ...(lookingFor ? { lookingFor } : {}),
      ...(modeChanged && inferredPreviousMode ? { previousLookingFor: inferredPreviousMode } : {}),
      ...(modeChanged ? { modeSwitched: true } : {}),
      history: modeHistory,
      context,
      signal,
      candidateRecipes: mergeCandidates(toRecipeCandidates(rankedCurated), toRecipeCandidates(previousVerified)),
    });
  };

  report(`Searching online recipes for ${describeOnlineQuery(intent, intent.searchTerms)}${describeKcalGoal(intent)}…`);
  const [live, onDevice] = await Promise.all([
    searchLiveRecipes(intent, diet, exclusions, myPlateBudget, signal, undefined, avoidOnline),
    route ? Promise.resolve(null) : requestApple(),
  ]);
  let onlineRecipes = live.recipes;
  let onlineError = live.offline;

  if (route) {
    let match = chooseMatches(curatedPool, onlineRecipes, intent);
    const screened = prioritizeMatched([...match.curated, ...match.online], intent, true);
    report("Preparing a reply from matching recipes…");
    const cloud = await requestRecipeProxy(route, {
      prompt: trimmed,
      diet,
      exclusions,
      focusNutrients: combinedFocus,
      ...(lookingFor ? { lookingFor } : {}),
      ...(modeChanged && inferredPreviousMode ? { previousLookingFor: inferredPreviousMode } : {}),
      ...(modeChanged ? { modeSwitched: true } : {}),
      history: modeHistory,
      context,
      signal,
    }, screened);
    if (cloud?.reply || cloud?.recipes.length) {
      const extraTerms = cloud.searchTerms.filter((term) => !intent.searchTerms.includes(term) &&
        !textViolatesPreferences(term, diet, exclusions));
      if (cloud.wantsRecipes !== false && extraTerms.length) {
        const extra = await searchLiveRecipes(intent, diet, exclusions, myPlateBudget, signal, extraTerms, avoidOnline);
        onlineError = onlineError && extra.offline;
        onlineRecipes = mergeOnlineRecipes(onlineRecipes, extra.recipes);
        match = chooseMatches(curatedPool, onlineRecipes, intent);
      }
      const drafts = cloud.recipes
        .map(sanitizeCloudRecipe)
        .filter((recipe): recipe is DiscoveredOnlineRecipe => recipe != null)
        .filter((recipe) => matches(recipe, intent, match.options) && suggestionAllowed(recipe, diet, exclusions) &&
          ![recipe.title, ...recipe.steps].some((part) => UNVERIFIED_NUTRITION.test(part)));
      const ranked = prioritizeMatched([...match.curated, ...match.online, ...drafts], intent, true);
      const selectedOrder = new Map(cloud.selectedIds.map((id, index) => [id, index]));
      const ordered = selectedOrder.size > 0
        ? [
            ...ranked
              .filter((item) => selectedOrder.has(suggestionId(item)))
              .sort((a, b) => selectedOrder.get(suggestionId(a))! - selectedOrder.get(suggestionId(b))!),
            ...ranked.filter((item) => !selectedOrder.has(suggestionId(item))),
          ]
        : ranked;
      const suggestions = ordered.slice(0, 4);
      report(describeKeptStage(intent, suggestions.length));
      return finish({
        reply: suggestions.length ? finalizeAiReply(cloud.reply, suggestions, diet, exclusions) : buildSafeSummary([], diet, exclusions),
        suggestions, searchedOnline: true, onlineError, usedCloudAi: true,
      });
    }
  }

  const ai = route ? await requestApple() : onDevice;
  if (ai) {
    const aiIntent = mergeAppleIntent(intent, ai);
    // Only look up again when Apple produced search terms we have NOT tried
    // yet — and only terms that still name something to cook.
    const broadSlot = intent.mealSlot != null && intent.keywords.length === 0 && !intent.mealSlotInherited;
    const newTerms = broadSlot ? [] : sanitizeSearchTerms(ai.searchTerms).filter((term) => !intent.searchTerms.includes(term));
    if (newTerms.length > 0) {
      const extra = await searchLiveRecipes(aiIntent, diet, exclusions, myPlateBudget, signal, newTerms, avoidOnline);
      onlineError = onlineError && extra.offline;
      onlineRecipes = mergeOnlineRecipes(onlineRecipes, extra.recipes);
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
    const selected = chooseMatches(aiCuratedPool, onlineRecipes, matchIntent, aiIntent);
    // A hard macro-gram budget cannot be checked against an on-device draft
    // (no verified grams), so the draft is held back and the verified meals
    // answer the request instead.
    const hardMacro = hasHardMacroConstraint(matchIntent);

    const draft = ai.customRecipe;
    const safeDraft =
      draft &&
      !hardMacro &&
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

    const draftCard: GeneratedAiRecipe | undefined = safeDraft ? {
      kind: "ai",
      id: aiRecipeId(safeDraft.title),
      title: safeDraft.title,
      prepMinutes: safeDraft.prepMinutes,
      mealSlot: safeDraft.mealSlot ?? ai.mealSlot ?? aiIntent.mealSlot,
      ingredients: safeDraft.ingredients,
      steps: safeDraft.steps,
      sourceName: "Apple Intelligence",
    } : undefined;
    const primary = prioritizeMatched([...selected.curated, ...selected.online], matchIntent, true);
    if (draftCard && primary.length < 4 && !matchIntent.highProtein && matches(draftCard, matchIntent, selected.options)) {
      primary.push(draftCard);
    }
    const newSuggestions = distinctRecipes(primary).slice(0, 4);
    const rejectedTitles = draft && !safeDraft ? [draft.title] : [];
    const reply = seen.size > 0 && newSuggestions.length === 0
      ? "I’m out of new matches for that request. Try another ingredient or meal."
      : newSuggestions.length === 0
        ? buildSafeSummary(newSuggestions, diet, exclusions)
        : finalizeAiReply(ai.reply, newSuggestions, diet, exclusions, rejectedTitles);
    report(describeKeptStage(intent, newSuggestions.length));
    return finish({ reply, suggestions: newSuggestions, searchedOnline: true, onlineError, usedAppleIntelligence: true });
  }

  let match = chooseMatches(curatedPool, onlineRecipes, intent);
  const hardMacro = hasHardMacroConstraint(intent);
  const softWords = intent.keywords.filter((word) => SOFT_DESCRIPTORS.has(word) && !textViolatesPreferences(word, diet, exclusions));
  if (!match.curated.length && !match.online.length && softWords.length) {
    const keywords = intent.keywords.filter((keyword) => !softWords.includes(keyword));
    const wider = { ...intent, keywords, searchTerms: keywords.slice(0, 2) };
    report(`Broadening the search past “${softWords.slice(0, 2).join("”, “")}”…`);
    const extra = await searchLiveRecipes(wider, diet, exclusions, myPlateBudget, signal, undefined, avoidOnline);
    onlineError = onlineError && extra.offline;
    onlineRecipes = mergeOnlineRecipes(onlineRecipes, extra.recipes);
    match = chooseMatches(curatedPool, onlineRecipes, wider);
  }
  const online = intent.highProtein ? match.online : match.online.slice(0, 2);
  const candidates = intent.keywords.length && !hardMacro
    ? [...online, ...match.curated]
    : [...match.curated, ...online];
  const suggestions = prioritizeMatched(candidates, intent);

  const matchesForReply = distinctRecipes(suggestions.slice(0, 4));
  const onlineCount = matchesForReply.filter((item) => item.kind === "online").length;
  const curatedCount = matchesForReply.length - onlineCount;

  const displayLabel = (params.displayPrompt ?? trimmed).trim() || trimmed;
  const prefNote = buildPrefNote(diet, exclusions);
  const quickNote =
    intent.quickOnly && /\b(faster|quicker)\b/i.test(trimmed)
      ? " Showing quicker options."
      : "";
  const calorieNote = buildCalorieNote(intent);

  const nutrientNote =
    intent.requestedNutrients.length > 0
      ? ` Prioritizing ${intent.requestedNutrients.map((n) => NUTRIENT_MAP[n].label).join(" & ")}.`
      : "";

  // Mike is a meal coach: name the standout dish(es) and show the exact USDA
  // numbers for them. A web recipe is never given a number it did not
  // publish.
  const standoutLine = buildStandoutLine(matchesForReply);
  const macroNote = hardMacro
    ? " Every card below is USDA-verified, so the macros are exact."
    : "";

  let reply: string;
  if (matchesForReply.length === 0) {
    reply = seen.size > 0
      ? "I’m out of new matches for that request. Try another ingredient or meal."
      : onlineError
      ? `I couldn't reach online recipes right now and didn't find a match for "${displayLabel}" under your current preferences. Try a different ingredient or meal.`
      : `I searched online and my USDA library for "${displayLabel}", but nothing matched your request and food preferences${describeCalorieGoal(intent, true)}.${prefNote} Try another ingredient or cuisine!`;
  } else if (onlineCount > 0 && curatedCount > 0) {
    reply = `Nice — I found ${onlineCount} fresh online recipe${onlineCount === 1 ? "" : "s"} plus ${curatedCount} USDA-verified meal${curatedCount === 1 ? "" : "s"} you can log in one tap.${standoutLine}${calorieNote}${quickNote}${nutrientNote}${macroNote}${prefNote}`;
  } else if (onlineCount > 0) {
    reply = `Nice — I found ${onlineCount} fresh online recipe${onlineCount === 1 ? "" : "s"} for "${displayLabel}".${standoutLine}${calorieNote}${quickNote}${prefNote}`;
  } else if (onlineError) {
    reply = `Online search is offline right now, but I found ${curatedCount} USDA-verified meal${curatedCount === 1 ? "" : "s"} that match.${standoutLine}${quickNote}${nutrientNote}${macroNote}${prefNote}`;
  } else {
    reply = `Here ${curatedCount === 1 ? "is a USDA-verified meal" : `are ${curatedCount} USDA-verified meals`} that match your request.${standoutLine}${calorieNote}${quickNote}${nutrientNote}${macroNote}${prefNote}`;
  }

  report(describeKeptStage(intent, matchesForReply.length));
  return finish({ reply, suggestions: matchesForReply, searchedOnline: true, onlineError, usedCloudAi: false });
}
