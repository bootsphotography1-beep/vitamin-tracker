import type { Food } from "../data/foodTypes";

export type FoodSearchTab = "all" | "my";

/** The search screen never renders more rows than this. */
export const MAX_SEARCH_RESULTS = 50;

/**
 * Words that carry no food identity. Dropped from both sides of a match.
 */
const STOP_WORDS = new Set([
  "a", "an", "and", "the", "of", "with", "in", "for", "or", "to", "from", "on", "at",
]);

/**
 * Words that say how a food was made, or that it is plain, rather than which
 * food it is.
 *
 * They never make a record more specific, so a record whose name carries
 * nothing else is the plain answer to a plain query. That is what puts
 * "Yogurt, Greek, plain, nonfat" above "Yogurt, Greek, 2% fat, apricot,
 * CHOBANI" for the query "greek yogurt", without naming a single food.
 *
 * This is general vocabulary, not a list of food names.
 */
const GENERIC_WORDS = new Set([
  "baked", "boiled", "braised", "canned", "candied", "chilled", "chopped", "concentrate",
  "concentrated", "cooked", "crisp", "crunchy", "dehydrated", "diced", "diluted",
  "drained", "dried", "dry", "enriched", "fat", "fatfree", "fermented", "firm", "flaked",
  "fortified", "free", "fresh", "fried", "grilled", "hard", "heated", "hot", "instant",
  "lean", "low", "lowfat", "melted", "microwaved", "nonfat", "pasteurized", "peel",
  "pickled", "plain", "poached", "prepared", "quick", "raw", "ready", "reconstituted",
  "refrigerated", "roasted", "rolled", "salted", "sliced", "simmered", "skin", "smoked",
  "soft", "steamed", "sterilized", "strained", "sweetened", "syrup", "toasted", "unheated",
  "unprepared", "unsalted", "unsweetened", "whole",
]);

/**
 * A note in a USDA name, e.g. "(Alaska Native)" or "(Includes foods for
 * USDA's Food Distribution Program)". It is not part of the food, so it never
 * decides which word the food is, but it does say something the query did
 * not ask for.
 */
const NAME_NOTE = /\([^)]*\)/g;
const PREPARED_FORMS = new Set(["spread", "dip", "sauce", "bouillon", "seasoning"]);

/** What a match on the food's own name is worth. */
const SCORE_EXACT_NAME = 220;
const SCORE_PHRASE = 140;
const SCORE_SCATTERED = 70;
const SCORE_ELSEWHERE = 30;

/** What a word the query did not ask for costs. */
const COST_EXTRA_WORD = 25;
const COST_EXTRA_WORDS_MAX = 75;
/** A word that only matched the start of a longer one. */
const COST_LOOSE_WORD = 20;
/** A longer name is a less canonical answer than a short one. */
const COST_LONG_WORD = 3;
const COST_LONG_WORDS_MAX = 15;
/** The user's own food leads the catalogue records it matches. */
const SCORE_OWN_FOOD = 30;

/**
 * A query that lands on the food itself, and not only on the words that
 * describe it, is the answer the user meant.
 */
const SCORE_DIRECT_HIT = 60;

/**
 * A query that lands on the food's own name, but not on the word the food
 * is, is close, but not first.
 */
const SCORE_PARTIAL_HIT = 20;

/**
 * The head of a USDA name is the food, and what follows it describes it:
 * "Brown rice, cooked" is rice, "Rice crackers" are crackers, "Potato salad
 * with egg" is a salad. The head runs up to the first comma, dot or
 * "with", and the food is its last word. Everything after it narrows the
 * record down, notes included: a note such as "(Alaska Native)" says
 * something the query did not ask for.
 */
function nameSegments(name: string): { head: string[]; detail: Set<string> } {
  const segments = name.split(/\s*(?:,|·|\bwith\b|\bwithout\b)\s*/i);
  const head = tokenize(segments[0].replace(NAME_NOTE, " "));
  const detail = new Set(tokenize(segments.slice(1).join(" ")));
  const foodWord = head[head.length - 1];
  if (PREPARED_FORMS.has(foodWord)) detail.add(foodWord);
  for (const note of name.match(NAME_NOTE) ?? []) {
    for (const word of tokenize(note)) detail.add(word);
  }
  return { head, detail };
}

/**
 * A very small stemmer, applied to the query AND to the food, so "eggs"
 * finds "Egg, whole, raw" and "strawberries" finds "Strawberries, raw".
 * It only folds the endings English food names actually use.
 */
