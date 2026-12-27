import { LruMap } from "./searchCache";
import type { Food } from "../data/foodTypes";
import { FOODS } from "../data/foods";
import { COMPLETE_FOOD_WORDS, FLAVOR_WORDS, FOOD_FAMILY_SIZE } from "./searchLexicon";

/** "favorites" searches only the starred foods (the pool SearchScreen hands in). */
export type FoodSearchTab = "all" | "favorites" | "my" | "meals";

/** The search screen never renders more rows than this. */
export const MAX_SEARCH_RESULTS = 50;

export interface SearchRankingOptions {
  /** Optional per-food log counts from the user's diary so foods they actually
   *  track rise naturally toward the top of matching results. */
  frequency?: ReadonlyMap<string, number>;
  /** Per-diary weights including the age of each log. */
  history?: ReadonlyMap<string, number>;
  /** On phones, promote diary matches within their match quality. */
  frequencyFirst?: boolean;
  /** Scoped to one query, diary and favourites. Learning is applied after scoring. */
  scores?: WeakMap<Food, number | null>;
  /** "Your usual" for this query: foodId -> recency-weighted picks (see
   *  usualFoods.ts). Usual foods that match rank first, strongest first, but
   *  never above an exact name match that outranked them. */
  usual?: ReadonlyMap<string, number>;
  /** Every food the user picked for this query or one it extends or
   *  completes ("93 le", "93 lean"): foodId -> recency-weighted picks, a
   *  single pick included. Lifts the food LEARNED_BOOST_PER_PICK per pick, up
   *  to LEARNED_BOOST_MAX, under the same exact-name guard. */
  learned?: ReadonlyMap<string, number>;
  /** Foods the person starred. A starred food that matches rises among
   *  equally good matches, within the same cap as the diary frequency. */
  favourites?: ReadonlySet<string>;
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
  "molasse", "topping", "frosting", "icing", "glaze", "mix", "mixture", "crumb", "broth",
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
/** The word being typed (the last one) is usually unfinished: "yog" for
 *  yogurt is the expected state, not a weak match. */
const COST_PREFIX_LAST_WORD = 8;
/** An earlier word that is still only the start of a food word ("gre yogurt"). */
const COST_PREFIX_WORD = 20;
/** A complete food word that only starts a longer one ("bread" in
 *  "breadfruit", "egg" in "eggplant"). The typed word is a food already. */
const COST_COMPOUND_WORD = 48;
/** A word that only matched as a small typo ("cocunut" for "coconut"). Costs
 *  on top of the compound cost, so a typo ranks below any clean prefix match. */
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
 * The query reads as the start of the name, the way a person says it:
 * "greek yog" is how "Yogurt, Greek, plain" begins once read as "Greek
 * yogurt, plain". Ordered: the query words, in order, are the first words of
 * a reading. Covered: every query word is in the first few words of a
 * reading. First: the query's first word starts a reading.
 */
const SCORE_LEAD_ORDERED = 55;
const SCORE_LEAD_COVERED = 35;
const SCORE_LEAD_FIRST = 12;

/** A flavour the query did not ask for ("Greek Yogurt, Blueberry" for "greek
 *  yog"). Charged on top of the word's extra-word cost. */
const COST_UNASKED_FLAVOR = 24;
const COST_UNASKED_FLAVOR_MAX = 48;
/** A record that says it is plain, for a query that names no flavour. */
const SCORE_PLAIN = 6;
/** Commonness of the food family: up to 16 points, log-scaled by how many
 *  catalogue records share the food's family noun. */
const FAMILY_PRIOR_SCALE = 2.5;
const FAMILY_PRIOR_MAX = 16;

/** Where the record comes from, when the query names no brand. Reference
 *  records (USDA Foundation, SR Legacy, Survey) are the canonical answer;
 *  a branded label is one product; Open Food Facts is crowd-sourced. */
const DATASET_PRIOR: Record<string, number> = {
  foundation: 22,
  "sr-legacy": 20,
  fndds: 18,
  branded: 0,
  openfoodfacts: -8,
};
/** A reference record with a full nutrient profile. */
const SCORE_NUTRIENT_PROFILE = 10;
/** A custom food the user entered, when no brand is asked. */
const SCORE_CUSTOM_PRIOR = 18;
/** Brands, when the query names none. */
const SCORE_POPULAR_BRAND = 4;
const COST_OTHER_BRAND = 8;
const COST_REGIONAL_BRAND = 24;
/** The query names the record's brand. */
const SCORE_ASKED_BRAND = 35;

/** The person's own history: diary log counts and starred foods. Strong
 *  enough to decide between equally good matches, capped so it never lifts a
 *  weak match over a strong one. */
const HISTORY_FREQUENCY_MAX = 70;
const SCORE_FAVOURITE = 40;
const HISTORY_MAX = 80;

/** What the user taught the search for this query (see usualFoods.ts): each
 *  recency-weighted pick lifts the food this much, up to the cap. One pick
 *  decides between close matches; a food picked often enough to be "usual"
 *  moves to the front instead (see rankWithLearning). */
const LEARNED_BOOST_PER_PICK = 40;
const LEARNED_BOOST_MAX = 80;

/** Shorthand a person types for a food. */
const ABBREVIATIONS: Record<string, readonly string[]> = {
  pb: ["peanut", "butter"],
  oj: ["orange", "juice"],
  evoo: ["extra", "virgin", "olive", "oil"],
  bbq: ["barbecue"],
};

/** Words a USDA category heading may carry after the category itself:
 *  "Cereals ready-to-eat, granola" is filed under cereals like "Fish, salmon". */
const CATEGORY_HEAD_TAILS = new Set(["ready", "eat", "rte"]);

/** Is this name head a USDA category ("Fish", "Beverages", "Cereals ready-to-eat")? */
function isCategoryHead(head: readonly string[]): boolean {
  return (
    head.length >= 1 &&
    USDA_CATEGORY_HEADS.has(head[0]) &&
    head.slice(1).every((word) => CATEGORY_HEAD_TAILS.has(word))
  );
}

/** Category headings whose records are all one animal: "Beef, ground" and
 *  "Pork, cured, bacon" belong to the beef and pork families. */
const MEAT_CATEGORY_HEADS = new Set(["beef", "pork", "chicken", "turkey", "lamb", "veal"]);

/**
 * USDA fortification boilerplate ("Milk, whole, 3.25% milkfat, with added
 * vitamin D"). It says how the record was fortified and measured, not what
 * the food is, so it never counts as an unasked word.
 */
const USDA_BOILERPLATE_WORDS = new Set(["added", "vitamin", "fortified", "milkfat", "fluid"]);

/** An unfinished word that could complete to a word naming the food or to a
 *  generic attribute ("egg wh": white or whole) most likely means the word
 *  naming the food. People type what tells foods apart. Larger than the
 *  most a canonical preparation can add (18), so "cooked, poached" never
 *  outweighs it. */
const COST_GENERIC_COMPLETION = 20;

/** Trailing words that describe a branded or Open Food Facts name rather
 *  than name the food ("Biokul Greek Yog plain" is a yog), beyond the
 *  generic USDA attributes. */
const TRAILING_DESCRIPTORS = new Set([
  "plain", "original", "classic", "regular", "natural", "creamy", "smooth",
  "crunchy", "unsweetened", "sweetened", "organic",
]);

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
  // A note can hold a comma of its own ("Chickpeas (garbanzo beans, bengal
  // gram), mature seeds"), so it is lifted out before the name is split.
  const segments = name.replace(NAME_NOTE, " ").split(/\s*(?:,|·|\bwith\b|\bwithout\b)\s*/i);
  const head = tokenize(segments[0]);
  const detail = new Set(tokenize(segments.slice(1).join(" ")));
  const foodWord = head[head.length - 1];
  if (foodWord && PREPARED_FORMS.has(foodWord)) detail.add(foodWord);
  for (const note of name.match(NAME_NOTE) ?? []) {
    for (const word of tokenize(note)) detail.add(word);
  }

