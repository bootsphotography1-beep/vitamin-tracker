/**
 * Log Supplement search: instant, offline autocomplete over the built-in catalog plus the person's own logged
 * supplements, with their most-logged ones first.
 *
 * Ranking = how well the text matches + how often this person logs it. The history boost uses the same curve as
 * food search (src/lib/search.ts `historyScore`: min(70, round(log2(count + 1) × 24))), so a supplement logged
 * daily ("Vitamin D3 · 5,000 IU") rises to the top as soon as "vit" is typed, yet a better text match (an exact
 * name) for something never logged is never buried under a weak one.
 */

import type { DiaryEntry } from "../storage";
import { SUPPLEMENTS, type SupplementDef } from "./catalog";
import { isSupplementFoodId, supplementDefForFoodId } from "./foods";
import { COUNT_UNITS, isFreeform, isManualNutrientDef, ML_UNIT } from "./units";

/** Same curve as food search's history boost (src/lib/search.ts). */
const HISTORY_FREQUENCY_MAX = 70;
const HISTORY_LOG_SCALE = 24;
/** A match below this is noise ("a" matching "vitamin a" by substring). */
const MIN_TEXT_SCORE = 30;

export interface SupplementUsual {
  amount: number;
  unit: string;
  /** Basis per unit of that dose, so a counted dose (2 softgels of 5,000 IU) reopens with its strength. */
  basisPerUnit: number;
}

export interface SupplementHistoryItem {
  /** `foodId` for a catalog supplement; `foodId|name` for a manual entry (several can share supp-other). */
  key: string;
  foodId: string;
  name: string;
  count: number;
  lastAt: number;
  /** The dose this person logs most often (ties: the latest). */
  usual: SupplementUsual;
}

/** Everything this person has logged as a supplement, most logged first. */
export function supplementHistory(diary: readonly DiaryEntry[]): SupplementHistoryItem[] {
  const byKey = new Map<string, { item: SupplementHistoryItem; doses: Map<string, { usual: SupplementUsual; count: number; lastAt: number }> }>();
  for (const entry of diary) {
    if (!isSupplementFoodId(entry.foodId)) continue;
    const def = supplementDefForFoodId(entry.foodId);
    if (!def) continue;
    const manual = isFreeform(def) || isManualNutrientDef(def);
    const key = manual ? `${entry.foodId}|${normalize(entry.name)}` : entry.foodId;
    const amount = typeof entry.amount === "number" && entry.amount > 0 ? entry.amount : entry.grams;
    const unit = typeof entry.unit === "string" && entry.unit ? entry.unit : "g";
    const doseKey = `${amount}|${unit}`;
    const addedAt = Number.isFinite(entry.addedAt) ? entry.addedAt : 0;
    let slot = byKey.get(key);
    if (!slot) {
      slot = {
        item: { key, foodId: entry.foodId, name: entry.name, count: 0, lastAt: 0, usual: { amount, unit, basisPerUnit: entry.grams / amount } },
        doses: new Map(),
      };
      byKey.set(key, slot);
    }
    slot.item.count += 1;
    if (addedAt >= slot.item.lastAt) {
      slot.item.lastAt = addedAt;
      slot.item.name = entry.name;
    }
    const dose = slot.doses.get(doseKey) ?? { usual: { amount, unit, basisPerUnit: entry.grams / amount }, count: 0, lastAt: 0 };
    dose.count += 1;
    if (addedAt >= dose.lastAt) {
      dose.lastAt = addedAt;
      dose.usual = { amount, unit, basisPerUnit: entry.grams / amount };
    }
    slot.doses.set(doseKey, dose);
  }
  const items: SupplementHistoryItem[] = [];
  for (const { item, doses } of byKey.values()) {
    const best = [...doses.values()].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt)[0];
    items.push({ ...item, usual: best.usual });
  }
  return items.sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
}

/** Food search's history curve: 1 log -> 24, 3 -> 48, 7+ -> 70 (the cap). */
export function historyBoost(count: number): number {
  if (!(count > 0)) return 0;
  return Math.min(HISTORY_FREQUENCY_MAX, Math.round(Math.log2(count + 1) * HISTORY_LOG_SCALE));
}

