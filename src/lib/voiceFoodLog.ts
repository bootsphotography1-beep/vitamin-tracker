import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { rememberBarcodeFood } from "./barcodeLookup";
import { customToFood } from "./foods";
import { isFoodScaleQuestion } from "./mikeChat";
import { cloudRoute, fetchJson } from "./mikeRecipeAssistant";
import { scaleFood, type MealSlot } from "./nutrition";
import { searchOnlineFoods } from "./onlineFoodSearch";
import { universalUnitsForFood } from "./portionUnits";
import { filterFoods } from "./search";
import type { CustomFood } from "./storage";
import { usualWeightsForQuery } from "./usualFoods";
import type { VoiceLogMealSlot, VoiceLogResult } from "../../supabase/functions/mike-chat/foodLogParser";

export interface VoiceLogParseItem {
  spoken: string;
  query: string;
  quantity: number;
  unit: string;
  estimatedGrams: number;
  confidence: number;
}

export interface VoiceLogResolvedItem {
  id: string;
  spoken: string;
  query: string;
  quantity: number;
  unit: string;
  unitGrams: number;
  grams: number;
  checked: boolean;
  food: Food | null;
  sourceLabel: string | null;
  calories: number | null;
  protein: number | null;
  carbohydrates: number | null;
  totalFat: number | null;
}

export interface VoiceLogPlan {
  intent: "log_food" | "question" | "recipe_request";
  mealSlot: MealSlot;
  reply: string;
  items: VoiceLogResolvedItem[];
}

const QUESTION_START =
  /^(?:what|why|how|when|where|who|which|can|could|should|would|is|are|do|does|did|am\s+i|tell\s+me|explain|describe|rate|compare|check)\b/i;
const RECIPE_PHRASE =
  /\b(?:recipes?|ideas?|suggestions?|suggest|recommend|what\s+(?:should|can|could)\s+i\s+(?:eat|cook|make)|find\s+(?:a|me|some)|looking\s+for|craving|high[- ]iron\s+dinner|quick\s+breakfast|quick\s+and\s+easy|high[- ]protein\s+(?:breakfast|lunch|dinner|meal))\b/i;
const GREETING_OR_THANKS = /^(?:hi|hello|hey|yo|thanks|thank\s+you|thx|good\s+(?:morning|afternoon|evening))\b/i;
const LOG_LEAD =
  /^(?:log\b|record\b|add\b|track\b|(?:i|we)\s+(?:just\s+)?(?:had|ate|drank|finished)\b|just\s+(?:had|ate|drank)\b|had\s+|ate\s+|drank\s+|for\s+(?:breakfast|lunch|dinner|supper|snacks?)\b|my\s+(?:breakfast|lunch|dinner|snacks?)\s+was\b)/i;
