import type { Food } from "../data/foodTypes";
import { FOODS } from "../data/foods";

export type FoodSearchTab = "all" | "my";

/** The search screen never renders more rows than this. */
export const MAX_SEARCH_RESULTS = 50;

export interface SearchRankingOptions {
  /** Optional per-food log counts from the user's diary so foods they actually
   *  track rise naturally toward the top of matching results. */
  frequency?: ReadonlyMap<string, number>;
  /** "Your usual" for this query: foodId -> recency-weighted picks (see
   *  usualFoods.ts). The strongest one that matches ranks first. */
  usual?: ReadonlyMap<string, number>;
}

/** Curated everyday staple foods (30 whole-food baselines) that represent the
 *  most common real-world answers to everyday queries like "oatmeal", "apple",
 *  "peanut butter", "bread", "eggs", "milk", and "yogurt". */
const CURATED_STAPLE_IDS = new Set<string>(FOODS.map((f) => f.id));

/**
 * Words that carry no food identity. Dropped from both sides of a match.
 */
const STOP_WORDS = new Set([
  "a", "an", "and", "the", "of", "with", "in", "for", "or", "to", "from", "on", "at",
]);

/**
 * Words that describe everyday plain preparation or USDA anatomical boilerplate
 * rather than turning the food into a different product.
 *
 * Importantly, byproduct/preserved forms like "dried", "dehydrated", "peel",
 * "instant", "concentrate", "syrup", "candied", "pickled", and "fat" are NOT
 * generic — a user typing "egg" wants fresh/boiled/scrambled eggs, not dried
 * egg powder; a user typing "coffee" wants brewed coffee, not instant chicory.
 */
const GENERIC_WORDS = new Set([
  "all", "atlantic", "average", "baked", "boiled", "boneless", "braised",
  "breast", "brewed", "broiled", "broiler", "chilled", "class", "classe",
  "classic", "cooked", "creamy", "crisp", "crunchy", "cured", "dry", "enriched",
  "farm", "farmed", "fat", "fatfree", "firm", "fresh", "fried", "fryer",
  "grain", "grilled", "ground", "hard", "heat", "heated", "hot", "lean",
  "light", "lightly", "long", "low", "lowfat", "meat", "medium", "melted",
  "microwaved", "natural", "nonfat", "only", "original", "pan", "part",
  "pasteurized", "plain", "poached", "prepared", "quick", "raised", "raw",
  "ready", "reconstituted", "red", "refrigerated", "regular", "retail", "ripe",
  "roasted", "rolled", "round", "salted", "scrambled", "short", "simmered",
  "skin", "skinless", "sliced", "smooth", "soft", "steamed", "strained",
  "style", "tap", "toasted", "traditional", "unheated", "unprepared",
  "unsalted", "unsweetened", "water", "whole", "year",
]);

/**
 * Packaging metadata words appended to USDA Branded Food descriptions
 * (e.g. "Quaker Rice Cakes Lightly Salted 4.47 Ounce Plastic Bag"). They never
 * define the food and must never penalize a mainstream product below an obscure
 * brand that omitted package size from its title.
 */
const PACKAGING_WORDS = new Set([
  "oz", "onz", "ounce", "lb", "lbs", "pound", "g", "gm", "gram", "kg", "ml",
  "fl", "fluid", "liter", "litre", "qt", "quart", "pt", "pint", "gal", "gallon",
  "ct", "count", "pk", "pack", "pkg", "package", "bag", "box", "bottle", "can",
  "jar", "tub", "cup", "pouch", "carton", "container", "plastic", "glass",
  "sleeve", "tray", "roll", "case", "net", "wt", "weight", "size", "family",
  "value", "single", "serve", "serving", "individual",
]);

/**
 * USDA SR Legacy / Foundation top-level taxonomy prefixes where the second
 * comma segment names the actual food (e.g. "Beverages, coffee, brewed...",
 * "Fish, salmon, Atlantic...", "Snacks, rice cakes...", "Pork, cured, bacon...").
 */
const USDA_CATEGORY_HEADS = new Set([
  "beverage", "fish", "snack", "cereal", "poultry", "meat", "vegetable",
  "fruit", "dairy", "soup", "pasta", "pork", "beef", "chicken", "turkey",
  "lamb", "veal", "game", "crustacean", "mollusk", "shellfish", "legume",
  "nut", "seed", "grain",
]);

/**
 * Words that turn a whole food into a byproduct, ingredient extract, organ meat,
 * or dry/preserved derivative. Heavily demoted when the query didn't ask for
 * them (e.g. "tomato" -> Tomato powder; "egg" -> Egg, whole, dried;
 * "coffee" -> instant chicory powder; "chicken" -> Fat, chicken).
 */
const BYPRODUCT_WORDS = new Set([
  "powder", "powdered", "flour", "oil", "lard", "tallow", "shortening",
  "peel", "rind", "zest", "extract", "concentrate", "concentrated", "syrup",
  "molasse", "topping", "frosting", "icing", "glaze", "mix", "crumb", "broth",
  "stock", "bouillon", "gravy", "seasoning", "marinade", "dressing", "sauce",
  "puree", "paste", "substitute", "imitation", "meatless", "artificial",
  "dried", "dehydrated", "condensed", "evaporated", "instant", "chicory",
  "rendered", "separable", "giblet", "gizzard", "liver", "heart", "tongue",
  "brain", "tripe", "kidney", "feet", "neck", "blood", "marrow", "bone",
  "canned", "pickled", "candied", "sterilized", "smoked", "overripe", "unripe",
]);

