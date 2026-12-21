import { formatDate, t } from "../i18n";
import { MEAL_RECIPES } from "../data/mealRecipes";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { isValidKey } from "./dates";
import { evaluateMealRecipe, matchesRecipePreferences } from "./mealRecipes";
import {
  onlineRecipeMatchesPreferences,
  type MikeRecipeSuggestion,
} from "./mikeRecipeAssistant";
import type { NutritionProfile } from "./nutrientReference";
import type { MealSlot } from "./nutrition";
import { isMealId, type MealId } from "./diaryMeals";

export const MIKE_CHAT_HISTORY_KEY = "mike:chat-history:v1";
export const MIKE_CHAT_ACTIVE_KEY = "mike:chat-active:v1";

/** Hard caps so a long-running diary can never grow without bound. */
export const MAX_CHAT_SESSIONS = 25;
export const MAX_CHAT_MESSAGES = 60;

export type ChatMessageRole = "user" | "mike";

export interface PersistedCuratedSuggestion {
  kind: "curated";
  recipeId: string;
}

export interface PersistedOnlineMicro {
  id: NutrientId;
  label: string;
  amount: number;
  unit: string;
  pctOfReference?: number;
}

export interface PersistedOnlineSuggestion {
  kind: "online";
  id: string;
  title: string;
  ingredients: string[];
  steps: string[];
  category?: string;
  area?: string;
  mealSlots?: MealSlot[];
  prepMinutes?: number;
  estimatedCalories?: number;
  proteinGrams?: number;
  carbGrams?: number;
  fatGrams?: number;
  fiberGrams?: number;
  micronutrients?: PersistedOnlineMicro[];
  estimatedMicronutrients?: boolean;
  /** Older saves may hold "usda-myplate" or "source-estimate"; they load as
   *  "published" and as no basis respectively. */
  nutritionBasis?: "published" | "calculated" | "source-estimate" | "usda-myplate";
  rating?: number;
  ratingCount?: number;
  servings?: number;
  image?: string;
  sourceUrl?: string;
  sourceName?: string;
}

export interface PersistedAiSuggestion {
  kind: "ai";
  id: string;
  title: string;
  ingredients: string[];
  steps: string[];
  prepMinutes?: number;
  mealSlot?: MealSlot;
}

export type PersistedSuggestion =
  | PersistedCuratedSuggestion
  | PersistedOnlineSuggestion
  | PersistedAiSuggestion;

export interface PersistedVoiceLogItem {
  id: string;
  spoken: string;
  query: string;
  quantity: number;
  unit: string;
  unitGrams: number;
  grams: number;
  checked: boolean;
  foodId?: string;
  foodName?: string;
  sourceLabel?: string;
}

export interface PersistedVoiceLog {
  /** A default meal id or one of the person's own meals (a lowercase uuid). */
  mealSlot: MealId;
  date?: string;
  time?: string;
  loggedMeal?: MealId;
  loggedEntryIds?: string[];
  items: PersistedVoiceLogItem[];
}

/** A message exactly as it is written to localStorage. */
export interface PersistedChatMessage {
  id: string;
  role: ChatMessageRole;
  text: string;
  lookingFor?: string;
  suggestions?: PersistedSuggestion[];
  voiceLog?: PersistedVoiceLog;
  thoughts?: string[];
  thinkingMs?: number;
}

/** A message with its recipe cards live again (re-evaluated, fail-closed). */
export interface MikeChatMessage {
  id: string;
  role: ChatMessageRole;
  text: string;
  lookingFor?: string;
  suggestions?: MikeRecipeSuggestion[];
  voiceLog?: PersistedVoiceLog;
  thoughts?: string[];
  thinkingMs?: number;
}