/* ------------------------------------------------------------------ query parsing */

export interface ParsedSupplementQuery {
  /** The name part ("vitamin d3"). */
  text: string;
  /** A trailing dose typed with the name ("5000 iu", "2 caps"), mapped to a unit id. */
  dose: { amount: number; unit: string | null } | null;
}

const UNIT_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:iu|i\.u\.|ius)$/i, "IU"],
  [/^(?:mcg|µg|μg|ug|micrograms?)$/i, "mcg"],
  [/^(?:mg|milligrams?)$/i, "mg"],
  [/^(?:g|grams?|gr)$/i, "g"],
  [/^(?:ml|mls|milliliters?|millilitres?)$/i, ML_UNIT],
  [/^(?:caps?|capsules?)$/i, "capsule"],
  [/^(?:softgels?|soft gels?|gels?)$/i, "softgel"],
  [/^(?:tabs?|tablets?|pills?|caplets?)$/i, "tablet"],
  [/^(?:gumm(?:y|ies))$/i, "gummy"],
  [/^(?:drops?)$/i, "drop"],
  [/^(?:scoops?)$/i, "scoop"],
  [/^(?:packets?|sticks?|sachets?)$/i, "packet"],
  [/^(?:servings?)$/i, "serving"],
];

function unitFromWord(word: string): string | null {
  for (const [pattern, unit] of UNIT_WORDS) if (pattern.test(word)) return unit;
  return null;
}

/** "Vitamin D3 5000 IU" -> { text: "vitamin d3", dose: 5000 IU }; "2 caps magnesium" -> 2 capsules. Numbers that
 *  are part of a name (D3, B12, CoQ10, B-50, omega 3) stay in the name. */