/**
 * Processed, composite, or alternate-food forms that commonly steal top spots
 * from plain everyday queries (e.g. "turkey" -> Turkey Pepperoni / Frankfurter /
 * Pastrami / Bologna; "steak" -> steak fries / Taco Bell soft taco;
 * "oatmeal" -> Bread, oatmeal / Cookies, oatmeal; "yogurt" -> Tofu yogurt;
 * "apple" -> Rose-apples; "rice" -> Wild rice; "peanut butter" -> Protein Bar).
 */
const DERIVED_FORM_WORDS = new Set([
  "frankfurter", "bologna", "pastrami", "pepperoni", "salami", "bratwurst",
  "sausage", "hotdog", "wiener", "loaf", "spread", "dip", "patty", "nugget",
  "stick", "bit", "chip", "cracker", "cookie", "cake", "pie", "pastry",
  "croissant", "muffin", "donut", "doughnut", "candy", "bar", "fry", "frie",
  "taco", "burrito", "pizza", "sandwich", "burger", "casserole", "stew",
  "soup", "salad", "juice", "smoothie", "shake", "soymilk", "tofu", "rose",
  "wild", "canadian", "salisbury", "corned", "marinated", "breaded", "battered",
  "chopped", "minced", "luncheon", "bread",
]);

/**
 * Niche, babyfood, tribal-specialty, institutional, or chain-restaurant markers
 * that should stay searchable when asked for, but never outrank everyday home
 * foods for a plain query.
 */
const NICHE_WORDS = new Set([
  "babyfood", "infant", "toddler", "junior", "formula", "alaska", "native",
  "navajo", "shoshone", "hopi", "apache", "agutuk", "restaurant", "archway",
  "hormel", "slimfast", "abbott", "unilever", "commodity", "distribution",
  "school", "military", "mre", "sheep", "goat", "buffalo", "yak", "camel",
  "reindeer", "caribou", "walrus", "whale", "seal", "emu", "ostrich",
  "alligator", "frog", "turtle", "beaver", "muskrat", "opossum", "squirrel",
]);

const NICHE_PHRASES = [
  "cracker barrel", "taco bell", "mcdonald", "burger king", "wendy",
  "applebee", "denny", "olive garden", "fast food", "kfc", "popeyes",
  "chick-fil-a", "subway", "pizza hut", "domino", "papa john", "little caesars",
  "panda express", "tgi friday", "chili's", "outback", "red lobster", "ihop",
];

/**
 * Mainstream household national grocery brands ranked higher than obscure
 * regional/private-label brands when multiple branded products match the same
 * unbranded query (e.g. "Rice cake lightly salted" -> Quaker ahead of Best
 * Choice / Shoprite / Clearly Organic).
 */
const POPULAR_BRANDS = [
  "quaker", "chobani", "fage", "oikos", "fairlife", "dannon", "siggi",
  "signature farms", "ibp",
  "stonyfield", "activia", "yoplait", "tillamook", "kerrygold", "sargento",
  "kraft", "philadelphia", "cabot", "horizon", "organic valley", "land o lakes",
  "silk", "oatly", "almond breeze", "blue diamond", "califia", "planet oat",
  "jif", "skippy", "peter pan", "smucker", "justin", "maranatha", "adams",
  "dave's killer", "ezekiel", "nature's own", "wonder", "arnold",
  "pepperidge farm", "thomas", "mission", "siete", "barilla", "de cecco",
  "banza", "rao", "heinz", "hellmann", "best foods", "french", "hidden valley",
  "kikkoman", "cholula", "tabasco", "sriracha", "huy fong", "kellogg",
  "general mills", "cheerios", "post", "kashi", "cascadian farm",
  "nature's path", "bob's red mill", "kodiak", "birch benders", "krusteaz",
  "nature valley", "kind", "clif", "rxbar", "quest", "barebells", "built",
  "perfect bar", "larabar", "pure protein", "premier protein",
  "optimum nutrition", "orgain", "vital proteins", "muscle milk", "core power",
  "ghost", "tyson", "perdue", "foster farms", "boar's head", "applegate",
  "oscar mayer", "aidells", "jennie-o", "butterball", "kirkland",
  "trader joe", "365", "whole foods", "great value", "good & gather",
  "o organics", "simple truth", "lundberg", "ben's original", "uncle ben",
  "mahatma", "goya", "bush", "amy's", "annie's", "campbell", "progresso",
  "pacific foods", "kettle & fire", "dole", "del monte", "driscoll",
  "chiquita", "earthbound farm", "bolthouse", "tropicana", "simply",
  "minute maid", "starbucks", "folgers", "lavazza", "illy", "peet",
  "nespresso", "dunkin", "lipton", "twinings", "celestial seasonings",
  "tazo", "coca-cola", "pepsi", "gatorade", "liquid i.v.", "lacroix",
  "la croix", "spindrift", "poppi", "olipop", "sabra", "cedar",
  "wholly guacamole", "starkist", "bumble bee", "wild planet", "safe catch",
  "oreo", "nabisco", "triscuit", "wheat thins", "ritz", "cheez-it",
  "goldfish", "lay's", "doritos", "tostitos", "kettle brand", "smartfood",
  "skinny pop", "skinnypop", "boomchickapop", "hippeas", "popcorners",
  "nutella", "hershey", "ghirardelli", "lindt", "halo top", "ben & jerry",
  "haagen-dazs", "talenti", "yasso", "breyers", "eggland", "vital farms",
  "happy egg", "vita coco",
];