const QUANTITY_UNIT_PATTERN =
  /\b(?:\d+(?:\.\d+|\/\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|couple)\s+(?:large\s+|medium\s+|small\s+)?(?:eggs?|slices?|pieces?|cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|grams?|g\b|ml|bowls?|handfuls?|servings?|pats?|scoops?|fillets?|bananas?|apples?|coffees?|toasts?|yogurts?|avocados?|potatoes?|bagels?|muffins?)\b/i;
const MEAL_CONTEXT_PATTERN = /\bfor\s+(?:breakfast|lunch|dinner|supper|snacks?)\b/i;

export function inferMealSlotFromText(text: string, now: Date = new Date()): MealSlot {
  const lower = text.toLowerCase();
  if (/\b(?:breakfast|morning|brunch)\b/.test(lower)) return "breakfast";
  if (/\b(?:lunch|midday)\b/.test(lower)) return "lunch";
  if (/\b(?:dinner|supper|tonight)\b/.test(lower)) return "dinner";
  if (/\bsnacks?\b/.test(lower)) return "snacks";
  const hour = now.getHours();
  if (hour < 11) return "breakfast";
  if (hour < 15) return "lunch";
  if (hour < 21) return "dinner";
  return "snacks";
}

/** Fast client-side router: returns true when the utterance looks like food
 *  logging rather than a question, food-scale guide lookup, or recipe hunt. */
export function isLikelyFoodLogUtterance(prompt: string): boolean {
  const clean = prompt.trim();
  if (!clean) return false;
  if (isFoodScaleQuestion(clean)) return false;
  if (GREETING_OR_THANKS.test(clean) && !LOG_LEAD.test(clean)) return false;
  if (LOG_LEAD.test(clean) || /^(?:please\s+log|can\s+you\s+log)\b/i.test(clean)) return true;
  if (clean.endsWith("?") || QUESTION_START.test(clean)) return false;
  if (RECIPE_PHRASE.test(clean)) return false;
  if (MEAL_CONTEXT_PATTERN.test(clean) || QUANTITY_UNIT_PATTERN.test(clean)) return true;
  // Short comma/"and" food lists like "chicken, rice and broccoli" or "scrambled eggs, butter"
  if (/\b\d+(?:\.\d+)?(?:g|grams?|ml|oz)\b/i.test(clean)) return true;
  if (/(?:,| and | with | plus |&)/i.test(clean) && clean.split(/\s+/).length <= 16) return true;
  return false;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  half: 0.5,
  quarter: 0.25,
  eleven: 11,
  twelve: 12,
  dozen: 12,
  couple: 2,
};

const UNIT_ALIASES: Array<{ re: RegExp; unit: string; defaultGrams: number }> = [
  { re: /^(?:grams?|g)\b/i, unit: "g", defaultGrams: 1 },
  { re: /^(?:milliliters?|ml)\b/i, unit: "ml", defaultGrams: 1 },
  { re: /^(?:ounces?|oz)\b/i, unit: "oz", defaultGrams: 28.35 },
  { re: /^(?:tablespoons?|tbsp)\b/i, unit: "tbsp", defaultGrams: 15 },
  { re: /^(?:teaspoons?|tsp)\b/i, unit: "tsp", defaultGrams: 5 },
  { re: /^(?:cups?)\b/i, unit: "cup", defaultGrams: 240 },
  { re: /^(?:slices?|pieces?)\b/i, unit: "slice", defaultGrams: 32 },
  { re: /^(?:bowls?)\b/i, unit: "bowl", defaultGrams: 250 },
  { re: /^(?:scoops?)\b/i, unit: "scoop", defaultGrams: 30 },
  { re: /^(?:pats?)\b/i, unit: "pat", defaultGrams: 5 },
  { re: /^(?:handfuls?)\b/i, unit: "handful", defaultGrams: 30 },
  { re: /^(?:fillets?)\b/i, unit: "fillet", defaultGrams: 140 },
  { re: /^(?:servings?)\b/i, unit: "serving", defaultGrams: 100 },
];

const DEFAULT_FOOD_GRAMS: Array<{ re: RegExp; unit: string; grams: number }> = [
  { re: /\beggs?\b/i, unit: "large egg", grams: 50 },
  { re: /\bbanana\b/i, unit: "banana", grams: 118 },
  { re: /\bapple\b/i, unit: "apple", grams: 182 },
  { re: /\bavocado\b/i, unit: "avocado", grams: 150 },
  { re: /\btoast|bread\b/i, unit: "slice", grams: 32 },
  { re: /\bbutter\b/i, unit: "tbsp", grams: 14 },
  { re: /\boil\b/i, unit: "tbsp", grams: 14 },
  { re: /\bcoffee|tea|latte\b/i, unit: "cup", grams: 240 },
  { re: /\bmilk\b/i, unit: "cup", grams: 244 },
  { re: /\byogurt\b/i, unit: "cup", grams: 170 },
  { re: /\boat(?:s|meal)\b/i, unit: "cup cooked", grams: 234 },
  { re: /\brice\b/i, unit: "cup cooked", grams: 158 },
  { re: /\bchicken\b/i, unit: "serving", grams: 140 },
  { re: /\bsalmon|fish|tuna\b/i, unit: "fillet", grams: 140 },
  { re: /\bbroccoli\b/i, unit: "cup", grams: 91 },
  { re: /\bspinach|kale|greens\b/i, unit: "cup", grams: 30 },
  { re: /\bcheese\b/i, unit: "oz", grams: 28 },
];

function stripLoggingFraming(raw: string): string {
  let s = raw.trim().replace(/[.!?]+$/, "");
  s = s.replace(
    /^(?:please\s+)?(?:can\s+you\s+)?(?:log|record|add|track)\s+(?:that\s+)?(?:(?:i|we)\s+(?:just\s+)?(?:had|ate|drank)\s+)?/i,
    "",
  );
  s = s.replace(/^(?:i|we)\s+(?:just\s+)?(?:had|ate|drank|finished)\s+/i, "");
  s = s.replace(/^just\s+(?:had|ate|drank)\s+/i, "");
  s = s.replace(/^my\s+(?:breakfast|lunch|dinner|supper|snacks?)\s+was\s+/i, "");
  s = s.replace(/^for\s+(?:breakfast|lunch|dinner|supper|snacks?)\s*(?:i\s+(?:had|ate)\s+)?/i, "");
  s = s.replace(/\s+(?:for\s+)?(?:breakfast|lunch|dinner|supper|snacks?)(?:\s+today|\s+this\s+morning|\s+tonight)?$/i, "");
  s = s.replace(/\s+(?:today|this\s+morning|tonight)$/i, "");
  return s.trim();
}

function parseLeadingQuantityAndUnit(chunk: string): VoiceLogParseItem | null {
  const spoken = chunk.trim();
  if (!spoken) return null;
  let rest = spoken.replace(/^(?:a\s+)?splash\s+of\s+/i, "2 tbsp ").replace(/^(?:a\s+)?(?:glass|mug|can|bottle|bowl|bar|scoop)\s+of\s+/i, (m) => ({ glass: "1 cup ", mug: "1 cup ", can: "1 can ", bottle: "1 bottle ", bowl: "1 bowl ", bar: "1 bar ", scoop: "1 scoop " }[m.trim().toLowerCase().replace(/\s+of$/, "")] ?? m));

  let quantity = 1;
  const mixed = rest.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)\s+/);
  const fracMatch = rest.match(/^(\d+)\s*\/\s*(\d+)\s*/);
  const numMatch = rest.match(/^(\d+(?:\.\d+)?)(?=\s|[a-z])/i);
  const wordMatch = rest.match(/^(a\s+couple(?:\s+of)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|half|quarter)\s+/i);

  if (mixed) {
    quantity = Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    rest = rest.slice(mixed[0].length).trim();
  } else if (fracMatch) {
    const den = Number(fracMatch[2]);
    quantity = den > 0 ? Number(fracMatch[1]) / den : 1;
    rest = rest.slice(fracMatch[0].length).trim();
  } else if (numMatch) {
    quantity = Math.max(0.1, Number(numMatch[1]));
    rest = rest.slice(numMatch[0].length).trim();
  } else if (wordMatch) {
    quantity = NUMBER_WORDS[wordMatch[1].toLowerCase()] ?? 2;
    rest = rest.slice(wordMatch[0].length).trim();
    if (/^and\s+a\s+half\b/i.test(rest)) { quantity += 0.5; rest = rest.replace(/^and\s+a\s+half\s*/i, ""); }
    if (wordMatch[1].toLowerCase() === "half") rest = rest.replace(/^a\s+/i, "");
    if (/^and\s+a\s+half\b/i.test(rest)) { quantity += 0.5; rest = rest.replace(/^and\s+a\s+half\s*/i, ""); }
  }

  let unit: string | null = null;
  let gramsPerUnit: number | null = null;
  for (const alias of UNIT_ALIASES) {
    const match = rest.match(alias.re);
    if (match) {
      unit = alias.unit;
      gramsPerUnit = alias.defaultGrams;
      rest = rest.slice(match[0].length).trim();
      rest = rest.replace(/^of\s+/i, "").trim();
      break;
    }
  }

  // Size adjectives when no explicit weight/cup unit was given
  rest = rest.replace(/^(?:large|medium|small|whole|big|little)\s+/i, "").trim();
  const query = rest.trim();
  if (!query) return null;

  if (!unit || gramsPerUnit == null) {
    const foodDefault = DEFAULT_FOOD_GRAMS.find((entry) => entry.re.test(query));
    unit = foodDefault?.unit ?? "serving";
    gramsPerUnit = foodDefault?.grams ?? 100;
  }

  const estimatedGrams = Math.min(5000, Math.max(1, Math.round(quantity * gramsPerUnit)));
  return {
    spoken,
    query,
    quantity,
    unit,
    estimatedGrams,
    confidence: 0.72,
  };
}

