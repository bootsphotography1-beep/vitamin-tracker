/** The food catalogue, as the app has it: the app's own records and the app's own search ranking. */
import { CATALOG_FOODS, CATALOG_MAP, filterFoods, parseQuery, scoreFood, type Food } from "./app";

let all: Food[] | null = null;
/** Materialised once per isolate (the app's catalogue is lazy: the 1.5 MB SR Legacy blob is parsed on first use). */
export function catalogueFoods(): Food[] {
  return (all ??= [...CATALOG_FOODS]);
}

export function getFoodById(id: string): Food | undefined {
  return Object.hasOwn(CATALOG_MAP, id) ? CATALOG_MAP[id] : undefined;
}

export function searchFoods(query: string, limit: number): Food[] {
  return filterFoods(catalogueFoods(), query, "all").slice(0, limit);
}

export type MatchConfidence = "high" | "medium" | "low";

/** Calibrated against the app's scoreFood: 100 base + 220 exact name / 140 phrase / 70 scattered + 65 direct hit … */
export const CONFIDENT_SCORE = 400;
export const MEDIUM_SCORE = 300;

export interface NameMatch {
  food: Food;
  score: number;
  confidence: MatchConfidence;
}

/** Best catalogue match for a free-text name, with the confidence of that match. */
export function matchByName(name: string): NameMatch | null {
  const parsed = parseQuery(name.trim());
  const [top] = filterFoods(catalogueFoods(), name, "all");
  if (!top) return null;
  const score = scoreFood(top, parsed) ?? 0;
  const confidence: MatchConfidence = score >= CONFIDENT_SCORE ? "high" : score >= MEDIUM_SCORE ? "medium" : "low";
  return { food: top, score, confidence };
}

/** Per-100 g snapshot of a catalogue food, finite numbers only (unknown stays absent), exactly like the app's per100gOf. */
export function per100gOf(food: Food): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(food.per100g)) if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  return out;
}