/** Obscure/regional private-label grocery store brands that clutter USDA
 *  Branded results ahead of national brands unless the user asked for them. */
const REGIONAL_STORE_BRANDS = [
  "best choice", "clearly organic", "shoprite", "roundy's", "hy-vee",
  "spartan", "food club", "schnucks", "weis", "meijer", "hannaford",
  "shurfine", "tops", "price chopper", "giant", "stop & shop", "ahold",
  "clover valley", "first street", "essential everyday", "best yet",
  "our family", "western family", "brookshire", "winco", "krasdale",
  "key food", "white rose", "bowl & basket", "wholesome pantry",
  "signature select", "lucerne", "open nature", "market pantry", "kroger",
  "private selection", "publix", "wegmans", "aldi", "lidl", "meijer",
  "h-e-b", "sprouts", "fresh thyme", "stater bros", "piggly wiggly",
  "winn-dixie", "se grocers", "food lion", "giant eagle", "jewel-osco",
];

/** Everyday preparation / primary-cut words that signal the canonical answer
 *  for common meat, fish, grain, dairy, and beverage queries. */
const EVERYDAY_CANONICAL_WORDS = new Set([
  "brewed", "cooked", "roasted", "grilled", "baked", "broiled", "scrambled",
  "boiled", "poached", "breast", "sirloin", "ribeye", "tenderloin", "flank",
  "ground", "atlantic", "plain", "smooth", "creamy", "ripe", "wheat",
  "sourdough", "white", "brown",
]);

/**
 * A note in a USDA name, e.g. "(Alaska Native)" or "(Includes foods for
 * USDA's Food Distribution Program)". It is not part of the food, so it never
 * decides which word the food is, but it does say something the query did
 * not ask for.
 */
const NAME_NOTE = /\([^)]*\)/g;
const PREPARED_FORMS = new Set(["spread", "dip", "sauce", "bouillon", "seasoning", "dressing", "powder", "oil", "fat"]);

/** What a match on the food's own name is worth. */
const SCORE_EXACT_NAME = 220;
const SCORE_PHRASE = 140;
const SCORE_SCATTERED = 70;
const SCORE_ELSEWHERE = 30;

/** What a word the query did not ask for costs. */
const COST_EXTRA_WORD = 22;
const COST_EXTRA_WORDS_MAX = 75;
/** Extra cost when the food's head has an unasked modifier ("Tofu yogurt", "Rose-apples", "Wild rice"). */
const COST_EXTRA_HEAD_WORD = 32;
/** Extra cost when the primary food noun itself is something else ("Bread, oatmeal" for "oatmeal"). */
const COST_DIFFERENT_SUBJECT = 55;
/** A word that only matched the start of a longer one (e.g. "bread" -> "breadfruit"). */
const COST_LOOSE_WORD = 48;
/** A word that only matched as a small typo ("cocunut" for "coconut"). Costs
 *  on top of the loose cost, so a typo ranks below any clean prefix match. */
const COST_TYPO_WORD = 40;
/** A longer name is a less canonical answer than a short one. */
const COST_LONG_WORD = 2;
const COST_LONG_WORDS_MAX = 12;
/** The user's own food leads the catalogue records it matches. */
const SCORE_OWN_FOOD = 35;

/**
 * A query that lands on the food itself, and not only on the words that
 * describe it, is the answer the user meant.
 */
const SCORE_DIRECT_HIT = 65;

/**
 * A query that lands on the food's own name, but not on the word the food
 * is, is close, but not first.
 */
const SCORE_PARTIAL_HIT = 20;

/**
 * The head of a USDA name is the food, and what follows it describes it:
 * "Brown rice, cooked" is rice, "Rice crackers" are crackers, "Potato salad
 * with egg" is a salad.
 *
 * For USDA taxonomy names whose first segment is a broad category ("Beverages,
 * coffee, brewed", "Fish, salmon, Atlantic", "Snacks, rice cakes, brown rice",
 * "Pork, cured, bacon", "Beef, top sirloin, steak"), we also record the primary
 * sub-subject segment so everyday queries match the real food cleanly.
 */