export function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith("ses")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** Lower case, split on punctuation, stop words removed, stemmed. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw) continue;
    const token = stem(raw);
    if (token.length < 2 || STOP_WORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

/** Lower case, punctuation flattened to single spaces. */
function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export interface RatioHint {
  /** Lean percentage the query asks for, e.g. 96 in "96 lean ground beef". */
  lean?: number;
  /** Fat percentage the query asks for, e.g. 4 in "96/4 ground beef". */
  fat?: number;
}

/**
 * Read a lean/fat ratio out of a query. "96 lean ground beef",
 * "ground beef 96% lean", "lean 96" and "96/4 ground beef" all describe the
 * same 96% lean beef.
 */
export function parseRatioHint(query: string): RatioHint {
  const q = query.toLowerCase();
  const hint: RatioHint = {};
  const pair = /(\d{1,3})\s*\/\s*(\d{1,3})/.exec(q);
  if (pair) {
    hint.lean = Number(pair[1]);
    hint.fat = Number(pair[2]);
  }
  const lean = /(\d{1,3})\s*%?\s*lean\b/.exec(q);
  if (lean) hint.lean = Number(lean[1]);
  const leanFirst = /lean\b[^0-9]{0,12}(\d{1,3})/.exec(q);
  if (leanFirst && hint.lean === undefined) hint.lean = Number(leanFirst[1]);
  return hint;
}

export interface ParsedQuery {
  /** The trimmed query, lower cased and punctuation flattened. */
  normalized: string;
  /** Tokens every matching food must carry. */
  tokens: string[];
  /** The lean/fat ratio the query asks for, if any. */
  ratio: RatioHint;
}

export function parseQuery(query: string): ParsedQuery {
  const trimmed = query.trim();
  const ratio = parseRatioHint(trimmed);
  const all = tokenize(trimmed);
  // A number that only states the ratio is a hint, not a word the food has
  // to repeat: "96 lean ground beef" must still find a 95% lean record.
  const tokens = ratio.lean === undefined ? all : all.filter((token) => !/^\d+$/.test(token));
  return { normalized: normalize(trimmed), tokens, ratio };
}

/**
 * The lean/fat ratio a food states, e.g. "96% lean / 4% fat" or
 * "90% lean meat / 10% fat". A food that states no ratio has none.
 */
export function foodRatio(text: string): RatioHint {
  const match =
    /(\d{1,3})\s*%?\s*lean(?:\s+meat)?(?:\s*\/\s*(\d{1,3})\s*%?\s*fat)?/i.exec(text);
  if (!match) return {};
  const lean = Number(match[1]);
  const fat = match[2] === undefined ? undefined : Number(match[2]);
  return { lean, fat };
}

/** The words a food can be found by: its name, its qualifier and its brand. */
function searchText(food: Food): string {
  return [food.name, food.qualifier, food.brand].filter(Boolean).join(" ");
}

interface FoodIndex {
  /** Every word the food can be found by: name, qualifier and brand. */
  tokens: Set<string>;
  /** The name's words in order, notes kept. */
  nameWords: string[];
  /** The name's words and the qualifier's, in the order they are shown. */
  labelWords: string[];
  /** The words that follow the name's head, and so narrow the record down. */
  detailWords: Set<string>;
  /** The brand's words. */
  brandWords: Set<string>;
  /** The words of the name's head, the food's own name. */
  headWords: Set<string>;
  /** The word that IS the food, e.g. "rice" in "Brown rice, cooked". */
  foodWord?: string;
  ratio: RatioHint;
  normalizedName: string;
}

/**
 * The words and the ratio of a food, worked out once and kept. The
 * catalogue is read on every keystroke, so the work is done per food and
 * then reused.
 */
const INDEX_CACHE = new WeakMap<Food, FoodIndex>();

function indexOf(food: Food): FoodIndex {
  const cached = INDEX_CACHE.get(food);
  if (cached) return cached;
  const text = searchText(food);
  const nameWords = tokenize(food.name);
  const qualifierWords = tokenize(food.qualifier ?? "");
  const brandWords = tokenize(food.brand ?? "");
  const { head, detail } = nameSegments(food.name);
  const index: FoodIndex = {
    tokens: new Set(tokenize(text)),
    nameWords,
    labelWords: [...nameWords, ...qualifierWords],
    detailWords: detail,
    brandWords: new Set(brandWords),
    headWords: new Set(head),
    foodWord: head[head.length - 1],
    ratio: foodRatio(text),
    normalizedName: normalize(food.name),
  };
  INDEX_CACHE.set(food, index);
  return index;
}

/**
 * Does a food carry this word? An exact match always counts. A longer word
 * that starts with the searched word also counts, so "oat" finds "oatmeal"
 * and "tomato" finds "tomatoes".
 */
function hasToken(tokens: Set<string>, token: string): boolean {
  if (tokens.has(token)) return true;
  if (token.length < 3) return false;
  for (const candidate of tokens) {
    if (candidate.length > token.length && candidate.startsWith(token)) return true;
  }
  return false;
}

/**
 * Where a word sits in a list of words. An exact word wins; a longer word
 * that starts with it counts as a looser match.
 */
function findWord(words: string[], token: string): { index: number; exact: boolean } | null {
  let loose = -1;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === token) return { index, exact: true };
    if (loose === -1 && token.length >= 3 && word.length > token.length && word.startsWith(token)) {
      loose = index;
    }
  }
  return loose === -1 ? null : { index: loose, exact: false };
}

