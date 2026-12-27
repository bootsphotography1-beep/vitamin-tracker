/**
 * The food catalogue, as the app has it: the app's own records and the app's own search ranking, read through a compact
 * generated index so a cold isolate does not pay for the whole catalogue.
 *
 * Ranking is never re-implemented. `scoreFood` (the app's) decides every score, and the app's own `filterFoods` order is
 * kept (stable sort, catalogue order for ties). The index only skips records that CANNOT match: scoreFood rejects a record
 * unless it contains every query token, so a record whose token text lacks a query token is never scored. Records that
 * pass are decoded and scored by the app's code. tests/catalog-index.test.ts compares the results with the app's
 * `filterFoods` for a set of queries, in full, and checks every decoded record against the app's own record.
 */
import { addToVocabulary, resolveQuery, reachesAny, BRANDED_FOODS, FOODS, FOUNDATION_BLOB, parseQuery, scoreFood, SR_LEGACY_BLOB, type Food, type ParsedQuery } from "./app";
import { decodeUsdaRecord } from "./catalog/decode";
import { CATALOG_IDS, CATALOG_LOCS, CATALOG_NAMES, CATALOG_RATIOS, CATALOG_SIZE, CATALOG_TOKENS } from "./generated/catalog-index";

export type MatchConfidence = "high" | "medium" | "low";

/** Each column is split the first time a query needs it, once per isolate (a search needs only the tokens and locations). */
const split = (text: string): string[] => text.split("\n");
let ids: string[] | undefined;
let locs: string[] | undefined;
let tokens: string[][] | undefined;
let names: string[] | undefined;
let ratios: string[] | undefined;
const idsColumn = () => (ids ??= split(CATALOG_IDS));
const locsColumn = () => (locs ??= split(CATALOG_LOCS));
function tokensColumn() {
  if (!tokens) {
    tokens = split(CATALOG_TOKENS).map(line => line.trim().split(" "));
    for (const row of tokens) addToVocabulary(row);
  }
  return tokens;
}
const namesColumn = () => (names ??= split(CATALOG_NAMES));
const ratiosColumn = () => (ratios ??= split(CATALOG_RATIOS));

/** Each record, decoded the first time a query chooses it, then kept (the app's scoring caches per record object). */
const decoded: (Food | undefined)[] = [];

function foodAt(i: number): Food {
  const known = decoded[i];
  if (known) return known;
  const loc = locsColumn()[i];
  const n = Number(loc.slice(1));
  let food: Food;
  switch (loc[0]) {
    case "c":
      food = FOODS[n];
      break;
    case "b":
      food = BRANDED_FOODS[n];
      break;
    case "s":
      food = decodeUsdaRecord(SR_LEGACY_BLOB, n, "sr-legacy");
      break;
    case "f":
      food = decodeUsdaRecord(FOUNDATION_BLOB, n, "foundation");
      break;
    default:
      throw new Error(`catalogue index row ${i} has an unknown location`);
  }
  decoded[i] = food;
  return food;
}

/** Every record, in the app's order. Decodes them all: for tests and tooling only, never on a request path. */
export function catalogueFoods(): Food[] {
  const out: Food[] = [];
  for (let i = 0; i < CATALOG_SIZE; i++) out.push(foodAt(i));
  return out;
}

export function catalogueSize(): number {
  return CATALOG_SIZE;
}

let rowByOwnId: Map<string, number> | undefined;
export function getFoodById(id: string): Food | undefined {
  if (!rowByOwnId) {
    rowByOwnId = new Map();
    idsColumn().forEach((value, i) => rowByOwnId?.set(value, i));
  }
  const row = rowByOwnId.get(id);
  return row === undefined ? undefined : foodAt(row);
}

/** Resolve synonyms, prefixes and misspellings against the same vocabulary as the app. */
function rowsWithTokens(parsed: ParsedQuery): number[] {
  const column = tokensColumn();
  const words = resolveQuery(parsed);
  const rows: number[] = [];
  for (let i = 0; i < CATALOG_SIZE; i++) {
    if (words.every(word => reachesAny(column[i], word))) rows.push(i);
  }
  return rows;
}

/** Rows that carry the query's lean ratio, for a query that is nothing but a ratio (scoreFood's own rule). */
function rowsWithRatio(lean: number): number[] {
  const ratioText = ratiosColumn();
  const rows: number[] = [];
  for (let i = 0; i < CATALOG_SIZE; i++) if (ratioText[i] !== "" && Number(ratioText[i]) === lean) rows.push(i);
  return rows;
}

/**
 * The app's `filterFoods(catalogue, query, "all")`, first `limit` results. Same branches, same order, same scores.
 * Only the rows that could match are decoded and scored.
 */
function rankedFoods(query: string, limit: number): Food[] {
  const trimmed = query.trim();
  const firstRows = (predicate: (i: number) => boolean): Food[] => {
    const out: Food[] = [];
    for (let i = 0; i < CATALOG_SIZE && out.length < limit; i++) if (predicate(i)) out.push(foodAt(i));
    return out;
  };
  if (!trimmed) return firstRows(() => true);

  const parsed = parseQuery(trimmed);
  // A query too short to carry a word falls back to a plain reading of the name (the app's own branch).
  if (parsed.normalized.length < 2 || (parsed.tokens.length === 0 && parsed.ratio.lean === undefined)) {
    const needle = parsed.normalized;
    if (!needle) return firstRows(() => true);
    const nameText = namesColumn();
    // Match the app's short-query rule: a word prefix in the name or brand, not a substring anywhere.
    const prefix = (text: string) => text.startsWith(needle) || text.includes(' ' + needle);
    const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return firstRows((i) => prefix(nameText[i]) || prefix(fold(foodAt(i).brand ?? '')));
  }

  const candidates = parsed.tokens.length > 0 ? rowsWithTokens(parsed) : rowsWithRatio(parsed.ratio.lean as number);
  const scored: { food: Food; score: number }[] = [];
  for (const row of candidates) {
    const food = foodAt(row);
    const score = scoreFood(food, parsed);
    if (score !== null) scored.push({ food, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((entry) => entry.food);
}

export function searchFoods(query: string, limit: number): Food[] {
  return rankedFoods(query, limit);
}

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
  const [top] = rankedFoods(name, 1);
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