function nameSegments(name: string): {
  head: string[];
  detail: Set<string>;
  taxonomySubjects: Set<string>;
} {
  const segments = name.split(/\s*(?:,|·|\bwith\b|\bwithout\b)\s*/i);
  const head = tokenize(segments[0].replace(NAME_NOTE, " "));
  const detail = new Set(tokenize(segments.slice(1).join(" ")));
  const foodWord = head[head.length - 1];
  if (foodWord && PREPARED_FORMS.has(foodWord)) detail.add(foodWord);
  for (const note of name.match(NAME_NOTE) ?? []) {
    for (const word of tokenize(note)) detail.add(word);
  }

  const taxonomySubjects = new Set<string>();
  if (head.length === 1 && USDA_CATEGORY_HEADS.has(head[0])) {
    // Capture the food noun from segment 1 (and segment 2 when segment 1 is
    // a cut/cure qualifier like "Pork, cured, bacon" or "Beef, top sirloin, steak").
    const seg1 = segments[1] ? tokenize(segments[1].replace(NAME_NOTE, " ")) : [];
    const seg2 = segments[2] ? tokenize(segments[2].replace(NAME_NOTE, " ")) : [];
    if (seg1.length > 0) {
      taxonomySubjects.add(seg1[seg1.length - 1]);
      for (const w of seg1) taxonomySubjects.add(w);
    }
    if (seg2.length > 0 && (head[0] === "pork" || head[0] === "beef" || head[0] === "chicken" || head[0] === "turkey")) {
      taxonomySubjects.add(seg2[seg2.length - 1]);
    }
  }
  return { head, detail, taxonomySubjects };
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

/**
 * How many single-letter slips (insert, delete, replace or swap two adjacent
 * letters) a query word may carry and still find its food word. Words of
 * three letters or fewer get none, so "oak" never finds "oat"; a four-letter
 * word gets one, so "watr" finds "water".
 */
function typoBudget(word: string): number {
  if (word.length >= 9) return 2;
  if (word.length >= 4) return 1;
  return 0;
}

/**
 * Optimal-string-alignment distance between two words, answered only as far
 * as `limit`. Returns false as soon as no alignment can stay within it.
 */
export function withinEditDistance(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  let twoBack: number[] | null = null;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (twoBack && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, twoBack[j - 2] + 1);
      }
      current.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > limit) return false;
    twoBack = previous;
    previous = current;
  }
  return previous[b.length] <= limit;
}

/**
 * Spellings and names for one food that the catalogues use differently. Each
 * word is rewritten to its canonical form on both sides of a match, so "yoghurt"
 * finds "Yogurt" and "catsup" finds "Ketchup".
 */
const CANONICAL_WORDS: Record<string, string> = {
  yoghurt: "yogurt",
  yoghourt: "yogurt",
  catsup: "ketchup",
  garbanzo: "chickpea",
  aubergine: "eggplant",
  courgette: "zucchini",
  prawn: "shrimp",
};

/**
 * Brand names that name the same range. A record branded "Kirkland Signature"
 * is also a "Costco" product, so either word finds it.
 */
const BRAND_ALIASES: Record<string, readonly string[]> = {
  kirkland: ["costco"],
  costco: ["kirkland"],
};

/** Retailer range labels a query may carry without the food repeating them. */
const OPTIONAL_RANGE_LABELS: ReadonlySet<string> = new Set(["signature"]);

/** Lower case, split on punctuation, stop words removed, stemmed, canonical. */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw) continue;
    const stemmed = stem(raw);
    const token = CANONICAL_WORDS[stemmed] ?? stemmed;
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
  const counted = ratio.lean === undefined ? all : all.filter((token) => !/^\d+$/.test(token));
  // A range label ("Kirkland Signature") is not a word the food has to repeat:
  // "Kirkland Organic Coconut Water" is what "kirkland signature coconut
  // water" means. It only drops out when other words remain to search by.
  const withoutLabels = counted.filter((token) => !OPTIONAL_RANGE_LABELS.has(token));
  const tokens = withoutLabels.length > 0 ? withoutLabels : counted;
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

function matchesBrandList(haystack: string, list: readonly string[]): boolean {
  if (!haystack) return false;
  for (const b of list) {
    if (haystack.includes(b)) return true;
  }
  return false;
}

