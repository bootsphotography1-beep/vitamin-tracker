import type { Food } from "../data/foodTypes";
import type { MealId as MealSlot } from "./diaryMeals";
import { msg, t } from "../i18n";

/**
 * "Your usual": the query -> pick memory behind the food search ranking.
 *
 * Every time the user chooses a search result, the normalized query and the
 * chosen food id are remembered on this device only (localStorage, beside the
 * favourites and the local diary). It is never synced, never sent to analytics
 * and is erased with "Erase this device's data". A pick counts for less as it
 * ages (it halves every USUAL_HALF_LIFE_DAYS), so a newer habit can overtake
 * an older one, a habit the user drops fades out on its own, and a query
 * nobody picked from is never affected.
 *
 * The food search also learns across the steps of typing one query: a pick
 * made after typing "93 lean" counts when "93", "93 le" or "93 lean beef" is
 * typed later, and a pick made after "93 le" counts for "93 lean". The search
 * only ever lifts a food the current query matches, so a pick never makes an
 * unrelated food appear.
 */

export const USUAL_PICKS_STORAGE_KEY = "mike:usual-picks:v1";
export const USUAL_BADGE_LABEL = msg("Your usual");
export const USUAL_HALF_LIFE_DAYS = 14;
/** A food becomes "your usual" for a query after this many picks ... */
export const USUAL_MIN_PICKS = 2;
/** ... and only while its recency-weighted score is still at least this much. */
export const USUAL_MIN_WEIGHT = 1;
/** A learned pick is forgotten once it is worth less than this (about 9 half-lives, ~4 months). */
const LEARNED_MIN_WEIGHT = 0.002;
/** Typed queries shorter than this learn nothing from longer ones: one letter says too little. */
const MIN_RELATED_QUERY_LENGTH = 2;
const MAX_STORED_PICKS = 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface UsualPick {
  /** The normalized query the user typed. */
  query: string;
  foodId: string;
  /** The meal the food was logged to, when known. */
  meal?: MealSlot;
  /** Epoch milliseconds of the pick. */
  at: number;
}

export interface UsualStanding {
  foodId: string;
  /** How many remembered picks chose this food for the query (and, for the search, the queries related to it). */
  count: number;
  /** Recency-weighted picks: each pick counts 1 and halves every half-life. */
  weight: number;
  /** The query this food was picked for most often, for the explanation line. */
  query: string;
  /** The picks came from more than one query ("93 le" and "93 lean"). */
  fromSeveralQueries: boolean;
}

/** Every food the user picked for related queries, with whether it is "usual" yet. */
export interface LearnedStanding extends UsualStanding {
  /** Clears both the pick count and the recency weight: ranks first and carries the badge. */
  usual: boolean;
}

export interface StandingOptions {
  /** Count picks made for queries this one extends or completes, as the search does. Default: only the same query. */
  includeRelated?: boolean;
}