/** Do the matched words sit next to each other, in either word order? */
function isPhrase(positions: number[]): boolean {
  if (positions.length < 2) return true;
  const up = positions.every((p, i) => i === 0 || p === positions[i - 1] + 1);
  const down = positions.every((p, i) => i === 0 || p === positions[i - 1] - 1);
  return up || down;
}

/** Are the two word lists the same? */
function sameWords(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((word, i) => word === b[i]);
}

/** How the query sits in the food's own name. */
interface NameMatch {
  /** Every query word was found in the name or its qualifier. */
  complete: boolean;
  /** The name repeats the query as one phrase, in either word order. */
  phrase: boolean;
  /** The name is exactly the query. */
  exact: boolean;
  /** Query words that only matched the start of a longer word. */
  loose: number;
  /** Query words that were found in the name itself, not the qualifier. */
  inName: number;
  /** The query named the word that IS the food. */
  namesFood: boolean;
  /** The query named a word of the food's own name. */
  namesHead: boolean;
}

/**
 * Read the query against the food's name. The name is what the food IS, so
 * a word that lands there counts far more than a word that only appears in
 * the brand.
 */
function matchName(index: FoodIndex, tokens: string[]): NameMatch | null {
  const positions: number[] = [];
  let loose = 0;
  let inName = 0;
  let namesFood = false;
  let namesHead = false;
  for (const token of tokens) {
    const found = findWord(index.labelWords, token);
    if (!found) {
      // Only the brand carries it. That is still a match, but a weak one.
      if (hasToken(index.brandWords, token)) {
        return {
          complete: false,
          phrase: false,
          exact: false,
          loose,
          inName,
          namesFood: false,
          namesHead: false,
        };
      }
      return null;
    }
    positions.push(found.index);
    if (found.index < index.nameWords.length) inName += 1;
    if (!found.exact) loose += 1;
    // The query reached the food's own name. It reached the food itself
    // when it names the word the food is: "rice" finds "Brown rice, cooked"
    // directly, and only describes "Rice crackers".
    if (index.headWords.has(token)) {
      namesHead = true;
      if (token === index.foodWord) namesFood = true;
    }
  }
  return {
    complete: true,
    phrase: isPhrase(positions),
    exact: sameWords(index.nameWords, tokens),
    loose,
    inName,
    namesFood,
    namesHead,
  };
}

/**
 * The words that narrow a record down without naming another food: the
 * flavour, the brand, the part of the food. A record with none of these is
 * the plain answer, and a record with several is a specific product.
 */
function extraWords(index: FoodIndex, tokens: string[]): number {
  const asked = new Set(tokens);
  let extra = 0;
  for (const word of index.detailWords) {
    if (asked.has(word)) continue;
    if (GENERIC_WORDS.has(word)) continue;
    if (/^\d+$/.test(word)) continue;
    extra += 1;
  }
  return extra;
}