interface FoodIndex {
  /** Every word the food can be found by: name, qualifier and brand. */
  tokens: Set<string>;
  /** The name's words in order, notes kept. */
  nameWords: string[];
  /** Name words excluding packaging noise ("4.47 ounce plastic bag"). */
  meaningfulNameWordsCount: number;
  /** The name's words and the qualifier's, in the order they are shown. */
  labelWords: string[];
  /** The words that follow the name's head, and so narrow the record down. */
  detailWords: Set<string>;
  /** The brand's words. */
  brandWords: Set<string>;
  /** The words of the name's head, the food's own name. */
  headWords: Set<string>;
  /** USDA taxonomy sub-subjects (e.g. "coffee" in "Beverages, coffee, brewed"). */
  taxonomySubjects: Set<string>;
  /** True when head is a 1-word USDA taxonomy category ("Beverages", "Fish", "Pork"...). */
  hasTaxonomyCategoryHead: boolean;
  /** The word that IS the food, e.g. "rice" in "Brown rice, cooked". */
  foodWord?: string;
  ratio: RatioHint;
  normalizedName: string;
  normalizedBrand: string;
  normalizedFull: string;
  nutrientCount: number;
  isCuratedStaple: boolean;
  isPopularBrand: boolean;
  isRegionalStoreBrand: boolean;
  hasNichePhrase: boolean;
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
  const ownBrandWords = tokenize(food.brand ?? "");
  // A brand alias ("Costco" for a "Kirkland Signature" record) is searchable
  // as a brand word of its own.
  const aliasWords = [...ownBrandWords, ...nameWords].flatMap((word) => BRAND_ALIASES[word] ?? []);
  const brandWords = [...ownBrandWords, ...aliasWords];
  const { head, detail, taxonomySubjects } = nameSegments(food.name);
  const normalizedName = normalize(food.name);
  const normalizedBrand = normalize(food.brand ?? "");
  const normalizedFull = normalize(text);
  const brandHaystack = normalizedBrand || normalizedName;
  const meaningfulNameWordsCount = nameWords.filter(
    (w) => !PACKAGING_WORDS.has(w) && !/^\d+$/.test(w),
  ).length;
  const index: FoodIndex = {
    tokens: new Set([...tokenize(text), ...aliasWords]),
    nameWords,
    meaningfulNameWordsCount,
    labelWords: [...nameWords, ...qualifierWords],
    detailWords: detail,
    brandWords: new Set(brandWords),
    headWords: new Set(head),
    taxonomySubjects,
    hasTaxonomyCategoryHead: head.length === 1 && USDA_CATEGORY_HEADS.has(head[0]),
    foodWord: head[head.length - 1],
    ratio: foodRatio(text),
    normalizedName,
    normalizedBrand,
    normalizedFull,
    nutrientCount: Object.keys(food.per100g).length,
    isCuratedStaple: CURATED_STAPLE_IDS.has(food.id),
    isPopularBrand: matchesBrandList(brandHaystack, POPULAR_BRANDS),
    isRegionalStoreBrand: matchesBrandList(brandHaystack, REGIONAL_STORE_BRANDS),
    hasNichePhrase: matchesBrandList(normalizedFull, NICHE_PHRASES),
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
  return typoMatchIn(tokens, token) !== null;
}

/**
 * The food word a query word is a small typo of ("cocunut" -> "coconut"), or
 * null when none is. Only a word long enough to carry a typo budget is
 * checked, and the food word must itself be a real word, not a fragment.
 */
function typoMatchIn(words: Iterable<string>, token: string): string | null {
  const budget = typoBudget(token);
  if (budget === 0) return null;
  for (const word of words) {
    if (word.length < 4 || word === token) continue;
    if (withinEditDistance(token, word, budget)) return word;
  }
  return null;
}

/** Check whether a query asked for a given word (exact or prefix match). */
function queryAsksFor(asked: Set<string>, word: string): boolean {
  if (asked.has(word)) return true;
  for (const q of asked) {
    if (q.length >= 3 && (word.startsWith(q) || q.startsWith(word))) return true;
  }
  return false;
}

/**
 * Where a word sits in a list of words. An exact word wins; a longer word
 * that starts with it counts as a looser match.
 */
function findWord(
  words: string[],
  token: string,
): { index: number; exact: boolean; fuzzy: boolean; word: string } | null {
  let loose = -1;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === token) return { index, exact: true, fuzzy: false, word };
    if (loose === -1 && token.length >= 3 && word.length > token.length && word.startsWith(token)) {
      loose = index;
    }
  }
  if (loose !== -1) return { index: loose, exact: false, fuzzy: false, word: words[loose] };
  const typo = typoMatchIn(words, token);
  if (typo === null) return null;
  return { index: words.indexOf(typo), exact: false, fuzzy: true, word: typo };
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
  /** Query words that only matched as a small typo of a name word. */
  fuzzy: number;
  /** Query words that were found in the name itself, not the qualifier. */
  inName: number;
  /** The query named the word that IS the food (or its USDA taxonomy subject). */
  namesFood: boolean;
  /** The query named a word of the food's own name head. */
  namesHead: boolean;
  /** True when the user explicitly queried one of the food's brand words. */
  matchesBrand: boolean;
}

/**
 * Read the query against the food's name. The name is what the food IS, so
 * a word that lands there counts far more than a word that only appears in
 * the brand.
 */
function matchName(index: FoodIndex, tokens: string[]): NameMatch | null {
  const positions: number[] = [];
  let loose = 0;
  let fuzzy = 0;
  let inName = 0;
  let namesFood = false;
  let namesHead = false;
  let matchesBrand = false;

  for (const token of tokens) {
    if (index.brandWords.size > 0 && hasToken(index.brandWords, token)) {
      matchesBrand = true;
    }
    const found = findWord(index.labelWords, token);
    if (!found) {
      // Only the brand carries it. That is still a match, but a weak one.
      if (hasToken(index.brandWords, token)) {
        return {
          complete: false,
          phrase: false,
          exact: false,
          loose,
          fuzzy,
          inName,
          namesFood: false,
          namesHead: false,
          matchesBrand: true,
        };
      }
      return null;
    }
    positions.push(found.index);
    if (found.index < index.nameWords.length) inName += 1;
    if (!found.exact) loose += 1;
    if (found.fuzzy) fuzzy += 1;
    // A typo is read as the food word it stands for ("cocunut" is "coconut"),
    // so it can still name the food itself.
    const named = found.fuzzy ? found.word : token;
    // The query reached the food's own name. It reached the food itself
    // when it names the word the food is: "rice" finds "Brown rice, cooked"
    // directly, and "coffee" finds "Beverages, coffee, brewed" directly,
    // while "oatmeal" only describes "Bread, oatmeal".
    if (index.headWords.has(named)) {
      namesHead = true;
      if (named === index.foodWord) namesFood = true;
    } else if (
      index.foodWord &&
      (index.foodWord === `${named}es` || index.foodWord === `${named}e`)
    ) {
      // Simple English plural inflection only (e.g. "tomato" -> "tomatoes",
      // "potato" -> "potatoes") — NOT unrelated compounds like "breadfruit"
      // or "milkfish".
      namesHead = true;
      namesFood = true;
    } else if (
      index.hasTaxonomyCategoryHead &&
      (index.taxonomySubjects.has(named) ||
        index.taxonomySubjects.has(`${named}es`) ||
        index.taxonomySubjects.has(`${named}e`))
    ) {
      namesHead = true;
      namesFood = true;
    }
  }
  return {
    complete: true,
    phrase: isPhrase(positions),
    exact: sameWords(index.nameWords, tokens),
    loose,
    fuzzy,
    inName,
    namesFood,
    namesHead,
    matchesBrand,
  };
}