/** Lower case, punctuation and spacing flattened: "  Guac! " -> "guac". */
export function normalizeUsualQuery(query: string): string {
  return query.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The weight a pick of this age still carries (1 when brand new). */
export function decayWeight(ageMs: number): number {
  if (!Number.isFinite(ageMs) || ageMs <= 0) return 1;
  return Math.pow(0.5, ageMs / (USUAL_HALF_LIFE_DAYS * DAY_MS));
}

function isPick(value: unknown): value is UsualPick {
  if (!value || typeof value !== "object") return false;
  const pick = value as Record<string, unknown>;
  return typeof pick.query === "string"
    && typeof pick.foodId === "string"
    && typeof pick.at === "number"
    && Number.isFinite(pick.at);
}

/** The last parse, kept while the stored text is unchanged: the search reads the picks on every keystroke. */
let cachedPicks: { raw: string; picks: UsualPick[] } | undefined;

/** Storage may be blocked or full: every access is guarded. The stored text is
 *  read every time, so a write from another tab or an erased device is seen. */
function readPicks(): UsualPick[] {
  try {
    if (typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(USUAL_PICKS_STORAGE_KEY);
    if (!raw) return [];
    if (cachedPicks?.raw === raw) return cachedPicks.picks;
    const parsed: unknown = JSON.parse(raw);
    const picks = Array.isArray(parsed) ? parsed.slice(-MAX_STORED_PICKS).filter(isPick) : [];
    cachedPicks = { raw, picks };
    return picks;
  } catch {
    return [];
  }
}

function writePicks(picks: UsualPick[]): boolean {
  try {
    if (typeof window === "undefined") return false;
    const recent = picks.slice(-MAX_STORED_PICKS);
    const raw = JSON.stringify(recent);
    window.localStorage.setItem(USUAL_PICKS_STORAGE_KEY, raw);
    cachedPicks = { raw, picks: recent };
    return true;
  } catch {
    // Storage is full or blocked: the ranking simply learns nothing new.
    return false;
  }
}

/** Remember that `query` was resolved to `foodId`. Blank queries are not remembered. */
export function recordUsualPick(
  query: string,
  foodId: string,
  options: { meal?: MealSlot; now?: number } = {},
): boolean {
  const normalized = normalizeUsualQuery(query);
  if (!normalized || !foodId) return false;
  const pick: UsualPick = { query: normalized, foodId, at: options.now ?? Date.now() };
  if (options.meal) pick.meal = options.meal;
  return writePicks([...readPicks(), pick]);
}

/**
 * Is `shorter` the start of `longer`, on the way to the same words? A whole
 * word may be followed by more words ("93 lean" -> "93 lean beef"), and an
 * unfinished word may be completed by more letters ("93 le" -> "93 lean").
 * Digits never continue: "93" is not on the way to "930".
 */
export function isQueryPrefix(shorter: string, longer: string): boolean {
  if (shorter.length < MIN_RELATED_QUERY_LENGTH || shorter.length >= longer.length) return false;
  if (!longer.startsWith(shorter)) return false;
  const next = longer.slice(shorter.length);
  return next.startsWith(" ") || (/\p{L}$/u.test(shorter) && /^\p{L}/u.test(next));
}

/** Two normalized queries are on the way to the same thing: the same, or one the start of the other. */
export function queriesRelated(a: string, b: string): boolean {
  return a === b || isQueryPrefix(a, b) || isQueryPrefix(b, a);
}

/**
 * Every food picked for this query, strongest first, with whether it is
 * "usual" yet. With `includeRelated`, picks for queries this one extends or
 * completes count too. Foods whose picks have all but faded are left out.
 */
export function learnedStandingsForQuery(
  query: string,
  now: number = Date.now(),
  options: StandingOptions = {},
): LearnedStanding[] {
  const normalized = normalizeUsualQuery(query);
  if (!normalized) return [];
  const byFood = new Map<string, { count: number; weight: number; queries: Map<string, number> }>();
  for (const pick of readPicks()) {
    if (pick.query !== normalized && !(options.includeRelated && queriesRelated(normalized, pick.query))) continue;
    const entry = byFood.get(pick.foodId) ?? { count: 0, weight: 0, queries: new Map<string, number>() };
    entry.count += 1;
    entry.weight += decayWeight(now - pick.at);
    entry.queries.set(pick.query, (entry.queries.get(pick.query) ?? 0) + 1);
    byFood.set(pick.foodId, entry);
  }
  const standings: LearnedStanding[] = [];
  for (const [foodId, entry] of byFood) {
    if (entry.weight < LEARNED_MIN_WEIGHT) continue;
    let topQuery = normalized;
    let topCount = 0;
    for (const [pickedFor, times] of entry.queries) {
      // The most-used query wins; on a tie, the one the user is typing now.
      if (times > topCount || (times === topCount && pickedFor === normalized)) {
        topQuery = pickedFor;
        topCount = times;
      }
    }
    standings.push({
      foodId,
      count: entry.count,
      weight: entry.weight,
      query: topQuery,
      fromSeveralQueries: entry.queries.size > 1,
      usual: entry.count >= USUAL_MIN_PICKS && entry.weight >= USUAL_MIN_WEIGHT,
    });
  }
  return standings.sort((a, b) => b.weight - a.weight);
}

/**
 * The foods this query was resolved to before, strongest first. Only foods
 * that clear both the pick count and the recency weight are "usual".
 */
export function usualStandingsForQuery(
  query: string,
  now: number = Date.now(),
  options: StandingOptions = {},
): UsualStanding[] {
  return learnedStandingsForQuery(query, now, options).filter((standing) => standing.usual);
}

/** foodId -> recency weight, for the ranking in search.ts. */
export function usualWeightsForQuery(query: string, now?: number): Map<string, number> {
  return new Map(usualStandingsForQuery(query, now).map((s) => [s.foodId, s.weight]));
}

/**
 * The strongest usual food for this query that is in `foods`. Works the same
 * for catalogue, custom and online-sourced foods, because the memory stores
 * only the food id.
 */
export function resolveUsualForQuery(
  query: string,
  foods: Food[],
  now?: number,
): { food: Food; count: number; weight: number } | null {
  const byId = new Map(foods.map((food) => [food.id, food]));
  for (const standing of usualStandingsForQuery(query, now)) {
    const food = byId.get(standing.foodId);
    if (food) return { food, count: standing.count, weight: standing.weight };
  }
  return null;
}

/**
 * The foods the user most often logs to this meal, across every query, for
 * the Log sheet's "Your usuals for <meal>" list.
 */
export function getUsualFoodsForMeal(
  foods: Food[],
  meal: MealSlot,
  limit = 5,
  now: number = Date.now(),
): Food[] {
  const byId = new Map(foods.map((food) => [food.id, food]));
  const byFood = new Map<string, { count: number; weight: number }>();
  for (const pick of readPicks()) {
    if (pick.meal !== meal || !byId.has(pick.foodId)) continue;
    const entry = byFood.get(pick.foodId) ?? { count: 0, weight: 0 };
    entry.count += 1;
    entry.weight += decayWeight(now - pick.at);
    byFood.set(pick.foodId, entry);
  }
  return [...byFood.entries()]
    .filter(([, entry]) => entry.count >= USUAL_MIN_PICKS && entry.weight >= USUAL_MIN_WEIGHT)
    .sort((a, b) => b[1].weight - a[1].weight)
    .slice(0, Math.max(0, limit))
    .flatMap(([foodId]) => {
      const food = byId.get(foodId);
      return food ? [food] : [];
    });
}

/**
 * The explanation line under the "Your usual" badge. Names the query the food
 * was picked for; "searches like" when the picks came from several queries.
 */
export function usualExplanation(query: string, count: number, options: { fromSeveralQueries?: boolean } = {}): string {
  const term = normalizeUsualQuery(query);
  return options.fromSeveralQueries
    ? t("Picked {count} times for searches like \"{term}\"", { count, term })
    : t("Picked {count} times for \"{term}\"", { count, term });
}