export function parseSupplementQuery(raw: string): ParsedSupplementQuery {
  const clean = raw.replace(/,/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return { text: "", dose: null };
  // Trailing "<number> [unit]" or "<number><unit>".
  const trailing = /^(.*?)(?:^|\s)(\d+(?:[.]\d+)?)\s*([a-zµμ.]+(?:\s?gels?)?)?$/i.exec(clean);
  if (trailing) {
    const [, name, number, word] = trailing;
    const unit = word ? unitFromWord(word.trim()) : null;
    // A bare number only counts as a dose after a name word it cannot belong to ("omega 3" keeps its 3).
    const bareOk = !word && name.trim().length > 0 && !/\b(?:omega|b|vitamin|coq|q|mk|b-?complex)$/i.test(name.trim());
    if ((word && unit) || bareOk) {
      return { text: normalize(name), dose: { amount: Number(number), unit } };
    }
  }
  // Leading "<number> <unit> <name>".
  const leading = /^(\d+(?:[.]\d+)?)\s*([a-zµμ]+)\s+(.+)$/i.exec(clean);
  if (leading) {
    const unit = unitFromWord(leading[2]);
    if (unit) return { text: normalize(leading[3]), dose: { amount: Number(leading[1]), unit } };
  }
  return { text: normalize(clean), dose: null };
}

/* ------------------------------------------------------------------ matching */

export function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(value: string): string[] {
  return value.split(" ").filter(Boolean);
}

/** One edit (insert, delete, substitute or swap two neighbours) apart. */
function withinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** How well a normalized query matches one normalized candidate string (a name or an alias), 0-100. */
export function textScore(query: string, candidate: string): number {
  if (!query || !candidate) return 0;
  if (candidate === query) return 100;
  if (candidate.startsWith(query)) return 88 - Math.min(8, Math.floor((candidate.length - query.length) / 4));
  const qTokens = tokens(query);
  const cTokens = tokens(candidate);
  // Every query word starts a word of the candidate ("mag gly" -> "magnesium glycinate").
  if (qTokens.every((q) => cTokens.some((c) => c.startsWith(q)))) return 72;
  const squashedQ = query.replace(/ /g, "");
  const squashedC = candidate.replace(/ /g, "");
  if (squashedQ.length >= 2 && squashedC.startsWith(squashedQ)) return 66; // "vitd3", "coq10"
  if (squashedQ.length >= 3 && squashedC.includes(squashedQ)) return 48;
  // One typo per word of 4+ letters ("magnesuim", "tumeric", "melatonine").
  const fuzzy = qTokens.every((q) => cTokens.some((c) => c.startsWith(q)
    || (q.length >= 4 && (withinOneEdit(q, c) || withinOneEdit(q, c.slice(0, q.length)) || withinOneEdit(q, c.slice(0, q.length + 1))))));
  if (fuzzy) return 40;
  return 0;
}

function defScore(query: string, def: SupplementDef, name = def.name): number {
  let best = textScore(query, normalize(name));
  for (const alias of def.aliases) {
    // An alias match ranks just under the same match on the name.
    best = Math.max(best, textScore(query, normalize(alias)) - 4);
  }
  if (def.detail) best = Math.max(best, textScore(query, normalize(def.detail)) - 12);
  return best;
}

export interface SupplementResult {
  /** Stable key for React. */
  key: string;
  def: SupplementDef;
  /** The name to log under (a manual entry keeps its own name). */
  name: string;
  /** Logged before: how often and the usual dose. */
  history?: SupplementHistoryItem;
  score: number;
}

export interface SearchOptions {
  history?: readonly SupplementHistoryItem[];
  limit?: number;
}

/**
 * Ranked supplements for a typed query. An empty query lists this person's supplements (most logged first),
 * then the popular catalog picks. A manual entry the person logged before shows up by its own name.
 */
export function searchSupplements(rawQuery: string, options: SearchOptions = {}): SupplementResult[] {
  const limit = options.limit ?? 8;
  const history = options.history ?? [];
  const query = parseSupplementQuery(rawQuery).text;
  const historyByFood = new Map<string, SupplementHistoryItem>();
  for (const item of history) if (!item.key.includes("|")) historyByFood.set(item.foodId, item);

  if (!query) {
    const mine: SupplementResult[] = history.slice(0, limit).flatMap((item) => {
      const def = supplementDefForFoodId(item.foodId);
      return def ? [{ key: item.key, def, name: item.name, history: item, score: historyBoost(item.count) }] : [];
    });
    const seen = new Set(mine.map((r) => r.def.id));
    const popular = SUPPLEMENTS
      .filter((def) => def.popular !== undefined && !seen.has(def.id))
      .sort((a, b) => (a.popular ?? 99) - (b.popular ?? 99))
      .map<SupplementResult>((def) => ({ key: def.id, def, name: def.name, score: 0 }));
    return [...mine, ...popular].slice(0, limit);
  }

  const results: SupplementResult[] = [];
  for (const def of SUPPLEMENTS) {
    const text = defScore(query, def);
    if (text < MIN_TEXT_SCORE) continue;
    const item = historyByFood.get(`supp-${def.id}`);
    results.push({ key: def.id, def, name: def.name, history: item, score: text + historyBoost(item?.count ?? 0) });
  }
  // Manual entries the person logged before, found by their own names.
  for (const item of history) {
    if (!item.key.includes("|")) continue;
    const def = supplementDefForFoodId(item.foodId);
    if (!def) continue;
    const text = textScore(query, normalize(item.name));
    if (text < MIN_TEXT_SCORE) continue;
    results.push({ key: item.key, def, name: item.name, history: item, score: text + historyBoost(item.count) });
  }
  return results
    .sort((a, b) => b.score - a.score || (b.history?.count ?? 0) - (a.history?.count ?? 0) || (a.def.popular ?? 99) - (b.def.popular ?? 99) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** Is there a result whose name is exactly the query (so "Add … as your own" is not needed)? */
export function hasExactMatch(rawQuery: string, results: readonly SupplementResult[]): boolean {
  const query = parseSupplementQuery(rawQuery).text;
  return !!query && results.some((r) => normalize(r.name) === query);
}

/** Count units a typed dose may name, for callers that map a parsed unit onto a supplement's own units. */
export const QUERY_COUNT_UNITS = COUNT_UNITS;