/**
 * The words that narrow a record down without naming another food: the
 * flavour, the brand, the part of the food. Ignores generic prep words and
 * branded packaging noise ("4.47 ounce plastic bag").
 */
function extraDetailWords(index: FoodIndex, asked: Set<string>): number {
  let extra = 0;
  for (const word of index.detailWords) {
    if (queryAsksFor(asked, word)) continue;
    if (GENERIC_WORDS.has(word)) continue;
    if (PACKAGING_WORDS.has(word)) continue;
    if (/^\d+$/.test(word)) continue;
    if (index.brandWords.has(word)) continue;
    extra += 1;
  }
  return extra;
}

/**
 * Unasked qualifier words sitting INSIDE the head itself (e.g. "tofu" in
 * "Tofu yogurt", "rose" in "Rose-apples", "wild" in "Wild rice", "sweetened"
 * + "condensed" in "Sweetened condensed milk", "powder" in "Tomato powder").
 */
function extraHeadWords(index: FoodIndex, asked: Set<string>): number {
  let extra = 0;
  for (const word of index.headWords) {
    if (queryAsksFor(asked, word)) continue;
    if (GENERIC_WORDS.has(word)) continue;
    if (PACKAGING_WORDS.has(word)) continue;
    if (/^\d+$/.test(word)) continue;
    if (index.brandWords.has(word)) continue;
    if (index.hasTaxonomyCategoryHead && USDA_CATEGORY_HEADS.has(word)) continue;
    extra += 1;
  }
  return extra;
}

/**
 * Compute intent & commonality adjustment so everyday, widely-eaten foods
 * rank above obscure derivatives, byproducts, restaurant meals, and regional
 * private-label brands — unless the user explicitly searched for them.
 */
function intentCommonalityScore(
  food: Food,
  index: FoodIndex,
  query: ParsedQuery,
  match: NameMatch,
  asked: Set<string>,
  headExtra: number,
  options?: SearchRankingOptions,
): number {
  let delta = 0;

  // 1. User's own diary history: foods this person actually logs rise first.
  const logCount = options?.frequency?.get(food.id) ?? 0;
  if (logCount > 0) {
    delta += Math.min(70, Math.round(Math.log2(logCount + 1) * 24));
  }

  // 2. Curated everyday staples (oats, oatmeal, eggs, banana, apple, bread,
  //    milk, yogurt, chicken breast, peanut butter, potato, avocado, etc.)
  //    are the canonical answers when the query names them directly (without
  //    an unasked distinguishing modifier like "peanut" in "Peanut butter"
  //    when the user only searched "butter").
  if (index.isCuratedStaple && match.namesHead && headExtra === 0) {
    delta += 75;
  } else if (index.isCuratedStaple && match.namesFood) {
    // Everyday named staples like "Whole-wheat bread" or "Cheddar cheese" beat
    // niche varieties like "Cheese, fontina", while keeping "Butter, salted"
    // ahead of "Peanut butter, smooth" for plain "butter".
    delta += 50;
  } else if (index.isCuratedStaple && match.namesHead) {
    delta += 28;
  } else if (index.isCuratedStaple && match.complete) {
    delta += 16;
  }

  // 3. Whole-food reference baseline vs branded packaged records:
  //    when the user didn't name a brand, prefer generic USDA/unbranded foods
  //    with complete nutrient profiles over unrequested branded labels, while
  //    keeping mainstream household brands ahead of obscure regional store brands.
  const isBranded = Boolean(food.brand) || food.dataset === "branded";
  if (!match.matchesBrand) {
    if (!isBranded) {
      delta += 18;
      if (index.nutrientCount >= 18) delta += 10;
    } else if (index.isPopularBrand) {
      delta += 34;
    } else if (index.isRegionalStoreBrand) {
      delta -= 24;
    }
  } else {
    // Explicit brand search: reward exact brand match!
    delta += 35;
  }

  // 4. Strongly demote unasked byproducts, industrial/dried forms, processed
  //    meats/snacks, babyfood, and chain restaurants when searching plain foods.
  let byproductHits = 0;
  let derivedHits = 0;
  let nicheHits = 0;
  let canonicalHits = 0;

  // Penalize animal-fat byproducts ("Fat, chicken", "Fat, turkey") without
  // punishing normal leanness labels like "96% lean / 4% fat".
  if (index.foodWord === "fat" && !queryAsksFor(asked, "fat")) {
    byproductHits += 2;
  }

  for (const word of index.tokens) {
    if (queryAsksFor(asked, word)) continue;
    if (BYPRODUCT_WORDS.has(word)) byproductHits += 1;
    if (DERIVED_FORM_WORDS.has(word)) derivedHits += 1;
    if (NICHE_WORDS.has(word)) nicheHits += 1;
    if (EVERYDAY_CANONICAL_WORDS.has(word)) canonicalHits += 1;
  }

  // Exempt curated staples from byproduct/derived penalties (e.g. "Light tuna,
  // canned in water", "Whole-wheat bread", "Tofu, firm" are intentional staples).
  if (!index.isCuratedStaple) {
    delta -= Math.min(130, byproductHits * 68);
    delta -= Math.min(110, derivedHits * 52);
    delta -= Math.min(120, nicheHits * 75);
    if (index.hasNichePhrase && !NICHE_PHRASES.some((p) => query.normalized.includes(p))) {
      delta -= 85;
    }
  }

  // 5. Mild boost for canonical everyday preparations (brewed coffee, cooked/
  //    roasted/grilled meats, Atlantic salmon, ripe raw produce, plain yogurt).
  if (match.namesFood && canonicalHits > 0) {
    delta += Math.min(18, canonicalHits * 8);
  }

  // 6. Penalize noisy duplicate-word titles (e.g. "Clearly Organic Organic ...").
  for (let i = 1; i < index.nameWords.length; i += 1) {
    if (index.nameWords[i] === index.nameWords[i - 1]) {
      delta -= 14;
      break;
    }
  }

  return delta;
}