export interface MikeChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  lookingFor: string;
  messages: PersistedChatMessage[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isMealSlot(value: unknown): value is MealSlot {
  return value === "breakfast" || value === "lunch" || value === "dinner" || value === "snacks";
}

function isWebUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isOptionalAmount(value: unknown): boolean {
  return value === undefined || (typeof value === "number" && Number.isFinite(value) && value >= 0);
}

export function isPersistedSuggestion(value: unknown): value is PersistedSuggestion {
  if (!isRecord(value)) return false;
  if (value.kind === "curated") return typeof value.recipeId === "string";
  if (typeof value.id !== "string" || typeof value.title !== "string" ||
      !isTextList(value.ingredients) || !isTextList(value.steps) ||
      !isOptionalAmount(value.prepMinutes)) return false;
  if (value.kind === "ai") return value.mealSlot === undefined || isMealSlot(value.mealSlot);
  if (value.kind !== "online") return false;
  const macrosOk = [value.estimatedCalories, value.proteinGrams, value.carbGrams, value.fatGrams, value.fiberGrams]
    .every(isOptionalAmount);
  const microsOk =
    value.micronutrients === undefined ||
    (Array.isArray(value.micronutrients) &&
      value.micronutrients.every((m) => {
        if (!isRecord(m)) return false;
        if (typeof m.id !== "string" || !Object.hasOwn(NUTRIENT_MAP, m.id)) return false;
        if (typeof m.label !== "string") return false;
        if (typeof m.amount !== "number" || !isOptionalAmount(m.amount)) return false;
        if (typeof m.unit !== "string" || m.unit !== NUTRIENT_MAP[m.id as NutrientId].unit) return false;
        return isOptionalAmount(m.pctOfReference);
      }));
  const basisOk =
    value.nutritionBasis === undefined ||
    value.nutritionBasis === "published" ||
    value.nutritionBasis === "calculated" ||
    value.nutritionBasis === "source-estimate" ||
    value.nutritionBasis === "usda-myplate";
  return (value.image === undefined || value.image === "" || isWebUrl(value.image)) &&
    (value.sourceUrl === undefined || isWebUrl(value.sourceUrl)) &&
    (value.category === undefined || typeof value.category === "string") &&
    (value.area === undefined || typeof value.area === "string") &&
    (value.sourceName === undefined || typeof value.sourceName === "string") &&
    (value.mealSlots === undefined || (Array.isArray(value.mealSlots) && value.mealSlots.every(isMealSlot))) &&
    (value.estimatedMicronutrients === undefined || typeof value.estimatedMicronutrients === "boolean") &&
    macrosOk && microsOk && basisOk;
}

function sanitizeVoiceLog(value: unknown): PersistedVoiceLog | undefined {
  if (!isRecord(value) || !isMealId(value.mealSlot) || !Array.isArray(value.items)) return undefined;
  const items: PersistedVoiceLogItem[] = [];
  for (const raw of value.items) {
    if (!isRecord(raw)) continue;
    if (
      typeof raw.id !== "string" ||
      typeof raw.spoken !== "string" ||
      typeof raw.query !== "string" ||
      typeof raw.unit !== "string" ||
      typeof raw.quantity !== "number" ||
      !Number.isFinite(raw.quantity) ||
      raw.quantity <= 0 ||
      typeof raw.unitGrams !== "number" ||
      !Number.isFinite(raw.unitGrams) ||
      raw.unitGrams <= 0 ||
      typeof raw.grams !== "number" ||
      !Number.isFinite(raw.grams) ||
      raw.grams <= 0 ||
      typeof raw.checked !== "boolean"
    ) {
      continue;
    }
    items.push({
      id: raw.id,
      spoken: raw.spoken,
      query: raw.query,
      quantity: raw.quantity,
      unit: raw.unit,
      unitGrams: raw.unitGrams,
      grams: raw.grams,
      checked: raw.checked,
      ...(typeof raw.foodId === "string" && raw.foodId ? { foodId: raw.foodId } : {}),
      ...(typeof raw.foodName === "string" && raw.foodName ? { foodName: raw.foodName } : {}),
      ...(typeof raw.sourceLabel === "string" && raw.sourceLabel ? { sourceLabel: raw.sourceLabel } : {}),
    });
  }
  if (items.length === 0) return undefined;
  return {
    mealSlot: value.mealSlot,
    ...(typeof value.date === "string" && isValidKey(value.date) ? { date: value.date } : {}),
    ...(typeof value.time === "string" && /^(?:|(?:[01]\d|2[0-3]):[0-5]\d)$/.test(value.time) ? { time: value.time } : {}),
    ...(isMealId(value.loggedMeal) ? { loggedMeal: value.loggedMeal } : {}),
    ...(isTextList(value.loggedEntryIds) && value.loggedEntryIds.length > 0
      ? { loggedEntryIds: value.loggedEntryIds }
      : {}),
    items,
  };
}

function readMessage(value: unknown): PersistedChatMessage | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.text !== "string" ||
      (value.role !== "user" && value.role !== "mike")) return null;
  const voiceLog = sanitizeVoiceLog(value.voiceLog);
  return {
    id: value.id,
    text: value.text,
    role: value.role,
    ...(typeof value.lookingFor === "string" && value.lookingFor.trim()
      ? { lookingFor: value.lookingFor.trim() }
      : {}),
    suggestions: Array.isArray(value.suggestions) ? value.suggestions.filter(isPersistedSuggestion) : undefined,
    ...(voiceLog ? { voiceLog } : {}),
    thoughts: isTextList(value.thoughts) ? value.thoughts : undefined,
    thinkingMs: typeof value.thinkingMs === "number" && Number.isFinite(value.thinkingMs) ? value.thinkingMs : undefined,
  };
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Every saved chat, newest-updated first. Corrupt storage never throws. */
export function loadSessions(): MikeChatSession[] {
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(MIKE_CHAT_HISTORY_KEY) ?? "null");
    if (!Array.isArray(parsed)) return [];
    const sessions: MikeChatSession[] = [];
    for (const value of parsed as unknown[]) {
      if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.messages)) continue;
      const messages = value.messages.slice(-MAX_CHAT_MESSAGES).flatMap((entry: unknown) => {
        const message = readMessage(entry);
        return message ? [message] : [];
      });
      if (!messages.length) continue;
      sessions.push({
        id: value.id,
        title: typeof value.title === "string" && value.title ? value.title : "New chat",
        lookingFor: typeof value.lookingFor === "string" ? value.lookingFor : "anything",
        createdAt: typeof value.createdAt === "number" ? value.createdAt : 0,
        updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : 0,
        messages,
      });
    }
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_CHAT_SESSIONS);
  } catch {
    return [];
  }
}

