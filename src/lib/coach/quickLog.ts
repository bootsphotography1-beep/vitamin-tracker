import type { Food } from "../../data/foodTypes";
import { gramsForLoggedAmount, loggedAmountFromQuantity, type LoggedAmount } from "../loggedAmount";
import { round, scaleFood, type MealSlot } from "../nutrition";
import type { DiaryEntry } from "../storage";

/**
 * Post-model Quick Log validation (SPEC §6.3, §9). Pure and fail-closed:
 * untrusted model matches are accepted only as a complete batch whose foods
 * sit in explicit user spans, resolve to local catalogue records, and carry
 * catalogue-derived precise macros. No parser, network, logging, storage,
 * clock, or randomness — the caller supplies date, addedAt, ids, and hour.
 */

export type QuickLogMealId = MealSlot;

export const QUICK_LOG_MAX_ITEMS = 20;
export const QUICK_LOG_MAX_LINE_CHARS = 500;
export const QUICK_LOG_MAX_AMOUNT = 1000;
export const QUICK_LOG_MIN_GRAMS = 1;
export const QUICK_LOG_MAX_GRAMS_PER_ENTRY = 5000;

const MAX_ENTRY_ID_CHARS = 128;

export interface QuickLogMacros {
  energy: number;
  protein: number;
  carbohydrates: number;
  totalFat: number;
}

export interface QuickLogBatchInput {
  line: string;
  hour: number;
  date: string;
  addedAt: number;
  /** Assigned to verified entries in span order. */
  entryIds: readonly string[];
  /** Local catalogue records. Lookup is by exact id only. */
  catalogue: readonly Food[];
  /** Untrusted model output, validated at runtime. */
  matches: readonly unknown[];
}

export interface VerifiedQuickLogItem {
  foodId: string;
  entry: DiaryEntry;
  macros: QuickLogMacros;
  spanStart: number;
  spanEnd: number;
}

export type QuickLogRejection =
  | "invalid-input"
  | "invalid-line"
  | "invalid-hour"
  | "ambiguous-meal"
  | "invalid-date"
  | "invalid-added-at"
  | "invalid-entry-ids"
  | "invalid-catalogue"
  | "empty-batch"
  | "batch-too-large"
  | "invalid-match"
  | "unknown-food"
  | "duplicate-food"
  | "invalid-amount"
  | "amount-out-of-bounds"
  | "unresolved-unit"
  | "grams-mismatch"
  | "missing-macros"
  | "invalid-macros"
  | "macros-mismatch"
  | "meal-mismatch"
  | "span-out-of-range"
  | "span-text-mismatch"
  | "span-overlap"
  | "span-food-mismatch"
  | "uncovered-words";

export type QuickLogBatchResult =
  | { ok: true; meal: QuickLogMealId; items: VerifiedQuickLogItem[]; entries: DiaryEntry[] }
  | { ok: false; reason: QuickLogRejection };

/* ------------------------------------------------------------------ meal */

const MEAL_BY_WORD: Readonly<Record<string, QuickLogMealId>> = {
  breakfast: "breakfast",
  lunch: "lunch",
  dinner: "dinner",
  supper: "dinner",
  snack: "snacks",
  snacks: "snacks",
};

function mealForHour(hour: number): QuickLogMealId {
  if (hour >= 5 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 15) return "lunch";
  if (hour >= 18 && hour < 22) return "dinner";
  return "snacks";
}

/**
 * Meal from explicit words first, else local time of day.
 * Returns null (uncertain) for an invalid hour, an ambiguous line (two
 * different meals, "brunch", or a negated meal), or a non-string line.
 */
export function quickLogMeal(line: string, hour: number): QuickLogMealId | null {
  if (typeof line !== "string" || !Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  const tokens = tokenize(line).map((t) => t.text.toLowerCase());
  let explicit: QuickLogMealId | null = null;
  let ambiguous = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    if (token === "brunch") ambiguous = true;
    const meal = MEAL_BY_WORD[token];
    if (!meal) continue;
    const negated = tokens.slice(Math.max(0, i - 3), i).some((t) => t === "not" || t === "no" || t === "never" || t === "don");
    if (negated) ambiguous = true;
    if (explicit && explicit !== meal) ambiguous = true;
    explicit = meal;
  }
  if (ambiguous) return null;
  return explicit ?? mealForHour(hour);
}

/* ------------------------------------------------------------------ tokens */

interface Token {
  text: string;
  start: number;
  end: number;
}

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(TOKEN_RE)) {
    const start = m.index ?? 0;
    out.push({ text: m[0], start, end: start + m[0].length });
  }
  return out;
}