/**
 * Score one food against a parsed query, or return null when it does not
 * match. Higher is better.
 *
 * Optimizes for user intent — sorting from most common / everyday canonical
 * answers to least common niche/derived products:
 *  - Foods the user has logged before and curated everyday staples rise naturally.
 *  - Records that ARE the food the user named beat foods that merely contain it
 *    as an ingredient or flavor ("Oatmeal, cooked with water" beats "Bread,
 *    oatmeal"; "Beef, top sirloin, steak" beats "CRACKER BARREL, steak fries";
 *    "Beverages, coffee, brewed" beats "SILK Coffee, soymilk").
 *  - Unasked byproducts, dried/powdered forms, processed meats, babyfood, and
 *    obscure regional store brands sink below everyday whole foods and
 *    mainstream household brands (e.g. Quaker for "Rice cake lightly salted").
 *  - Explicit lean/fat ratios and explicit brand queries always win when asked.
 */
export function scoreFood(
  food: Food,
  query: ParsedQuery,
  options?: SearchRankingOptions,
): number | null {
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
    const asked = new Set(query.tokens);

    score += match.exact
      ? SCORE_EXACT_NAME
      : match.phrase
        ? SCORE_PHRASE
        : match.complete
          ? SCORE_SCATTERED
          : SCORE_ELSEWHERE;
    score -= match.loose * COST_LOOSE_WORD;
    score -= match.fuzzy * COST_TYPO_WORD;

    const detailExtra = extraDetailWords(index, asked);
    const headExtra = extraHeadWords(index, asked);

    // A record that IS the food the query named is the answer; a record
    // that adds unasked head modifiers ("Tofu yogurt", "Wild rice",
    // "Rose-apples") or has a completely different primary subject ("Bread,
    // oatmeal" for "oatmeal") is not the canonical answer.
    if (match.namesFood && detailExtra === 0 && headExtra === 0) {
      score += SCORE_DIRECT_HIT;
    } else if (match.namesFood && headExtra === 0) {
      score += Math.round(SCORE_DIRECT_HIT * 0.65);
    } else if (match.namesHead) {
      score += SCORE_PARTIAL_HIT;
    } else if (match.complete && !index.hasTaxonomyCategoryHead) {
      // Query matched only in detail words while the head names another food
      // (e.g. "Bread, oatmeal", "Pepper, banana", "Frankfurter, turkey").
      score -= COST_DIFFERENT_SUBJECT;
    }

    score -= Math.min(COST_EXTRA_WORDS_MAX, detailExtra * COST_EXTRA_WORD);
    score -= Math.min(72, headExtra * COST_EXTRA_HEAD_WORD);

    // Shorter canonical names stay gently preferred without punishing USDA
    // branded packaging tails like "4.47 Ounce Plastic Bag".
    const longWords = Math.max(0, index.meaningfulNameWordsCount - match.inName);
    score -= Math.min(COST_LONG_WORDS_MAX, longWords * COST_LONG_WORD);

    score += intentCommonalityScore(food, index, query, match, asked, headExtra, options);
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

  // The user's own custom foods always lead the catalogue records they match.
  if (food.custom) score += SCORE_OWN_FOOD;

  // Guard rail: whole-food matches ("Salmon") always lead derived oils
  // ("Fish oil, salmon") when the query didn't ask for oil.
  if (!query.normalized.includes("oil") && index.tokens.has("oil")) {
    score -= 60;
  }

  return score;
}