/** Split compound utterances while protecting two-word phrases with "and"/"with" like
 *  "mac and cheese". */
function splitFoodClauses(cleaned: string): string[] {
  const placeholder = cleaned.replace(/\bmac\s+and\s+cheese\b/gi, "mac__and__cheese").replace(/\b(coffee|tea)\s+with\s+(?:a\s+)?(milk|cream)\b/gi,"$1, 2 tbsp $2");
  return placeholder
    .split(/\s*(?:,|;|\band\b|\bwith\b|\bplus\b|\s&\s|\n|\.\s+)\s*/i)
    .map((part) => part.replace(/__(and|with)__/g, " $1 ").trim())
    .filter((part) => part.length > 0);
}

const BARE_MEAL_PROMPT = /^(?:my\s+)?(?:breakfast|lunch|dinner|supper|snacks?)$/i;

export function parseFoodLogLocally(
  text: string,
  now: Date = new Date(),
): {
  intent: "log_food";
  mealSlot: MealSlot;
  items: VoiceLogParseItem[];
  reply: string;
} {
  const mealSlot = inferMealSlotFromText(text, now);
  const slotTitle = mealSlot[0].toUpperCase() + mealSlot.slice(1);
  if (BARE_MEAL_PROMPT.test(text.replace(/^(?:please\s+)?(?:log|record|add|track)\s+/i, "").trim())) {
    return {
      intent: "log_food",
      mealSlot,
      items: [],
      reply: `Sure — tell me what you had for ${slotTitle}, and I’ll look up each item to check before logging.`,
    };
  }
  const stripped = stripLoggingFraming(text);
  if (!stripped || BARE_MEAL_PROMPT.test(stripped)) {
    return {
      intent: "log_food",
      mealSlot,
      items: [],
      reply: `Sure — tell me what you had for ${slotTitle}, and I’ll look up each item to check before logging.`,
    };
  }
  const items = splitFoodClauses(stripped)
    .map(parseLeadingQuantityAndUnit)
    .filter((item): item is VoiceLogParseItem => item !== null)
    .slice(0, 16);

  return {
    intent: "log_food",
    mealSlot,
    items,
    reply: items.length > 0
      ? `Got it — check these portions for ${slotTitle} and tap Log.`
      : `Tell me what you ate for ${slotTitle} (for example: "2 scrambled eggs and a banana").`,
  };
}