/**
 * Score one food against a parsed query, or return null when it does not
 * match. Higher is better.
 *
 * The name decides the order. A name that IS the query comes first, then a
 * name that carries the query as one phrase, then a name that carries every
 * word of it, then a match that only reached the brand. Within that, the
 * record that IS the food comes first: "Egg, hard-boiled" and "Banana"
 * answer "eggs" and "bananas", while "Fish, whitefish, eggs (Alaska
 * Native)" and "Babyfood, fruit, bananas and pineapple with tapioca,
 * junior" only mention them. A record that adds words of its own is a
 * product of the food, not the food, so "Yogurt, Greek, plain, nonfat"
 * answers "greek yogurt" and "Yogurt, Greek, 2% fat, apricot, CHOBANI"
 * does not.
 *
 * The ratio the food states decides the lean/fat order on top of that, so an
 * exact 96% lean record always sits above a nearby 95% one.
 */
export function scoreFood(food: Food, query: ParsedQuery): number | null {
  const index = indexOf(food);

  if (query.tokens.length === 0) {
    // Nothing but a ratio: only an exact ratio match counts.
    if (query.ratio.lean === undefined) return null;
    if (index.ratio.lean !== query.ratio.lean) return null;
  } else {
    for (const token of query.tokens) {
      if (!hasToken(index.tokens, token)) return null;
    }
  }

  let score = 100;

  if (query.tokens.length > 0) {
    const match = matchName(index, query.tokens);
    if (!match) return null;
    score += match.exact
      ? SCORE_EXACT_NAME
      : match.phrase
        ? SCORE_PHRASE
        : match.complete
          ? SCORE_SCATTERED
          : SCORE_ELSEWHERE;
    score -= match.loose * COST_LOOSE_WORD;
    const extra = extraWords(index, query.tokens);
    // A record that IS the food the query named is the answer; a record
    // that adds something of its own is a product of it.
    if (match.namesFood && extra === 0) score += SCORE_DIRECT_HIT;
    else if (match.namesHead) score += SCORE_PARTIAL_HIT;
    score -= Math.min(COST_EXTRA_WORDS_MAX, extra * COST_EXTRA_WORD);
    // A name with many words the query did not ask for is a less canonical
    // answer than a short one.
    const longWords = Math.max(0, index.nameWords.length - match.inName);
    score -= Math.min(COST_LONG_WORDS_MAX, longWords * COST_LONG_WORD);
  }

  if (query.ratio.lean !== undefined) {
    const own = index.ratio;
    if (own.lean === undefined) {
      score -= 40;
    } else if (own.lean === query.ratio.lean) {
      score += 1000;
    } else {
      score += Math.max(0, 500 - Math.abs(own.lean - query.ratio.lean) * 20);
    }
    if (query.ratio.fat !== undefined) {
      if (own.fat === query.ratio.fat) score += 200;
      else if (own.fat !== undefined) score -= 50;
    }
  }

  // A branded label carries its brand in its searchable words, so a query
  // naming the brand only ever reaches that record. The user's own food
  // leads the catalogue records it matches.

  if (food.custom) score += SCORE_OWN_FOOD;

  // A mild penalty so whole-food matches (e.g. "Salmon") lead over derived
  // products (e.g. "Fish oil, salmon") when the query does not ask for oil.
  if (!query.normalized.includes("oil") && index.tokens.has("oil")) {
    score -= 60;
  }

  return score;
}

/**
 * Foods the add-food search offers for a query and a tab.
 *
 * A blank query lists the tab as it stands. A query matches in any word
 * order: every word of the query must appear in the food, and a lean/fat
 * ratio in the query is normalized, so "96 lean ground beef",
 * "ground beef 96% lean" and "96/4 ground beef" all find the exact 96% lean
 * records ahead of nearby ratios. "My foods" holds only the foods the user
 * entered themselves. Ties keep the order of the list that was passed in.
 */
export function filterFoods(foods: Food[], query: string, tab: FoodSearchTab): Food[] {
  const trimmed = query.trim();
  const inTab = tab === "my" ? foods.filter((f) => f.custom) : foods;
  if (!trimmed) return inTab;
  const parsed = parseQuery(trimmed);

  // A query too short to carry a word (one or two letters, or only filler
  // words) falls back to a plain reading of the name.
  if (parsed.normalized.length < 3 || (parsed.tokens.length === 0 && parsed.ratio.lean === undefined)) {
    const needle = parsed.normalized;
    if (!needle) return inTab;
    return inTab.filter((food) => indexOf(food).normalizedName.includes(needle));
  }

  const scored: { food: Food; score: number }[] = [];
  for (const food of inTab) {
    const score = scoreFood(food, parsed);
    if (score !== null) scored.push({ food, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.food);
}