/**
 * Foods the add-food search offers for a query and a tab.
 *
 * A blank query lists the tab as it stands (with frequently logged foods gently
 * surfaced first when `options.frequency` is supplied). A query matches in any
 * word order, ranking from most common / intended everyday foods to least
 * common niche/derived products. Ties keep the order of the list passed in.
 */
export function filterFoods(
  foods: Food[],
  query: string,
  tab: FoodSearchTab,
  options?: SearchRankingOptions,
): Food[] {
  const trimmed = query.trim();
  const inTab = tab === "my" ? foods.filter((f) => f.custom) : foods;
  if (!trimmed) {
    if (!options?.frequency || options.frequency.size === 0) return inTab;
    return [...inTab].sort((a, b) => {
      const fa = options.frequency?.get(a.id) ?? 0;
      const fb = options.frequency?.get(b.id) ?? 0;
      return fb - fa;
    });
  }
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
    const score = scoreFood(food, parsed, options);
    if (score !== null) scored.push({ food, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return promoteUsual(scored.map((entry) => entry.food), options?.usual);
}

/** The strongest "Your usual" food in `foods`, or undefined when none is usual. */
export function strongestUsualFood(
  foods: readonly Food[],
  usual: ReadonlyMap<string, number> | undefined,
): Food | undefined {
  if (!usual || usual.size === 0) return undefined;
  let best: Food | undefined;
  let bestWeight = 0;
  for (const food of foods) {
    const weight = usual.get(food.id);
    if (weight !== undefined && weight > bestWeight) {
      best = food;
      bestWeight = weight;
    }
  }
  return best;
}

/** Moves the strongest usual food to the front. Every other food keeps its order. */
export function promoteUsual(foods: Food[], usual: ReadonlyMap<string, number> | undefined): Food[] {
  const top = strongestUsualFood(foods, usual);
  if (!top) return foods;
  return [top, ...foods.filter((food) => food !== top)];
}

/** A food's photo, when one is on record. Undefined means: show the neutral glyph. */
export function foodImageUrl(food: Food): string | undefined {
  const url = (food as Food & { imageUrl?: unknown }).imageUrl;
  return typeof url === "string" && url.length > 0 ? url : undefined;
}

/** Brand words a query can be corrected to even before the catalogue loads:
 *  the popular and regional store brands, plus every brand alias. */
const KNOWN_BRAND_WORDS: ReadonlySet<string> = new Set([
  ...POPULAR_BRANDS.flatMap((brand) => tokenize(brand)),
  ...REGIONAL_STORE_BRANDS.flatMap((brand) => tokenize(brand)),
  ...Object.keys(BRAND_ALIASES),
  ...Object.values(BRAND_ALIASES).flat(),
]);

const FOOD_WORDS_CACHE = new WeakMap<readonly Food[], Set<string>>();

/** Every word a food list can be found by: names, qualifiers and brands. */
export function foodWordsOf(foods: readonly Food[]): Set<string> {
  const cached = FOOD_WORDS_CACHE.get(foods);
  if (cached) return cached;
  const words = new Set<string>();
  for (const food of foods) {
    for (const word of tokenize(searchText(food))) words.add(word);
  }
  FOOD_WORDS_CACHE.set(foods, words);
  return words;
}

/**
 * The one known word a misspelt query word is a typo of, or null. A word is
 * corrected only when it is five letters or more, is not already a known word,
 * and exactly one known word lies nearest within the typo budget. An
 * ambiguous word is left as typed.
 */
function uniqueTypoCorrection(word: string, foodWords: ReadonlySet<string>): string | null {
  const budget = typoBudget(word);
  for (let distance = 1; distance <= budget; distance += 1) {
    let found: string | null = null;
    let ambiguous = false;
    for (const candidate of [...foodWords, ...KNOWN_BRAND_WORDS]) {
      if (candidate.length < 4 || candidate === word) continue;
      if (!withinEditDistance(word, candidate, distance)) continue;
      if (found !== null && found !== candidate) ambiguous = true;
      found = candidate;
    }
    if (found !== null) return ambiguous ? null : found;
  }
  return null;
}

/**
 * The query with obvious misspellings corrected against the catalogue's words
 * and the known brands: "kirkand cocnut water" becomes "kirkland coconut
 * water". Used to build the remote requests, which match words exactly. The
 * caller keeps the typed query for local ranking. With no catalogue words to
 * check against, the query is returned unchanged.
 */
export function correctTypos(query: string, foodWords: ReadonlySet<string> | undefined): string {
  if (!foodWords || foodWords.size === 0) return query;
  let changed = false;
  const words = query.trim().split(/\s+/).map((raw) => {
    const word = raw.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (word.length < 5) return raw;
    if (foodWords.has(word) || foodWords.has(stem(word)) || KNOWN_BRAND_WORDS.has(word)) return raw;
    const corrected = uniqueTypoCorrection(word, foodWords);
    if (corrected === null) return raw;
    changed = true;
    return corrected;
  });
  return changed ? words.join(" ") : query;
}