/** Newest `updatedAt` across saved sessions, or null when none are saved.
 *  Read-only: the idle reset uses it to decide when a thread ended without
 *  removing any saved conversation. */
export function latestSessionUpdatedAt(sessions: readonly MikeChatSession[] = loadSessions()): number | null {
  let latest: number | null = null;
  for (const session of sessions) {
    if (
      session && typeof session.updatedAt === "number" && Number.isFinite(session.updatedAt) &&
      (latest === null || session.updatedAt > latest)
    ) {
      latest = session.updatedAt;
    }
  }
  return latest;
}

export function saveSessions(sessions: MikeChatSession[]): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(MIKE_CHAT_HISTORY_KEY, JSON.stringify(sessions.slice(0, MAX_CHAT_SESSIONS)));
  } catch {
    // quota/private mode: ignore
  }
}

export function loadActiveSessionId(): string | null {
  const s = storage();
  if (!s) return null;
  try {
    return s.getItem(MIKE_CHAT_ACTIVE_KEY);
  } catch {
    return null;
  }
}

export function saveActiveSessionId(id: string | null): void {
  const s = storage();
  if (!s) return;
  try {
    if (id == null) s.removeItem(MIKE_CHAT_ACTIVE_KEY);
    else s.setItem(MIKE_CHAT_ACTIVE_KEY, id);
  } catch {
    // ignore
  }
}

/** Fired on window after the saved chat is wiped, so a mounted chat drops its copy too. */
export const MIKE_CHAT_CLEARED_EVENT = "mike:chat-cleared";

let chatGeneration = 0;

/** Counts every wipe. A reply started before a wipe compares its number and stays out. */
export function mikeChatGeneration(): number {
  return chatGeneration;
}

/** Leaving the Mike tab wipes the whole saved conversation and its active pointer.
 *  Notes (`mike:notes:v1`) are a separate store and are never touched here. */
export function clearMikeChatHistory(): void {
  chatGeneration += 1;
  const s = storage();
  if (s) {
    try {
      s.removeItem(MIKE_CHAT_HISTORY_KEY);
      s.removeItem(MIKE_CHAT_ACTIVE_KEY);
    } catch {
      // storage blocked: nothing persisted to remove
    }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(MIKE_CHAT_CLEARED_EVENT));
}

