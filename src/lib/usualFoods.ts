import type { Food } from "../data/foodTypes";
import type { MealId as MealSlot } from "./diaryMeals";

/**
 * "Your usual": the query -> pick memory behind the food search ranking.
 *
 * Every time the user chooses a search result, the normalized query and the
 * chosen food id are remembered on this device. A pick counts for less as it
 * ages (it halves every USUAL_HALF_LIFE_DAYS), so a newer habit can overtake
 * an older one, and a query nobody picked from is never affected.
 */

export const USUAL_PICKS_STORAGE_KEY = "mike:usual-picks:v1";
export const USUAL_BADGE_LABEL = "Your usual";
export const USUAL_HALF_LIFE_DAYS = 14;
/** A food becomes "your usual" for a query after this many picks ... */
export const USUAL_MIN_PICKS = 2;
/** ... and only while its recency-weighted score is still at least this much. */
export const USUAL_MIN_WEIGHT = 1;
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
  /** How many remembered picks chose this food for the query. */
  count: number;
  /** Recency-weighted picks: each pick counts 1 and halves every half-life. */
  weight: number;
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

/** Storage is per-viewer and may be blocked or full: every access is guarded. */
function readPicks(): UsualPick[] {
  try {
    if (typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(USUAL_PICKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isPick) : [];
  } catch {
    return [];
  }
}

function writePicks(picks: UsualPick[]): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      USUAL_PICKS_STORAGE_KEY,
      JSON.stringify(picks.slice(-MAX_STORED_PICKS)),
    );
  } catch {
    // Storage is full or blocked: the ranking simply learns nothing new.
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
  writePicks([...readPicks(), pick]);
  return true;
}

/**
 * The foods this query was resolved to before, strongest first. Only foods
 * that clear both the pick count and the recency weight are "usual".
 */
export function usualStandingsForQuery(query: string, now: number = Date.now()): UsualStanding[] {
  const normalized = normalizeUsualQuery(query);
  if (!normalized) return [];
  const byFood = new Map<string, { count: number; weight: number }>();
  for (const pick of readPicks()) {
    if (pick.query !== normalized) continue;
    const entry = byFood.get(pick.foodId) ?? { count: 0, weight: 0 };
    entry.count += 1;
    entry.weight += decayWeight(now - pick.at);
    byFood.set(pick.foodId, entry);
  }
  return [...byFood.entries()]
    .filter(([, entry]) => entry.count >= USUAL_MIN_PICKS && entry.weight >= USUAL_MIN_WEIGHT)
    .map(([foodId, entry]) => ({ foodId, count: entry.count, weight: entry.weight }))
    .sort((a, b) => b.weight - a.weight);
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

/** The explanation line under the "Your usual" badge. */
export function usualExplanation(query: string, count: number): string {
  return `Picked ${count} times for "${normalizeUsualQuery(query)}"`;
}