function singularize(token: string): string {
  if (token.length <= 2) return token;
  if (token.endsWith("ies") && token.length > 3) return `${token.slice(0, -3)}y`;
  if (/(ches|shes|sses|xes|zes|oes)$/.test(token)) return token.slice(0, -2);
  if (token.endsWith("s") && !token.endsWith("ss") && !token.endsWith("us") && !token.endsWith("is")) {
    return token.slice(0, -1);
  }
  return token;
}

function normalizeToken(raw: string): string {
  let t = raw.toLowerCase().replace(/[’']/g, "");
  if (t === "yoghurt" || t === "yoghurts") t = "yogurt";
  t = singularize(t);
  return t === "yoghurt" ? "yogurt" : t;
}

const NUMBER_WORDS = [
  "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
  "eighteen", "nineteen", "twenty", "thirty", "forty", "fifty", "sixty", "seventy",
  "eighty", "ninety", "hundred", "thousand", "million", "half", "quarter", "third",
  "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh",
  "twelfth", "dozen", "couple", "few", "some", "a", "an",
];

const UNIT_WORDS = [
  "g", "gram", "oz", "ounce", "lb", "pound", "ml", "millilitre", "milliliter",
  "litre", "liter", "gallon", "pint", "quart", "cup", "tablespoon", "tbsp",
  "teaspoon", "tsp", "fl", "fluid", "serving", "scoop", "piece", "slice",
  "handful", "pinch", "clove", "head", "stalk", "bunch", "can", "bottle",
  "glass", "bowl", "plate", "container", "pack", "packet", "bar", "strip",
  "sheet", "drop", "dash", "whole",
];

const DESCRIPTOR_WORDS = [
  "raw", "fresh", "frozen", "cooked", "uncooked", "boiled", "fried", "baked",
  "grilled", "roasted", "steamed", "poached", "scrambled", "plain", "dried",
  "dry", "canned", "whole", "sliced", "chopped", "diced", "minced", "ground",
  "lean", "large", "small", "medium", "big", "little", "tiny", "jumbo", "mini",
  "ripe", "sweet", "sour", "salted", "unsalted", "smoked", "cured", "marinated",
  "seasoned", "prepared", "instant", "regular", "organic", "natural", "homemade",
  "hot", "cold", "warm", "soft", "hard", "crisp", "crispy", "creamy", "fat", "free",
];

const GRAMMAR_WORDS = [
  "the", "and", "or", "with", "plus", "for", "as", "at", "on", "in", "of", "to",
  "per", "from", "by", "into", "over", "under", "is", "are", "was", "were", "be",
  "been", "being", "am", "do", "does", "did", "have", "has", "had", "having",
  "ate", "eat", "eaten", "eating", "drank", "drink", "drinking", "consume", "consumed",
  "log", "logged", "add", "added", "i", "you", "he", "she", "it", "we", "they",
  "me", "him", "her", "us", "them", "my", "your", "his", "its", "our", "their",
  "this", "that", "these", "those", "today", "tonight", "yesterday", "morning",
  "afternoon", "evening", "night", "noon", "midnight", "now", "later", "early",
  "late", "please", "just", "also", "too", "very", "really", "about", "around",
  "approximately", "roughly", "nearly", "almost", "n",
  "breakfast", "lunch", "dinner", "supper", "snack", "snacks", "brunch",
];

function normalizedSet(words: readonly string[]): Set<string> {
  return new Set(words.map(normalizeToken));
}

const NUMBER_TOKEN_SET = normalizedSet(NUMBER_WORDS);
const UNIT_TOKEN_SET = normalizedSet(UNIT_WORDS);
const DESCRIPTOR_TOKEN_SET = normalizedSet(DESCRIPTOR_WORDS);
const FILLER_TOKEN_SET = new Set<string>([
  ...NUMBER_TOKEN_SET,
  ...UNIT_TOKEN_SET,
  ...DESCRIPTOR_TOKEN_SET,
  ...normalizedSet(GRAMMAR_WORDS),
]);
const IDENTITY_STOP_SET = new Set<string>([
  ...DESCRIPTOR_TOKEN_SET,
  ...normalizedSet(["a", "an", "the", "and", "or", "of"]),
]);
const SPAN_STOP_SET = new Set<string>([
  ...NUMBER_TOKEN_SET,
  ...UNIT_TOKEN_SET,
  ...IDENTITY_STOP_SET,
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(obj).every((k) => set.has(k));
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function sameRounded(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && round(a, 2) === round(b, 2);
}

function isValidDateKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day <= daysInMonth;
}

function validateCatalogue(raw: unknown): Map<string, Food> | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const byId = new Map<string, Food>();
  for (const item of raw) {
    if (!isRecord(item)) return null;
    if (!isNonEmptyString(item.id) || !isNonEmptyString(item.name)) return null;
    if (item.qualifier !== undefined && typeof item.qualifier !== "string") return null;
    if (item.brand !== undefined && typeof item.brand !== "string") return null;
    if (!isRecord(item.per100g)) return null;
    for (const v of Object.values(item.per100g)) {
      if (v !== undefined && !isFiniteNonNegative(v)) return null;
    }
    if (!Array.isArray(item.servings)) return null;
    for (const s of item.servings) {
      if (!isRecord(s) || !isNonEmptyString(s.label)) return null;
      if (typeof s.grams !== "number" || !Number.isFinite(s.grams) || s.grams <= 0) return null;
    }
    if (byId.has(item.id)) return null;
    byId.set(item.id, item as unknown as Food);
  }
  return byId;
}

/* ------------------------------------------------------------------ batch */

interface Candidate {
  food: Food;
  logged: LoggedAmount;
  grams: number;
  macros: QuickLogMacros;
  spanStart: number;
  spanEnd: number;
}

const MATCH_KEYS = [
  "foodId", "amount", "unit", "spanStart", "spanEnd", "spanText", "grams", "macros", "meal",
] as const;
const MACRO_KEYS = ["energy", "protein", "carbohydrates", "totalFat"] as const;

export function buildVerifiedQuickLogBatch(input: QuickLogBatchInput): QuickLogBatchResult {
  const fail = (reason: QuickLogRejection): QuickLogBatchResult => ({ ok: false, reason });
  if (!isRecord(input)) return fail("invalid-input");
  const raw = input as unknown as Record<string, unknown>;

  const line = raw.line;
  if (
    typeof line !== "string" ||
    line.trim().length === 0 ||
    line.length > QUICK_LOG_MAX_LINE_CHARS ||
    /[\u0000-\u001f\u007f]/.test(line)
  ) {
    return fail("invalid-line");
  }

  const hour = raw.hour;
  if (typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23) {
    return fail("invalid-hour");
  }
  const meal = quickLogMeal(line, hour);
  if (!meal) return fail("ambiguous-meal");

  if (!isValidDateKey(raw.date)) return fail("invalid-date");
  const date = raw.date;

  const addedAt = raw.addedAt;
  if (typeof addedAt !== "number" || !Number.isSafeInteger(addedAt) || addedAt < 0) {
    return fail("invalid-added-at");
  }

  const catalogue = validateCatalogue(raw.catalogue);
  if (!catalogue) return fail("invalid-catalogue");

  const matchesRaw = raw.matches;
  if (!Array.isArray(matchesRaw)) return fail("invalid-match");
  if (matchesRaw.length === 0) return fail("empty-batch");
  if (matchesRaw.length > QUICK_LOG_MAX_ITEMS) return fail("batch-too-large");

  const idsRaw = raw.entryIds;
  if (!Array.isArray(idsRaw) || idsRaw.length !== matchesRaw.length) return fail("invalid-entry-ids");
  const entryIds: string[] = [];
  for (const id of idsRaw) {
    if (typeof id !== "string" || id.trim().length === 0 || id.length > MAX_ENTRY_ID_CHARS || /\s/.test(id)) {
      return fail("invalid-entry-ids");
    }
    if (entryIds.includes(id)) return fail("invalid-entry-ids");
    entryIds.push(id);
  }

  const tokens = tokenize(line);
  const candidates: Candidate[] = [];
  const seenFoodIds = new Set<string>();

  for (const item of matchesRaw) {
    if (!isRecord(item) || !hasOnlyKeys(item, MATCH_KEYS)) return fail("invalid-match");

    const foodId = item.foodId;
    if (!isNonEmptyString(foodId)) return fail("invalid-match");
    const food = catalogue.get(foodId);
    if (!food) return fail("unknown-food");
    if (seenFoodIds.has(foodId)) return fail("duplicate-food");
    seenFoodIds.add(foodId);

    const amount = item.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount > QUICK_LOG_MAX_AMOUNT) {
      return fail("invalid-amount");
    }
    const unit = item.unit;
    if (!isNonEmptyString(unit) || unit.trim().length > 64 || /[\u0000-\u001f\u007f]/.test(unit)) {
      return fail("invalid-match");
    }

    const spanStart = item.spanStart;
    const spanEnd = item.spanEnd;
    if (
      typeof spanStart !== "number" || !Number.isSafeInteger(spanStart) ||
      typeof spanEnd !== "number" || !Number.isSafeInteger(spanEnd) ||
      spanStart < 0 || spanEnd <= spanStart || spanEnd > line.length
    ) {
      return fail("span-out-of-range");
    }
    const slice = line.slice(spanStart, spanEnd);
    if (slice.trim().length === 0) return fail("span-out-of-range");
    if (item.spanText !== undefined) {
      if (typeof item.spanText !== "string" || item.spanText.trim().toLowerCase() !== slice.trim().toLowerCase()) {
        return fail("span-text-mismatch");
      }
    }

    const logged = loggedAmountFromQuantity(amount, unit);
    if (!logged) return fail("invalid-amount");
    const gramsRaw = gramsForLoggedAmount(logged, food.servings);
    if (gramsRaw === null) return fail("unresolved-unit");
    const grams = round(gramsRaw, 2);
    if (!Number.isFinite(grams) || grams < QUICK_LOG_MIN_GRAMS || grams > QUICK_LOG_MAX_GRAMS_PER_ENTRY) {
      return fail("amount-out-of-bounds");
    }
    if (item.grams !== undefined) {
      if (typeof item.grams !== "number" || !Number.isFinite(item.grams) || !sameRounded(item.grams, grams)) {
        return fail("grams-mismatch");
      }
    }

    const scaled = scaleFood(food, grams);
    const macroValues: Record<string, number | null> = {
      energy: scaled.energy,
      protein: scaled.protein,
      carbohydrates: scaled.carbohydrates,
      totalFat: scaled.totalFat,
    };
    if (Object.values(macroValues).some((v) => v === null)) return fail("missing-macros");
    if (Object.values(macroValues).some((v) => typeof v !== "number" || !Number.isFinite(v) || (v as number) < 0)) {
      return fail("invalid-macros");
    }
    const macros: QuickLogMacros = {
      energy: macroValues.energy as number,
      protein: macroValues.protein as number,
      carbohydrates: macroValues.carbohydrates as number,
      totalFat: macroValues.totalFat as number,
    };

    if (item.macros !== undefined) {
      if (!isRecord(item.macros) || !hasOnlyKeys(item.macros, MACRO_KEYS)) return fail("invalid-macros");
      for (const key of MACRO_KEYS) {
        const v = item.macros[key];
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return fail("invalid-macros");
        if (!sameRounded(v, macros[key])) return fail("macros-mismatch");
      }
    }

    if (item.meal !== undefined && item.meal !== meal) return fail("meal-mismatch");

    // The span's content words must name this catalogue food (quantities,
    // units, and generic descriptors aside). A span naming another food fails.
    const inSpan = tokens.filter((t) => t.start < spanEnd && t.end > spanStart);
    const spanContent = inSpan.map((t) => normalizeToken(t.text)).filter((t) => !SPAN_STOP_SET.has(t) && !/^\d+(?:\.\d+)?$/.test(t));
    if (spanContent.length === 0) return fail("span-food-mismatch");
    const foodTokens = tokenize(`${food.name} ${food.qualifier ?? ""} ${food.brand ?? ""}`)
      .map((t) => normalizeToken(t.text))
      .filter((t) => !IDENTITY_STOP_SET.has(t));
    const foodTokenSet = new Set(foodTokens);
    if (!spanContent.every((t) => foodTokenSet.has(t))) return fail("span-food-mismatch");

    candidates.push({ food, logged, grams, macros, spanStart, spanEnd });
  }

  const sorted = [...candidates].sort((a, b) => a.spanStart - b.spanStart || a.spanEnd - b.spanEnd);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (prev && curr && curr.spanStart < prev.spanEnd) return fail("span-overlap");
  }

  // Every word in the line must be inside a verified span or be filler
  // (quantity, unit, meal, connector, or verb). Anything else means the
  // batch does not account for the whole line — a partial result.
  for (const token of tokens) {
    const covered = sorted.some((c) => token.start < c.spanEnd && token.end > c.spanStart);
    if (covered) continue;
    const norm = normalizeToken(token.text);
    if (/^\d+(?:\.\d+)?$/.test(token.text) || FILLER_TOKEN_SET.has(norm)) continue;
    return fail("uncovered-words");
  }

  const items: VerifiedQuickLogItem[] = sorted.map((c, i) => {
    const entry: DiaryEntry = {
      id: entryIds[i] as string,
      date,
      foodId: c.food.id,
      grams: c.grams,
      amount: c.logged.amount,
      unit: c.logged.unit,
      name: c.food.name,
      ...(typeof c.food.qualifier === "string" && c.food.qualifier.trim().length > 0
        ? { qualifier: c.food.qualifier }
        : {}),
      meal,
      addedAt,
    };
    return { foodId: c.food.id, entry, macros: c.macros, spanStart: c.spanStart, spanEnd: c.spanEnd };
  });

  return { ok: true, meal, items, entries: items.map((it) => it.entry) };
}