  const taxonomySubjects = new Set<string>();
  if (isCategoryHead(head)) {
    // Capture the food noun from segment 1 (and segment 2 when segment 1 is
    // a cut/cure qualifier like "Pork, cured, bacon" or "Beef, top sirloin, steak").
    const seg1 = segments[1] ? tokenize(segments[1]) : [];
    const seg2 = segments[2] ? tokenize(segments[2]) : [];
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
 * The food family a name belongs to, for the commonness prior: "chicken" for
 * "Chicken breast, roasted" and "Chicken, broilers or fryers, breast",
 * "salmon" for "Fish, salmon, Atlantic", "beef" for "Beef, ground". Generic
 * words ("breast", "ground", "cured") never name the family.
 */
export function identityNounOf(name: string): string | undefined {
  const raw = name.replace(NAME_NOTE, " ").split(/\s*(?:,|·|\bwith\b|\bwithout\b)\s*/i);
  const segments = raw.map((segment) => tokenize(segment));
  // A segment written in capitals is a brand or product line ("Cereals,
  // QUAKER, Instant Oatmeal"), never the family.
  const isBrandSegment = (text: string) => {
    const letters = text.replace(/[^A-Za-z]/g, "");
    return letters.length >= 3 && letters.replace(/[^A-Z]/g, "").length / letters.length >= 0.75 && /[a-z]/.test(name);
  };
  const head = segments[0] ?? [];
  if (head.length === 0) return undefined;
  if (isCategoryHead(head)) {
    if (MEAT_CATEGORY_HEADS.has(head[0])) return head[0];
    for (let i = 1; i < Math.min(segments.length, 4); i += 1) {
      if (isBrandSegment(raw[i])) continue;
      const word = lastNamingWord(segments[i]);
      if (word) return word;
    }
    return head[0];
  }
  return lastNamingWord(head) ?? head[head.length - 1];
}

/** The last word of a name part that names something: not a number, not
 *  packaging ("4.47 Ounce Plastic Bag") and not a generic attribute
 *  ("plain", "lightly salted", "breast"). */
function lastNamingWord(words: readonly string[]): string | undefined {
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const word = words[i];
    if (GENERIC_WORDS.has(word) || TRAILING_DESCRIPTORS.has(word) || PACKAGING_WORDS.has(word)) continue;
    if (/^\d+$/.test(word)) continue;
    return word;
  }
  return undefined;
}

/** How common a food family is, read from how many catalogue records the
 *  USDA keeps for it: chicken has hundreds, chickpeas a dozen, carp two. */
function familyPrior(noun: string | undefined): number {
  const size = noun ? FOOD_FAMILY_SIZE.get(noun) ?? 1 : 1;
  return Math.min(FAMILY_PRIOR_MAX, Math.round(FAMILY_PRIOR_SCALE * Math.log2(1 + size)));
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
  // The common one-edit case needs only the first mismatch and the suffix.
  if (limit === 1) {
    const [short, long] = a.length <= b.length ? [a, b] : [b, a];
    let i = 0;
    while (i < short.length && short[i] === long[i]) i++;
    if (i === short.length) return true;
    if (short.length !== long.length) return short.slice(i) === long.slice(i + 1);
    return short.slice(i + 1) === long.slice(i + 1)
      || (short[i] === long[i + 1] && short[i + 1] === long[i] && short.slice(i + 2) === long.slice(i + 2));
  }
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
function fold(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const raw of fold(text).split(/[^a-z0-9]+/)) {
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
  return fold(text).replace(/[^a-z0-9]+/g, " ").trim();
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
  /** A single first letter of the next word, e.g. "chicken b". */
  initial?: string;
  /** The last token is the word being typed, so it may be unfinished
   *  ("greek yog"). False when it was shorthand ("pb"). */
  partialLast: boolean;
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
  const typed = withoutLabels.length > 0 ? withoutLabels : counted;
  // Shorthand ("pb") stands for the words it abbreviates, and those words
  // are complete.
  const tokens = typed.flatMap((token) => ABBREVIATIONS[token] ?? [token]);
  const lastTyped = typed[typed.length - 1];
  const partialLast = lastTyped !== undefined && ABBREVIATIONS[lastTyped] === undefined;
  const normalized = normalize(trimmed);
  // A trailing "a" remains an article, consistent with STOP_WORDS.
  const initial = tokens.length ? / ([b-z])$/.exec(normalized)?.[1] : undefined;
  return { normalized, tokens, ratio, partialLast, initial };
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
  /** The same words as a list, for a fast scan. */
  tokenList: string[];
  /** The name's words in order, notes kept. */
  nameWords: string[];
  /** Name words excluding packaging noise ("4.47 ounce plastic bag"). */
  meaningfulNameWordsCount: number;
  /** The name's words and the qualifier's, in the order they are shown. */
  labelWords: string[];
  /** The words that follow the name's head, and so narrow the record down. */
  detailWords: Set<string>;
  /** The brand's words, and a known brand written in capitals in a USDA name. */
  brandWords: Set<string>;
  /** The words of the name's head, the food's own name. */
  headWords: Set<string>;
  /** USDA taxonomy sub-subjects (e.g. "coffee" in "Beverages, coffee, brewed"). */
  taxonomySubjects: Set<string>;
  /** True when head is a 1-word USDA taxonomy category ("Beverages", "Fish", "Pork"...). */
  hasTaxonomyCategoryHead: boolean;
  /** The word that IS the food, e.g. "rice" in "Brown rice, cooked". */
  foodWord?: string;
  /** The food family, for the commonness prior (see identityNounOf). */
  identityNoun?: string;
  /** The orders a person would say the name in, brand words left out:
   *  written order, the first two segments swapped ("Yogurt, Greek" is
   *  Greek yogurt), and for a USDA category the third segment first. */
  readings: string[][];
  /** Name and qualifier words that are flavours ("blueberry"). */
  flavorWords: string[];
  /** The record says it is plain or unflavoured. */
  isPlain: boolean;
  /** The record is one brand's product: a brand field, a branded or Open
   *  Food Facts label, or a brand written in capitals in a USDA name. */
  hasBrand: boolean;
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

const SEGMENT_SPLIT = /\s*(?:,|·|\bwith\b|\bwithout\b)\s*/i;

/**
 * Words written in capitals inside a USDA name ("Yogurt, Greek, nonfat,
 * plain, CHOBANI", "Cereals, QUAKER, Instant Oatmeal"). Such a word names a
 * brand or a product line. Only mixed-case USDA reference names are read
 * this way; a label written all in capitals says nothing by its case.
 */
function capitalisedWords(food: Food): string[] {
  if (food.custom || food.dataset === "branded" || food.dataset === "openfoodfacts") return [];
  if (!/[a-z]/.test(food.name)) return [];
  const out: string[] = [];
  for (const raw of food.name.replace(NAME_NOTE, " ").split(/[\s,]+/)) {
    const letters = raw.replace(/[^A-Za-z]/g, "");
    if (letters.length < 3) continue;
    const upper = letters.replace(/[^A-Z]/g, "").length;
    if (upper / letters.length >= 0.75) out.push(...tokenize(raw));
  }
  return out;
}

function readingsOf(name: string, brandWords: ReadonlySet<string>): string[][] {
  const segments = name
    .replace(NAME_NOTE, " ")
    .split(SEGMENT_SPLIT)
    .map((segment) => tokenize(segment))
    .filter((segment) => segment.length > 0);
  const keep = (words: string[]) => words.filter((word) => !brandWords.has(word)).slice(0, 8);
  const readings = [keep(segments.flat())];
  if (segments.length >= 2) {
    readings.push(keep([...segments[1], ...segments[0], ...segments.slice(2).flat()]));
  }
  if (segments.length >= 3 && isCategoryHead(segments[0])) {
    readings.push(keep([...segments[2], ...segments[1], ...segments[0], ...segments.slice(3).flat()]));
  }
  return readings.filter((reading) => reading.length > 0);
}

/** Compact search index used by the MCP catalogue builder, including brand aliases. */
export function searchTokens(food: Food): readonly string[] { return indexOf(food).tokenList; }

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
  const capitals = capitalisedWords(food);
  // A capitalised word is a brand the search knows ("CHOBANI", "QUAKER")
  // only when it is one; "YOGURT MELTS" stays a food word.
  const knownCapitalBrands = capitals.filter((word) => SINGLE_WORD_BRANDS.has(word));
  const brandWords = new Set([...ownBrandWords, ...aliasWords, ...knownCapitalBrands]);
  const { head, detail, taxonomySubjects } = nameSegments(food.name);
  const normalizedName = normalize(food.name);
  const normalizedBrand = normalize(food.brand ?? "");
  const normalizedFull = normalize(text);
  const brandHaystack = normalizedBrand || (capitals.length > 0 ? capitals.join(" ") : "");
  const meaningfulNameWordsCount = nameWords.filter(
    (w) => !PACKAGING_WORDS.has(w) && !/^\d+$/.test(w),
  ).length;
  // The food is the last word of its head that names something: "Quaker
  // Rice Cakes Lightly Salted 4.47 Ounce Plastic Bag" is rice cakes, and
  // "Biokul Greek Yog plain" is a yog.
  const foodWord = lastNamingWord(head) ?? head[head.length - 1];
  const labelWords = [...nameWords, ...qualifierWords];
  const tokens = new Set([...tokenize(text), ...aliasWords]);
  const index: FoodIndex = {
    tokens,
    tokenList: [...tokens],
    nameWords,
    meaningfulNameWordsCount,
    labelWords,
    detailWords: detail,
    brandWords,
    headWords: new Set(head),
    taxonomySubjects,
    hasTaxonomyCategoryHead: isCategoryHead(head),
    identityNoun: identityNounOf(food.name),
    foodWord,
    readings: readingsOf(food.name, brandWords),
    flavorWords: labelWords.filter((word) => FLAVOR_WORDS.has(word)),
    isPlain: labelWords.includes("plain") || labelWords.includes("unflavored"),
    hasBrand:
      Boolean(food.brand) || food.dataset === "branded" || capitals.length > 0,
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
  addToVocabulary(index.tokenList);
  return index;
}

// ---- the vocabulary index ---------------------------------------------------

/**
 * How a typed word reaches a food word. Ranked best first: the same word, a
 * longer word it is the start of, a longer word that a complete food word
 * only starts ("bread" -> "breadfruit"), a small typo.
 */
type MatchKind = "exact" | "prefix" | "compound" | "typo";
const KIND_RANK: Record<MatchKind, number> = { exact: 0, prefix: 1, compound: 2, typo: 3 };

/** For one query word: every known food word it reaches, and how. */
type Resolution = ReadonlyMap<string, MatchKind>;

/**
 * Every word of every food indexed so far. A query word is resolved against
 * it once per keystroke (exact lookup, prefix range by binary search, typos
 * only against words of a similar length), so checking a food is a few set
 * lookups. Whether a food matches depends only on its own words; the
 * vocabulary only says which words exist.
 */
const VOCABULARY = new Set<string>();
let vocabularyVersion = 0;
let viewsVersion = -1;
let sortedVocabulary: string[] = [];
let vocabularyByLength = new Map<number, string[]>();
const RESOLUTIONS = new LruMap<Resolution>(256);

export function addToVocabulary(words: readonly string[]): void {
  for (const word of words) {
    if (VOCABULARY.has(word)) continue;
    VOCABULARY.add(word);
    vocabularyVersion += 1;
  }
}

function refreshVocabularyViews(): void {
  if (viewsVersion === vocabularyVersion) return;
  sortedVocabulary = [...VOCABULARY].sort();
  vocabularyByLength = new Map();
  for (const word of sortedVocabulary) {
    const bucket = vocabularyByLength.get(word.length);
    if (bucket) bucket.push(word);
    else vocabularyByLength.set(word.length, [word]);
  }
  RESOLUTIONS.clear();
  viewsVersion = vocabularyVersion;
}

/** Is `longer` only an inflection of `word` ("tomato" -> "tomatoe(s)")? */
function isInflection(word: string, longer: string): boolean {
  return longer === `${word}s` || longer === `${word}es` || longer === `${word}e`;
}

/**
 * Every food word a typed word reaches. A word of three letters or more
 * reaches the longer words it starts; the word still being typed (the last
 * one) does so from two letters ("almond mi"). A typo is tried against every
 * word within the typed word's budget.
 */
function resolveWord(token: string, shortPrefix: boolean): Resolution {
  refreshVocabularyViews();
  const key = `${shortPrefix ? "1" : "0"}:${token}`;
  const cached = RESOLUTIONS.get(key);
  if (cached) return cached;
  const kinds = new Map<string, MatchKind>();
  if (VOCABULARY.has(token)) kinds.set(token, "exact");
  if (token.length >= 3 || (shortPrefix && token.length >= 2)) {
    let lo = 0;
    let hi = sortedVocabulary.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sortedVocabulary[mid] < token) lo = mid + 1;
      else hi = mid;
    }
    const complete = COMPLETE_FOOD_WORDS.has(token);
    for (let i = lo; i < sortedVocabulary.length && sortedVocabulary[i].startsWith(token); i += 1) {
      const word = sortedVocabulary[i];
      if (word === token) continue;
      kinds.set(word, complete && !isInflection(token, word) ? "compound" : "prefix");
    }
  }
  const budget = typoBudget(token);
  if (budget > 0) {
    for (let length = token.length - budget; length <= token.length + budget; length += 1) {
      for (const word of vocabularyByLength.get(length) ?? []) {
        if (word.length < 4 || word === token || kinds.has(word)) continue;
        if (withinEditDistance(token, word, budget)) kinds.set(word, "typo");
      }
    }
  }
  RESOLUTIONS.set(key, kinds);
  return kinds;
}

/** The query's words resolved against the vocabulary, kept per parsed query. */
const QUERY_RESOLUTIONS = new WeakMap<ParsedQuery, { version: number; words: Resolution[] }>();

export function resolveQuery(query: ParsedQuery): Resolution[] {
  const cached = QUERY_RESOLUTIONS.get(query);
  if (cached && cached.version === vocabularyVersion) return cached.words;
  const last = query.tokens.length - 1;
  const words = query.tokens.map((token, i) => resolveWord(token, i === last && query.partialLast));
  QUERY_RESOLUTIONS.set(query, { version: vocabularyVersion, words });
  return words;
}

/** The best place a query word lands in a list of words: the best kind,
 *  then the earliest position. */
function bestHit(
  words: readonly string[],
  resolution: Resolution,
): { index: number; kind: MatchKind; word: string } | null {
  let best: { index: number; kind: MatchKind; word: string } | null = null;
  for (let index = 0; index < words.length; index += 1) {
    const kind = resolution.get(words[index]);
    if (!kind) continue;
    if (!best || KIND_RANK[kind] < KIND_RANK[best.kind]) best = { index, kind, word: words[index] };
    if (kind === "exact") break;
  }
  return best;
}

export function reachesAny(words: Iterable<string>, resolution: Resolution): boolean {
  for (const word of words) if (resolution.has(word)) return true;
  return false;
}

/** Check whether a query asked for a given word (exact or prefix match). */
function queryAsksFor(asked: Set<string>, word: string): boolean {
  if (asked.has(word)) return true;
  for (const q of asked) {
    if (q.length >= 3 && (word.startsWith(q) || q.startsWith(word))) return true;
  }
  return false;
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
  /** The name is exactly the query, read as the words it completes to. */
  exact: boolean;
  /** What the unfinished, compound and typo words cost together. */
  wordCost: number;
  /** Query words that were found in the name itself, not the qualifier. */
  inName: number;
  /** The query named the word that IS the food (or its USDA taxonomy subject). */
  namesFood: boolean;
  /** The query named a word of the food's own name head. */
  namesHead: boolean;
  /** True when the user explicitly queried one of the food's brand words. */
  matchesBrand: boolean;
  /** The food words the query landed on. */
  matched: Set<string>;
  /** Query word positions that landed on the name rather than a brand word,
   *  for reading the name in order. */
  nameTokens: number[];
  /** The last query word is unfinished and completes to a word of this name. */
  lastIsUnfinished: boolean;
  /** The food word the last query word was read as ("yog" -> "yogurt"). */
  lastWord?: string;
}

/**
 * Read the query against the food's name. The name is what the food IS, so
 * a word that lands there counts far more than a word that only appears in
 * the brand. A word that is still being typed reads as the word it
 * completes to: "yog" names "yogurt", so "greek yog" names a Greek yogurt.
 */
function matchName(index: FoodIndex, query: ParsedQuery, resolutions: Resolution[]): NameMatch | null {
  if (query.initial && !shortMatch(index, query.initial)) return null;
  const positions: number[] = [];
  const resolved: string[] = [];
  const matched = new Set<string>();
  const nameTokens: number[] = [];
  let wordCost = 0;
  let inName = 0;
  let namesFood = false;
  let namesHead = false;
  let matchesBrand = false;
  let lastIsUnfinished = false;
  let lastWord: string | undefined;
  const last = query.tokens.length - 1;

  for (let t = 0; t < query.tokens.length; t += 1) {
    const token = query.tokens[t];
    const resolution = resolutions[t];
    if (index.brandWords.size > 0 && reachesAny(index.brandWords, resolution)) {
      matchesBrand = true;
    }
    const found = bestHit(index.labelWords, resolution);
    if (!found) {
      // Only the brand carries it. That is still a match, but a weak one.
      if (reachesAny(index.brandWords, resolution)) {
        return {
          complete: false,
          phrase: false,
          exact: false,
          wordCost,
          inName,
          namesFood: false,
          namesHead: false,
          matchesBrand: true,
          matched,
          nameTokens: [],
          lastIsUnfinished: false,
        };
      }
      return null;
    }
    positions.push(found.index);
    matched.add(found.word);
    if (!index.brandWords.has(found.word)) nameTokens.push(t);
    if (found.index < index.nameWords.length) inName += 1;
    if (found.kind === "prefix") {
      if (t === last && query.partialLast) {
        lastIsUnfinished = true;
        wordCost += COST_PREFIX_LAST_WORD;
        if (GENERIC_WORDS.has(found.word)) wordCost += COST_GENERIC_COMPLETION;
      } else {
        wordCost += COST_PREFIX_WORD;
      }
    } else if (found.kind === "compound") {
      wordCost += COST_COMPOUND_WORD;
    } else if (found.kind === "typo") {
      wordCost += COST_COMPOUND_WORD + COST_TYPO_WORD;
    }
    // An unfinished word or a typo is read as the food word it stands for
    // ("yog" is "yogurt", "cocunut" is "coconut"), so it can name the food
    // itself. A complete food word that only starts a longer one ("bread"
    // in "breadfruit") names its own food, not the longer one.
    const named = found.kind === "prefix" || found.kind === "typo" ? found.word : token;
    resolved.push(named);
    if (t === last) lastWord = named;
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
    exact: sameWords(index.nameWords, resolved),
    wordCost,
    inName,
    namesFood,
    namesHead,
    matchesBrand,
    matched,
    nameTokens,
    lastIsUnfinished,
    lastWord,
  };
}

/**
 * How well the query reads as the start of the name. Each reading is a way a
 * person says the name ("Yogurt, Greek, plain" reads "greek yogurt plain").
 */
function leadAlignment(
  index: FoodIndex,
  resolutions: Resolution[],
  nameTokens: number[],
): { score: number; inverted: boolean } {
  if (nameTokens.length === 0) return { score: 0, inverted: false };
  const reaches = (word: string | undefined, t: number) => {
    if (word === undefined) return false;
    const kind = resolutions[t].get(word);
    return kind !== undefined && kind !== "compound";
  };
  const k = nameTokens.length;
  let best = 0;
  for (let r = 0; r < index.readings.length; r += 1) {
    const reading = index.readings[r];
    if (reading.length >= k && nameTokens.every((t, i) => reaches(reading[i], t))) {
      // A reading after the first is a USDA name turned the way people say
      // it ("Yogurt, Greek" read as "greek yogurt").
      return { score: SCORE_LEAD_ORDERED, inverted: r > 0 };
    }
    // One whole word that is the food noun after one modifier ("cheese" in
    // "Cheddar cheese", "tuna" in "Light tuna") leads it just as well: a
    // single word cannot say which modifier comes first. An unfinished word
    // ("potat") is still typing the first word, so it never skips one.
    if (k === 1 && reading[1] === index.foodWord && resolutions[nameTokens[0]].get(reading[1]) === "exact") {
      return { score: SCORE_LEAD_ORDERED, inverted: false };
    }
    const window = reading.slice(0, k + 1);
    if (nameTokens.every((t) => window.some((word) => reaches(word, t)))) {
      best = Math.max(best, SCORE_LEAD_COVERED);
    } else if (reaches(reading[0], nameTokens[0])) {
      best = Math.max(best, SCORE_LEAD_FIRST);
    }
  }
  return { score: best, inverted: false };
}

/** A cost as a negative score part, never -0. */
function cost(amount: number): number {
  return amount === 0 ? 0 : -amount;
}

/**
 * The words that narrow a record down without naming another food: the
 * flavour, the brand, the part of the food. Ignores generic prep words and
 * branded packaging noise ("4.47 ounce plastic bag").
 */
function extraDetailWords(index: FoodIndex, asked: Set<string>, matched: Set<string>): number {
  let extra = 0;
  for (const word of index.detailWords) {
    if (matched.has(word) || queryAsksFor(asked, word)) continue;
    if (GENERIC_WORDS.has(word) || USDA_BOILERPLATE_WORDS.has(word)) continue;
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
function extraHeadWords(index: FoodIndex, asked: Set<string>, matched: Set<string>): number {
  let extra = 0;
  for (const word of index.headWords) {
    if (matched.has(word) || queryAsksFor(asked, word)) continue;
    if (GENERIC_WORDS.has(word) || USDA_BOILERPLATE_WORDS.has(word)) continue;
    if (PACKAGING_WORDS.has(word)) continue;
    if (/^\d+$/.test(word)) continue;
    if (index.brandWords.has(word)) continue;
    if (index.hasTaxonomyCategoryHead && (USDA_CATEGORY_HEADS.has(word) || CATEGORY_HEAD_TAILS.has(word))) continue;
    extra += 1;
  }
  return extra;
}

/** Does the query name a flavour (or start one: "blueb")? */
const QUERY_FLAVOR = new WeakMap<ParsedQuery, boolean>();
function queryNamesFlavor(query: ParsedQuery): boolean {
  const cached = QUERY_FLAVOR.get(query);
  if (cached !== undefined) return cached;
  let found = false;
  for (const token of query.tokens) {
    if (FLAVOR_WORDS.has(token)) found = true;
    else if (token.length >= 3) {
      for (const flavor of FLAVOR_WORDS) if (flavor.startsWith(token)) found = true;
    }
    if (found) break;
  }
  QUERY_FLAVOR.set(query, found);
  return found;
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
): number {
  let delta = 0;

  // 1. Curated everyday staples (oats, oatmeal, eggs, banana, apple, bread,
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

  // 2. Where the record comes from. When the user didn't name a brand, a
  //    USDA reference record (Foundation, SR Legacy, Survey) is the canonical
  //    answer; one brand's product comes after it, a household national brand
  //    ahead of an obscure regional store brand, and crowd-sourced Open Food
  //    Facts labels after the official records.
  if (!match.matchesBrand) {
    if (food.custom) {
      delta += SCORE_CUSTOM_PRIOR;
    } else if (!index.hasBrand) {
      delta += DATASET_PRIOR[food.dataset ?? "sr-legacy"] ?? 0;
      if (food.dataset !== "openfoodfacts" && index.nutrientCount >= 18) delta += SCORE_NUTRIENT_PROFILE;
    } else {
      if (food.dataset === "openfoodfacts") delta += DATASET_PRIOR.openfoodfacts;
      if (index.isPopularBrand) delta += SCORE_POPULAR_BRAND;
      else if (index.isRegionalStoreBrand) delta -= COST_REGIONAL_BRAND;
      else delta -= COST_OTHER_BRAND;
    }
  } else {
    // Explicit brand search: reward exact brand match!
    delta += SCORE_ASKED_BRAND;
  }

  // How common the food family is (chicken over chickpeas for "chick").
  delta += familyPrior(index.identityNoun);

  // 3. Strongly demote unasked byproducts, industrial/dried forms, processed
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

  for (const word of index.tokenList) {
    if (match.matched.has(word) || queryAsksFor(asked, word)) continue;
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

  // 4. Mild boost for canonical everyday preparations (brewed coffee, cooked/
  //    roasted/grilled meats, Atlantic salmon, ripe raw produce, plain yogurt).
  if (match.namesFood && canonicalHits > 0) {
    delta += Math.min(18, canonicalHits * 8);
  }

  // 5. Penalize noisy duplicate-word titles (e.g. "Clearly Organic Organic ...").
  for (let i = 1; i < index.nameWords.length; i += 1) {
    if (index.nameWords[i] === index.nameWords[i - 1]) {
      delta -= 14;
      break;
    }
  }

  return delta;
}

/**
 * The person's own history for one food: how often it is in the diary and
 * whether it is starred. Capped, so it decides between equally good matches
 * without lifting a weak match over a strong one.
 */
function historyScore(food: Food, options?: SearchRankingOptions): number {
  let score = 0;
  const logCount = options?.frequency?.get(food.id) ?? 0;
  if (logCount > 0) score += Math.min(HISTORY_FREQUENCY_MAX, Math.round(Math.log2(logCount + 1) * 24));
  if (options?.favourites?.has(food.id)) score += SCORE_FAVOURITE;
  return Math.min(HISTORY_MAX, score);
}

/** Each part of one food's score, for tests and for tracing a ranking. */
export interface ScoreBreakdown {
  total: number;
  match: "exact" | "phrase" | "scattered" | "elsewhere" | "ratio";
  matchPoints: number;
  wordCost: number;
  identity: number;
  lead: number;
  extraWords: number;
  flavor: number;
  plain: number;
  length: number;
  intent: number;
  history: number;
  ratio: number;
  own: number;
  oil: number;
}

/**
 * Score one food against a parsed query and say where each point came from,
 * or return null when the food does not match. Higher is better.
 */
export function explainScore(
  food: Food,
  query: ParsedQuery,
  options?: SearchRankingOptions,
): ScoreBreakdown | null {
  const index = indexOf(food);
  const parts: ScoreBreakdown = {
    total: 0,
    match: "ratio",
    matchPoints: 0,
    wordCost: 0,
    identity: 0,
    lead: 0,
    extraWords: 0,
    flavor: 0,
    plain: 0,
    length: 0,
    intent: 0,
    history: 0,
    ratio: 0,
    own: 0,
    oil: 0,
  };

  let resolutions: Resolution[] = [];
  if (query.tokens.length === 0) {
    // Nothing but a ratio: only an exact ratio match counts.
    if (query.ratio.lean === undefined) return null;
    if (index.ratio.lean !== query.ratio.lean) return null;
  } else {
    resolutions = resolveQuery(query);
    for (const resolution of resolutions) {
      if (!reachesAny(index.tokenList, resolution)) return null;
    }
  }

  let score = 100;

  if (query.tokens.length > 0) {
    const match = matchName(index, query, resolutions);
    if (!match) return null;
    const asked = new Set(query.tokens);

    parts.match = match.exact ? "exact" : match.phrase ? "phrase" : match.complete ? "scattered" : "elsewhere";
    parts.matchPoints = match.exact
      ? SCORE_EXACT_NAME
      : match.phrase
        ? SCORE_PHRASE
        : match.complete
          ? SCORE_SCATTERED
          : SCORE_ELSEWHERE;
    parts.wordCost = cost(match.wordCost);

    const lead = match.complete ? leadAlignment(index, resolutions, match.nameTokens) : { score: 0, inverted: false };
    parts.lead = lead.score;
    // The query so far reads as the start of the name, and the rest of the
    // name's head simply has not been typed yet. Either the last word is a
    // modifier that is not a food on its own ("greek" for "Yogurt, Greek",
    // read "Greek yogurt"; "cheddar" for "Cheddar cheese"), or it is still
    // being typed in the name's own word order ("cott" for "Cottage cheese",
    // "chick" for "Chicken breast"). The rest of the head is then not an
    // unasked word, and the query is on its way to naming the food. A word
    // that is a food in its own right ("oatmeal", "cucumber") keeps meaning
    // that food, so "Bread, oatmeal" and "Pickles, cucumber" do not take it.
    const lastIsFood = match.lastWord !== undefined && FOOD_FAMILY_SIZE.has(match.lastWord);
    const typingTheName =
      lead.score === SCORE_LEAD_ORDERED &&
      (!lastIsFood || (match.lastIsUnfinished && !lead.inverted && match.namesHead));
    const namesFood = match.namesFood || typingTheName;
    const detailExtra = extraDetailWords(index, asked, match.matched);
    const headExtra = typingTheName ? 0 : extraHeadWords(index, asked, match.matched);

    // A record that IS the food the query named is the answer; a record
    // that adds unasked head modifiers ("Tofu yogurt", "Wild rice",
    // "Rose-apples") or has a completely different primary subject ("Bread,
    // oatmeal" for "oatmeal") is not the canonical answer.
    if (namesFood && detailExtra === 0 && headExtra === 0) {
      parts.identity = SCORE_DIRECT_HIT;
    } else if (namesFood && headExtra === 0) {
      parts.identity = Math.round(SCORE_DIRECT_HIT * 0.65);
    } else if (match.namesHead) {
      parts.identity = SCORE_PARTIAL_HIT;
    } else if (match.complete && !index.hasTaxonomyCategoryHead) {
      // Query matched only in detail words while the head names another food
      // (e.g. "Bread, oatmeal", "Pepper, banana", "Frankfurter, turkey").
      parts.identity = -COST_DIFFERENT_SUBJECT;
    }

    parts.extraWords = cost(
      Math.min(COST_EXTRA_WORDS_MAX, detailExtra * COST_EXTRA_WORD) + Math.min(72, headExtra * COST_EXTRA_HEAD_WORD),
    );

    // A flavour the query did not ask for makes a different food from the
    // plain one the query names ("Greek Yogurt, Blueberry" for "greek yog").
    let unaskedFlavors = 0;
    for (const word of index.flavorWords) {
      if (!match.matched.has(word) && !queryAsksFor(asked, word)) unaskedFlavors += 1;
    }
    parts.flavor = cost(Math.min(COST_UNASKED_FLAVOR_MAX, unaskedFlavors * COST_UNASKED_FLAVOR));
    if (index.isPlain && !queryNamesFlavor(query)) parts.plain = SCORE_PLAIN;

    // Shorter canonical names stay gently preferred without punishing USDA
    // branded packaging tails like "4.47 Ounce Plastic Bag".
    const longWords = Math.max(0, index.meaningfulNameWordsCount - match.inName);
    parts.length = cost(Math.min(COST_LONG_WORDS_MAX, longWords * COST_LONG_WORD));

    parts.intent = intentCommonalityScore(food, index, query, { ...match, namesFood }, asked, headExtra);
    parts.history = historyScore(food, options);

    score +=
      parts.matchPoints +
      parts.wordCost +
      parts.identity +
      parts.extraWords +
      parts.lead +
      parts.flavor +
      parts.plain +
      parts.length +
      parts.intent +
      parts.history;
  }

  if (query.ratio.lean !== undefined) {
    const own = index.ratio;
    let ratio = 0;
    if (own.lean === undefined) {
      ratio -= 40;
    } else if (own.lean === query.ratio.lean) {
      ratio += 1000;
    } else {
      ratio += Math.max(0, 500 - Math.abs(own.lean - query.ratio.lean) * 20);
    }
    if (query.ratio.fat !== undefined) {
      if (own.fat === query.ratio.fat) ratio += 200;
      else if (own.fat !== undefined) ratio -= 50;
    }
    parts.ratio = ratio;
    score += ratio;
  }

  // The user's own custom foods always lead the catalogue records they match.
  if (food.custom) {
    parts.own = SCORE_OWN_FOOD;
    score += SCORE_OWN_FOOD;
  }

  // Guard rail: whole-food matches ("Salmon") always lead derived oils
  // ("Fish oil, salmon") when the query didn't ask for oil.
  if (!query.normalized.includes("oil") && index.tokens.has("oil")) {
    parts.oil = -60;
    score -= 60;
  }

  parts.total = score;
  return parts;
}

/**
 * Score one food against a parsed query, or return null when it does not
 * match. Higher is better.
 *
 * Optimizes for user intent — sorting from most common / everyday canonical
 * answers to least common niche/derived products:
 *  - The query is read the way it is typed: the last word may be unfinished
 *    ("greek yog" names Greek yogurt), and a query that reads as the start
 *    of the name ("Yogurt, Greek" read as "Greek yogurt") ranks first.
 *  - Records that ARE the food the user named beat foods that merely contain it
 *    as an ingredient or flavor ("Oatmeal, cooked with water" beats "Bread,
 *    oatmeal"; "Beef, top sirloin, steak" beats "CRACKER BARREL, steak fries";
 *    "Beverages, coffee, brewed" beats "SILK Coffee, soymilk").
 *  - A flavour the query did not ask for, a brand the query did not name and
 *    unasked byproducts, dried/powdered forms, processed meats, babyfood, and
 *    obscure regional store brands sink below plain everyday reference foods.
 *  - Foods the user logs or starred rise among equally good matches, within
 *    a cap; explicit lean/fat ratios and explicit brand queries win when asked.
 */
export function scoreFood(
  food: Food,
  query: ParsedQuery,
  options?: SearchRankingOptions,
): number | null {
  return explainScore(food, query, options)?.total ?? null;
}

/**
 * Foods the add-food search offers for a query and a tab.
 *
 * A blank query lists the tab as it stands (with frequently logged foods gently
 * surfaced first when `options.frequency` is supplied). A query matches in any
 * word order, ranking from most common / intended everyday foods to least
 * common niche/derived products. Ties keep the order of the list passed in.
 */
/**
 * The candidates a blank query lists, in their resting order: Mike's curated
 * picks first, then the person's custom foods. Custom foods are never pinned
 * above the picks; `filterFoods` then lifts whatever is logged most often,
 * custom or not, to the top (build 158 phone test).
 */
export function blankQueryPool(custom: readonly Food[], curated: readonly Food[]): Food[] {
  const curatedIds = new Set(curated.map((food) => food.id));
  return [...curated, ...custom.filter((food) => !curatedIds.has(food.id))];
}

/** One pass per diary change. Keep a small lifetime contribution while recent
 * logs count much more. Future timestamps (clock skew) count as today. */
export function searchHistory(entries: readonly { foodId: string; addedAt: number }[], now = Date.now()) {
  const frequency = new Map<string, number>();
  const history = new Map<string, number>();
  for (const { foodId, addedAt } of entries) {
    const ageDays = Number.isFinite(addedAt) ? Math.max(0, now - addedAt) / 86_400_000 : Infinity;
    frequency.set(foodId, (frequency.get(foodId) ?? 0) + 1);
    history.set(foodId, (history.get(foodId) ?? 0) + 0.2 + 0.8 * 2 ** (-ageDays / 21));
  }
  return { frequency, history };
}

function shortMatch({ normalizedName, normalizedBrand }: FoodIndex, needle: string): boolean {
  return normalizedName.startsWith(needle) || normalizedName.includes(" " + needle)
    || normalizedBrand.startsWith(needle) || normalizedBrand.includes(" " + needle);
}

/** A strong diary match beats a generic hit. A typo or compound should not
 * displace a real word/prefix, even when logged every day. */
function promoteHistory(matches: Food[], parsed: ParsedQuery, options?: SearchRankingOptions): Food[] {
  const weights = options?.history ?? options?.frequency;
  if (!options?.frequencyFirst || !weights?.size) return matches;
  const resolutions = resolveQuery(parsed);
  const direct = (food: Food) => {
    const index = indexOf(food);
    return (parsed.ratio.lean === undefined || parsed.ratio.lean === index.ratio.lean)
      && resolutions.every(resolution => index.tokenList.some(word => {
        const kind = resolution.get(word);
        return kind === "exact" || kind === "prefix";
      }));
  };
  const strong: Food[] = [];
  const weak: Food[] = [];
  const rest: Food[] = [];
  for (const food of matches) {
    if (!weights.get(food.id)) rest.push(food);
    else (direct(food) ? strong : weak).push(food);
  }
  // Sort only the user's matches. Relevance and learned picks break ties.
  const compare = (a: Food, b: Food) => weights.get(b.id)! - weights.get(a.id)!;
  strong.sort(compare);
  if (!weak.length) return [...strong, ...rest];
  // Even a fuzzy history hit can lead when the whole query is misspelled.
  const directRest: Food[] = [];
  const fuzzyRest: Food[] = [];
  for (const food of rest) (direct(food) ? directRest : fuzzyRest).push(food);
  return [...strong, ...directRest, ...weak.sort(compare), ...fuzzyRest];
}

export function filterFoods(
  foods: Food[],
  query: string,
  tab: FoodSearchTab,
  options?: SearchRankingOptions,
): Food[] {
  const trimmed = query.trim();
  const inTab = tab === "meals"
    ? foods.filter((f) => f.customMeal)
    : tab === "my"
      ? foods.filter((f) => f.custom && !f.customMeal)
      : foods;
  if (!trimmed) {
    // Favorites keep the order they were starred in, newest first.
    if (tab === "favorites") return inTab;
    const weights = options?.history ?? options?.frequency;
    if (!weights?.size) return inTab;
    return [...inTab].sort((a, b) => (weights.get(b.id) ?? 0) - (weights.get(a.id) ?? 0));
  }
  const parsed = parseQuery(trimmed);

  // A query too short to carry a word (one letter, or only filler words)
  // falls back to a plain reading of the name.
  if (parsed.normalized.length < 2 || (parsed.tokens.length === 0 && parsed.ratio.lean === undefined)) {
    const needle = parsed.normalized;
    if (!needle) return inTab;
    return promoteHistory(inTab.filter((food) => shortMatch(indexOf(food), needle)), parsed, options);
  }

  // Index every food first, so the query's words are resolved against a
  // vocabulary that already holds every word of this list.
  for (const food of inTab) indexOf(food);

  const scored: { food: Food; score: number }[] = [];
  for (const food of inTab) {
    let score = options?.scores?.get(food);
    if (score === undefined) {
      score = scoreFood(food, parsed, options);
      options?.scores?.set(food, score);
    }
    if (score !== null) scored.push({ food, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return promoteHistory(rankWithLearning(scored, trimmed, options), parsed, options);
}

/**
 * The foods a query matches, unranked and in the order given: exactly the set
 * `filterFoods` would keep on the All tab, without the cost of scoring every
 * one. Ranking (and merging in online results) then only works on these.
 */
export function matchFoods(foods: Food[], query: string): Food[] {
  const trimmed = query.trim();
  if (!trimmed) return foods;
  const parsed = parseQuery(trimmed);
  if (parsed.normalized.length < 2 || (parsed.tokens.length === 0 && parsed.ratio.lean === undefined)) {
    const needle = parsed.normalized;
    if (!needle) return foods;
    const initials = catalogIndexes.get(foods)?.initials;
    if (initials && needle.length === 1) return initials.get(needle) ?? [];
    return foods.filter((food) => shortMatch(indexOf(food), needle));
  }
  const postings = catalogIndexes.get(foods)?.postings;
  if (!postings) for (const food of foods) indexOf(food);
  if (parsed.tokens.length === 0) return foods.filter((food) => indexOf(food).ratio.lean === parsed.ratio.lean);
  const resolutions = resolveQuery(parsed);
  // Start with the rarest query word. Preserve catalogue order for score ties.
  let candidates = foods;
  if (postings) {
    let smallest: number[] | undefined;
    for (const resolution of resolutions) {
      const ids: number[] = [];
      for (const word of resolution.keys()) {
        const bucket = postings.get(word);
        if (bucket) ids.push(...bucket);
        if (smallest && ids.length >= smallest.length) break;
      }
      if (!ids.length) return [];
      if (!smallest || ids.length < smallest.length) smallest = ids;
    }
    if (smallest) candidates = [...new Set(smallest)].sort((a, b) => a - b).map(i => foods[i]);
  }
  return candidates.filter((food) => {
    const index = indexOf(food);
    return resolutions.every((resolution) => reachesAny(index.tokenList, resolution))
      && matchName(index, parsed, resolutions) !== null;
  });
}

// Only warm immutable catalogue arrays. Never publish a partially built index.
const catalogIndexes = new WeakMap<readonly Food[], {
  postings: Map<string, number[]>;
  initials: Map<string, Food[]>;
}>();

/** Small embedded lists are cheap to search directly. */
export function canSearchImmediately(foods: readonly Food[]): boolean {
  return foods.length <= 150 || catalogIndexes.has(foods);
}

/**
 * Build the search index for these foods before the first query, in short
 * slices that yield to the page between them. The first keystroke after the
 * catalogue loads used to pay for indexing every food at once (about 100 ms on
 * a laptop for the ~8,300 catalogue foods, several times that on a phone); once
 * warmed it only scores. Already-indexed foods cost one map lookup, so calling
 * this again, or typing while it runs, is safe. Resolves when done or aborted.
 */
export async function warmSearchIndex(
  foods: readonly Food[],
  options: { signal?: AbortSignal; sliceMs?: number; yieldTo?: () => Promise<void> } = {},
): Promise<number> {
  if (catalogIndexes.has(foods)) return 0;
  const postings = new Map<string, number[]>();
  const initials = new Map<string, Food[]>();
  const sliceMs = options.sliceMs ?? 5;
  const pause = options.yieldTo ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  let indexed = 0;
  let sliceStart = now();
  for (const [i, food] of foods.entries()) {
    if (options.signal?.aborted) return indexed;
    if (!INDEX_CACHE.has(food)) indexed += 1;
    const index = indexOf(food);
    for (const word of (index.normalizedName + " " + index.normalizedBrand).split(" ")) {
      if (!word) continue;
      const bucket = initials.get(word[0]);
      if (!bucket) initials.set(word[0], [food]);
      else if (bucket[bucket.length - 1] !== food) bucket.push(food);
    }
    for (const word of index.tokenList) {
      const bucket = postings.get(word);
      if (bucket) bucket.push(i);
      else postings.set(word, [i]);
    }
    if (now() - sliceStart >= sliceMs) {
      await pause();
      sliceStart = now();
    }
  }
  // Sort the vocabulary now too, so the first query only looks words up.
  if (!options.signal?.aborted) {
    catalogIndexes.set(foods, { postings, initials });
    FOOD_WORDS_CACHE.set(foods, new Set(postings.keys()));
    refreshVocabularyViews();
  }
  return indexed;
}

/** True when every one of these foods is already in the search index (tests and diagnostics). */
export function isSearchIndexWarm(foods: readonly Food[]): boolean {
  return foods.every((food) => INDEX_CACHE.has(food));
}

/**
 * The query names the food exactly: the same complete words as its name, or
 * as its brand and name, in any order. "ground beef" is exactly "Beef,
 * ground"; "guac" (still being typed) is not "Guacamole", and "93 lean" is
 * not "Beef, ground, 93% lean meat / 7% fat, raw".
 */
export function isExactNameMatch(food: Food, query: string): boolean {
  return exactNameMatcher(query)(food);
}

function exactNameMatcher(query: string): (food: Food) => boolean {
  const wanted = tokenize(query).sort();
  if (wanted.length === 0) return () => false;
  const key = wanted.join(" ");
  const same = (words: readonly string[]) => words.length === wanted.length && [...words].sort().join(" ") === key;
  return (food) => {
    const index = indexOf(food);
    if (same(index.nameWords)) return true;
    if (!food.brand || index.nameWords.length >= wanted.length) return false;
    return same([...tokenize(food.brand), ...index.nameWords]);
  };
}

/** A matched food that what the user taught the search moves. */
interface Lift {
  /** Place in the ranking without anything learned. */
  baseIndex: number;
  /** The score with the learned lift. */
  key: number;
  /** Recency weight when the food is "usual" for this query. */
  usual?: number;
}

/**
 * Apply what the user taught the search to matches already sorted by score:
 *  1. a food picked for this query (or one it extends or completes) is lifted
 *     by LEARNED_BOOST_PER_PICK per recency-weighted pick, up to the cap;
 *  2. a "usual" food moves to the front, strongest first;
 *  3. no learned food ever moves above an exact name match that ranked above
 *     it without the learning: it waits right below that match instead.
 * Everything else keeps its order. Only the few learned foods are sorted;
 * they are merged into the scored list, which is already in order.
 */
function rankWithLearning(
  scored: readonly { food: Food; score: number }[],
  query: string,
  options?: SearchRankingOptions,
): Food[] {
  const usual = options?.usual;
  const learnedWeights = options?.learned;
  const unchanged = () => scored.map((entry) => entry.food);
  if (!usual?.size && !learnedWeights?.size) return unchanged();

  const lifts: Lift[] = [];
  for (let i = 0; i < scored.length; i += 1) {
    const id = scored[i].food.id;
    const weight = learnedWeights?.get(id) ?? 0;
    const usualWeight = usual?.get(id) ?? 0;
    if (weight <= 0 && usualWeight <= 0) continue;
    const lift = weight > 0 ? Math.min(LEARNED_BOOST_MAX, Math.round(weight * LEARNED_BOOST_PER_PICK)) : 0;
    lifts.push({ baseIndex: i, key: scored[i].score + lift, ...(usualWeight > 0 ? { usual: usualWeight } : {}) });
  }
  if (lifts.length === 0) return unchanged();

  // The order the learning asks for, as places in `scored`: usual foods
  // first, then the lifted foods merged into the rest by score.
  const front = lifts
    .filter((lift) => lift.usual !== undefined)
    .sort((a, b) => (b.usual ?? 0) - (a.usual ?? 0) || a.baseIndex - b.baseIndex);
  const rising = lifts
    .filter((lift) => lift.usual === undefined)
    .sort((a, b) => b.key - a.key || a.baseIndex - b.baseIndex);
  const moved = new Set(lifts.map((lift) => lift.baseIndex));
  const order: number[] = front.map((lift) => lift.baseIndex);
  let next = 0;
  for (let i = 0; i < scored.length; i += 1) {
    if (moved.has(i)) continue;
    const score = scored[i].score;
    while (next < rising.length && (rising[next].key > score || (rising[next].key === score && rising[next].baseIndex < i))) {
      order.push(rising[next].baseIndex);
      next += 1;
    }
    order.push(i);
  }
  for (; next < rising.length; next += 1) order.push(rising[next].baseIndex);

  // The guard. Only a food ranked above the lowest learned food can hold one back.
  const lowest = Math.max(...lifts.map((lift) => lift.baseIndex));
  const isExact = exactNameMatcher(query);
  const exact: number[] = [];
  for (let i = 0; i < lowest; i += 1) if (isExact(scored[i].food)) exact.push(i);
  if (exact.length === 0) return order.map((i) => scored[i].food);

  const blocks = new Map<number, number[]>();
  const blockersLeft = new Map<number, number>();
  for (const lift of lifts) {
    for (const match of exact) {
      if (match >= lift.baseIndex) break;
      blocks.set(match, [...(blocks.get(match) ?? []), lift.baseIndex]);
      blockersLeft.set(lift.baseIndex, (blockersLeft.get(lift.baseIndex) ?? 0) + 1);
    }
  }
  const out: Food[] = [];
  const held: number[] = [];
  const released = (i: number) => blockersLeft.get(i) === 0;
  const emit = (i: number) => {
    out.push(scored[i].food);
    const freed = blocks.get(i);
    if (!freed) return;
    for (const food of freed) blockersLeft.set(food, (blockersLeft.get(food) ?? 1) - 1);
    for (let waiting = held.findIndex(released); waiting !== -1; waiting = held.findIndex(released)) {
      emit(held.splice(waiting, 1)[0]);
    }
  };
  for (const i of order) {
    if ((blockersLeft.get(i) ?? 0) > 0) held.push(i);
    else emit(i);
  }
  return out;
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

/** Brands of one word ("Chobani", "Quaker", "Silk"). A USDA name that
 *  writes one in capitals is that brand's record. */
const SINGLE_WORD_BRANDS: ReadonlySet<string> = new Set(
  [...POPULAR_BRANDS, ...REGIONAL_STORE_BRANDS]
    .map((brand) => tokenize(brand))
    .filter((words) => words.length === 1)
    .map(([word]) => word),
);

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