function queryFallbacks(query: string): string[] {
  const clean = query.trim().toLowerCase().replace(/,\s*/g, " ").replace(/\s+/g," ");
  const candidates = [clean];
  const mapped: string[] = [];
  if (/\bsourdough\s+toast\b|\btoast\b/.test(clean)) mapped.push("sourdough bread", "bread");
  if (/\bscrambled\s+eggs?\b/.test(clean)) mapped.push("egg", "eggs");
  if (/\bblack\s+coffee\b/.test(clean)) mapped.push("coffee");
  if (/\b(?:latte|espresso|coffee)\b/.test(clean)) mapped.push("coffee");
  if (/\b(?:oatmeal|oats)\b/.test(clean)) mapped.push("oats", "oatmeal");
  if (/\bpb\b/.test(clean)) mapped.push("peanut butter");
  const withoutModifiers = clean
    .replace(/\b(?:black|fresh|raw|cooked|steamed|grilled|roasted|baked|plain|unsweetened|salted|unsalted)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (withoutModifiers && withoutModifiers !== clean) candidates.push(withoutModifiers);
  candidates.push(...mapped);
  const words = (withoutModifiers || clean).split(/\s+/).filter((w) => w.length >= 3);
  if (words.length > 1) candidates.push(words[words.length - 1]);
  return [...new Set(candidates.filter(Boolean))];
}

function resolvePortion(food: Food, item: VoiceLogParseItem): {
  quantity: number;
  unit: string;
  unitGrams: number;
  grams: number;
} {
  const unitLower = item.unit.toLowerCase();
  const exactUnit = /^(?:g|gram|grams|ml|oz|lb|fl oz|tsp|tbsp|cup)$/.test(unitLower) ? unitLower : null;
  if (exactUnit && (exactUnit === "g" || exactUnit.startsWith("gram"))) return { quantity: item.quantity, unit: "g", unitGrams: 1, grams: Math.max(1, Math.round(item.quantity)) };
  const uni = universalUnitsForFood(food.servings).find((u) => exactUnit && (u.id.toLowerCase() === exactUnit || u.label.toLowerCase() === exactUnit));
  if (uni?.grams) return { quantity: item.quantity, unit: uni.label, unitGrams: uni.grams, grams: Math.max(1, Math.round(item.quantity * uni.grams)) };
  const matchingServing = food.servings.find((s) => {
    const lbl = s.label.toLowerCase();
    const escaped = unitLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(lbl);
  });
  if (matchingServing && matchingServing.grams > 0) {
    const multiplier = matchingServing.label.match(/^(\d+(?:\.\d+)?|\d+\/\d+)/);
    const divisor = multiplier ? (multiplier[1].includes("/") ? Number(multiplier[1].split("/")[0]) / Number(multiplier[1].split("/")[1]) : Number(multiplier[1])) : 1;
    const unitGrams = matchingServing.grams / Math.max(0.01, divisor);
    return {
      quantity: item.quantity,
      unit: matchingServing.label,
      unitGrams,
      grams: Math.max(1, Math.round(item.quantity * unitGrams)),
    };
  }

  const uniFallback = universalUnitsForFood(food.servings).find((u) => {
    const lbl = u.label.toLowerCase();
    return u.id === unitLower || lbl === unitLower || lbl.includes(unitLower);
  });
  if (uniFallback && uniFallback.grams > 0) {
    return {
      quantity: item.quantity,
      unit: uniFallback.label,
      unitGrams: uniFallback.grams,
      grams: Math.max(1, Math.round(item.quantity * uniFallback.grams)),
    };
  }

  const grams = Math.max(1, Math.round(item.estimatedGrams));
  const qty = Math.max(0.25, item.quantity);
  const unitGrams = Math.max(1, Math.round((grams / qty) * 10) / 10);
  return {
    quantity: item.quantity,
    unit: item.unit || "serving",
    unitGrams,
    grams,
  };
}

export interface ResolveVoiceFoodOptions {
  customFoods?: CustomFood[];
  catalogFoods?: readonly Food[];
  offlineOnly?: boolean;
  signal?: AbortSignal;
}

export async function resolveVoiceFoodItems(
  parsedItems: readonly VoiceLogParseItem[],
  options: ResolveVoiceFoodOptions = {},
): Promise<VoiceLogResolvedItem[]> {
  const customFoodsConverted = (options.customFoods ?? []).filter((c) => !c.quickMacro).map(customToFood);
  const customIds = new Set(customFoodsConverted.map((c) => c.id));
  const catalog = options.catalogFoods ?? loadedCatalogFoods() ?? FOODS;
  const pool = [...customFoodsConverted, ...catalog];
  const needsFullCatalog = !options.catalogFoods && !loadedCatalogFoods() && parsedItems.some((item) => !queryFallbacks(item.query).some((q) => filterFoods(pool, q, "all", { usual: usualWeightsForQuery(item.query) }).length));
  const fullCatalog = needsFullCatalog ? await loadCatalog().catch(() => null) : null;

  return Promise.all(
    parsedItems.map(async (item, index): Promise<VoiceLogResolvedItem> => {
      const id = `vitem-${index}-${item.query.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24)}`;
      const usual = usualWeightsForQuery(item.query);
      let matched: Food | null = null;
      let isOnlineMatch = false;

      for (const candidateQuery of queryFallbacks(item.query)) {
        const hits = filterFoods(pool, candidateQuery, "all", { usual });
        if (hits.length > 0) {
          matched = hits[0];
          break;
        }
      }

      if (!matched && fullCatalog) {
        try {
          const expandedPool = [...customFoodsConverted, ...fullCatalog];
          for (const candidateQuery of queryFallbacks(item.query)) {
            const hits = filterFoods(expandedPool, candidateQuery, "all", { usual });
            if (hits.length > 0) {
              matched = hits[0];
              break;
            }
          }
        } catch {
          // ignore catalog chunk load errors offline
        }
      }

      if (!matched && !options.offlineOnly) {
        try {
          const online = await searchOnlineFoods(item.query, { signal: options.signal });
          if (online.foods.length > 0) {
            matched = online.foods[0];
            rememberBarcodeFood(matched);
            isOnlineMatch = true;
          }
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") throw error;
        }
      }

      if (!matched) {
        return {
          id,
          spoken: item.spoken,
          query: item.query,
          quantity: item.quantity,
          unit: item.unit,
          unitGrams: Math.max(1, Math.round(item.estimatedGrams / Math.max(0.25, item.quantity))),
          grams: Math.max(1, Math.round(item.estimatedGrams)),
          checked: false,
          food: null,
          sourceLabel: null,
          calories: null,
          protein: null,
          carbohydrates: null,
          totalFat: null,
        };
      }

      const portion = resolvePortion(matched, item);
      const scaled = scaleFood(matched, portion.grams);
      const sourceLabel = customIds.has(matched.id)
        ? "Your custom food"
        : usual.has(matched.id)
          ? "Your usual"
          : isOnlineMatch
            ? "Online"
            : matched.source === "usda"
              ? "USDA"
              : "Label";

      return {
        id,
        spoken: item.spoken,
        query: item.query,
        quantity: portion.quantity,
        unit: portion.unit,
        unitGrams: portion.unitGrams,
        grams: portion.grams,
        checked: true,
        food: matched,
        sourceLabel,
        calories: scaled.energy ?? null,
        protein: scaled.protein ?? null,
        carbohydrates: scaled.carbohydrates ?? null,
        totalFat: scaled.totalFat ?? null,
      };
    }),
  );
}

export interface ParseAndResolveOptions extends ResolveVoiceFoodOptions {
  now?: Date;
}

export async function parseAndResolveVoiceLog(
  prompt: string,
  options: ParseAndResolveOptions = {},
): Promise<VoiceLogPlan> {
  const now = options.now ?? new Date();
  let parsed: VoiceLogResult | null = null;

  const route = options.offlineOnly ? null : cloudRoute();
  if (route && (typeof navigator === "undefined" || navigator.onLine !== false)) {
    try {
      const response = await fetchJson<VoiceLogResult>(route.url, {
        method: "POST",
        headers: route.headers,
        signal: options.signal,
        timeoutMs: 8000,
        body: {
          kind: "voice_log",
          prompt,
          currentHour: now.getHours(),
        },
      });
      if (response && typeof response === "object" && typeof response.intent === "string") {
        parsed = response;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
    }
  }

  if (parsed && parsed.intent !== "log_food") {
    return {
      intent: parsed.intent,
      mealSlot: inferMealSlotFromText(prompt, now),
      reply: parsed.reply ?? "",
      items: [],
    };
  }

  const local = parseFoodLogLocally(prompt, now);
  const localOrCloud = parsed && parsed.intent === "log_food" && Array.isArray(parsed.items) && parsed.items.length > 0
    ? {
        intent: "log_food" as const,
        mealSlot: (parsed.mealSlot as VoiceLogMealSlot | null) ?? inferMealSlotFromText(prompt, now),
        items: parsed.items,
        reply: parsed.reply || `Got it — check these portions and tap Log.`,
      }
    : local;

  const resolvedItems = localOrCloud.items.length > 0
    ? await resolveVoiceFoodItems(localOrCloud.items, options)
    : [];

  return {
    intent: "log_food",
    mealSlot: localOrCloud.mealSlot,
    reply: localOrCloud.reply,
    items: resolvedItems,
  };
}