export function createSession(lookingFor = "anything"): MikeChatSession {
  const now = Date.now();
  return {
    id: `chat-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    title: "New chat",
    createdAt: now,
    updatedAt: now,
    lookingFor,
    messages: [],
  };
}

export function autoTitleFromPrompt(prompt: string): string {
  const trimmed = prompt.trim().replace(/\s+/g, " ");
  return trimmed.length > 48 ? `${trimmed.slice(0, 48).trim()}…` : trimmed;
}

/** The category a live suggestion is filtered against — one rule for every
 *  source, so a rehydrated card is judged exactly like the original one. */
function categoryForSuggestion(suggestion: MikeRecipeSuggestion): string {
  if (suggestion.kind === "online") return suggestion.category || "Recipe";
  if (suggestion.kind === "ai") return suggestion.mealSlot ?? "Recipe";
  return "Recipe";
}

/**
 * Fail-closed preference check for a live suggestion. Curated recipes are
 * checked against their USDA ingredient tags; web and on-device drafts are
 * checked with the same shared detector used everywhere else.
 */
export function suggestionPassesPreferences(
  suggestion: MikeRecipeSuggestion,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
): boolean {
  if (suggestion.kind === "curated") {
    return matchesRecipePreferences(suggestion.evaluated.recipe, diet, exclusions);
  }
  return onlineRecipeMatchesPreferences(
    suggestion.title,
    categoryForSuggestion(suggestion),
    suggestion.ingredients,
    diet,
    exclusions,
    suggestion.steps,
  );
}

/**
 * Rebuild live recipe cards from their stored form.
 *
 * Curated meals are re-evaluated against the user's own profile so the
 * macros and micronutrient highlights always match the active reference
 * table. EVERY suggestion is re-checked fail-closed, so a chat saved before
 * an allergy was added can never replay an unsafe recipe.
 */
export function rehydrateSuggestions(
  suggestions: readonly PersistedSuggestion[] | undefined,
  profile: NutritionProfile,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  focusNutrients: readonly NutrientId[] = [],
): MikeRecipeSuggestion[] {
  if (!suggestions || suggestions.length === 0) return [];
  const out: MikeRecipeSuggestion[] = [];
  for (const s of suggestions) {
    if (!s) continue;
    if (s.kind === "curated") {
      const recipe = MEAL_RECIPES.find((r) => r.id === s.recipeId);
      if (!recipe) continue;
      if (!matchesRecipePreferences(recipe, diet, exclusions)) continue;
      out.push({ kind: "curated", evaluated: evaluateMealRecipe(recipe, profile, focusNutrients) });
      continue;
    }
    if (s.kind === "online") {
      const category = s.category || "Recipe";
      if (!onlineRecipeMatchesPreferences(s.title, category, s.ingredients, diet, exclusions, s.steps)) {
        continue;
      }
      out.push({
        kind: "online",
        id: s.id,
        title: s.title,
        image: s.image ?? "",
        category,
        area: s.area,
        mealSlots: s.mealSlots ? [...s.mealSlots] : undefined,
        ingredients: [...s.ingredients],
        steps: [...s.steps],
        sourceUrl: s.sourceUrl ?? fallbackSavedMealDbUrl(s.id),
        sourceName: s.sourceName ?? t("Web recipe"),
        prepMinutes: s.prepMinutes,
        estimatedCalories: s.estimatedCalories,
        proteinGrams: s.proteinGrams,
        carbGrams: s.carbGrams,
        fatGrams: s.fatGrams,
        fiberGrams: s.fiberGrams,
        micronutrients: s.micronutrients ? s.micronutrients.map((m) => ({ ...m })) : undefined,
        ...(s.estimatedMicronutrients ? { estimatedMicronutrients: true } : {}),
        ...(s.nutritionBasis === "published" || s.nutritionBasis === "usda-myplate"
          ? { nutritionBasis: "published" as const }
          : s.nutritionBasis === "calculated" ? { nutritionBasis: "calculated" as const } : {}),
        ...(typeof s.rating === "number" ? { rating: s.rating } : {}),
        ...(typeof s.ratingCount === "number" ? { ratingCount: s.ratingCount } : {}),
        ...(typeof s.servings === "number" ? { servings: s.servings } : {}),
      });
      continue;
    }
    if (!onlineRecipeMatchesPreferences(s.title, s.mealSlot ?? "Recipe", s.ingredients, diet, exclusions, s.steps)) {
      continue;
    }
    out.push({
      kind: "ai",
      id: s.id,
      title: s.title,
      prepMinutes: s.prepMinutes ?? 15,
      mealSlot: s.mealSlot,
      ingredients: [...s.ingredients],
      steps: [...s.steps],
      sourceName: "Apple Intelligence",
    });
  }
  return out;
}

function fallbackSavedMealDbUrl(id: string): string | undefined {
  const mealId = /^themealdb-(\d+)$/.exec(id)?.[1];
  return mealId ? `https://www.themealdb.com/meal/${mealId}` : undefined;
}

/** Reduce a live suggestion to the compact form that is safe to store. */
export function serializeSuggestion(suggestion: MikeRecipeSuggestion): PersistedSuggestion | null {
  if (!suggestion) return null;
  if (suggestion.kind === "curated") {
    return { kind: "curated", recipeId: suggestion.evaluated.recipe.id };
  }
  if (suggestion.kind === "online") {
    return {
      kind: "online",
      id: suggestion.id,
      title: suggestion.title,
      ingredients: [...suggestion.ingredients],
      steps: [...suggestion.steps],
      category: suggestion.category,
      area: suggestion.area,
      mealSlots: suggestion.mealSlots ? [...suggestion.mealSlots] : undefined,
      prepMinutes: suggestion.prepMinutes,
      estimatedCalories: suggestion.estimatedCalories,
      proteinGrams: suggestion.proteinGrams,
      carbGrams: suggestion.carbGrams,
      fatGrams: suggestion.fatGrams,
      fiberGrams: suggestion.fiberGrams,
      micronutrients: suggestion.micronutrients?.map((micro) => ({ ...micro })),
      ...(suggestion.estimatedMicronutrients ? { estimatedMicronutrients: true } : {}),
      nutritionBasis: suggestion.nutritionBasis,
      rating: suggestion.rating,
      ratingCount: suggestion.ratingCount,
      servings: suggestion.servings,
      image: suggestion.image,
      sourceUrl: suggestion.sourceUrl,
      sourceName: suggestion.sourceName,
    };
  }
  return {
    kind: "ai",
    id: suggestion.id,
    title: suggestion.title,
    ingredients: [...suggestion.ingredients],
    steps: [...suggestion.steps],
    prepMinutes: suggestion.prepMinutes,
    mealSlot: suggestion.mealSlot,
  };
}

/** Every live suggestion of one message, in its storable form. */
export function serializeSuggestions(
  suggestions: readonly MikeRecipeSuggestion[] | undefined,
): PersistedSuggestion[] | undefined {
  if (!suggestions || suggestions.length === 0) return undefined;
  const out: PersistedSuggestion[] = [];
  for (const suggestion of suggestions) {
    const stored = serializeSuggestion(suggestion);
    if (stored) out.push(stored);
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Rehydrate a whole conversation. The stored copy keeps every suggestion, so
 * removing an allergy again brings the recipe back; the returned view is
 * filtered fail-closed against the CURRENT diet and exclusions.
 */
export function rehydrateSessionMessages(
  session: MikeChatSession | null | undefined,
  profile: NutritionProfile,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  focusNutrients: readonly NutrientId[] = [],
): MikeChatMessage[] {
  if (!session || !Array.isArray(session.messages)) return [];
  return session.messages.slice(-MAX_CHAT_MESSAGES).map((message) => {
    const suggestions = rehydrateSuggestions(message.suggestions, profile, diet, exclusions, focusNutrients);
    const recipesRemoved = (message.suggestions?.length ?? 0) > suggestions.length;
    // The original reply can recommend a dish that the current filters hide.
    const text = message.role === "mike" && recipesRemoved
      ? suggestions.length
        ? t("The meals below still fit your current food preferences.")
        : t("The meal ideas from this reply are hidden because they no longer fit your current food preferences.")
      : message.text;
    return { ...message, text, suggestions };
  });
}

/** A short, calm stamp for the saved-chat list. */
export function formatChatTimestamp(updatedAt: number, now: number = Date.now()): string {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return "—";
  const delta = Math.max(0, now - updatedAt);
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return t("{count}m ago", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("{count}h ago", { count: hours });
  return formatDate(new Date(updatedAt), { month: "short", day: "numeric" });
}
