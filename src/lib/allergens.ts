import type { ExclusionTag, Food } from "../data/foodTypes";
import { msg, t } from "../i18n";

/** Consumer-facing labels for every exclusion tag. Marked with msg() (not getters) because
 *  mikeChat.ts also reads them to build AI-bound text, which must stay English; screens show
 *  them through t() (matchingExclusionLabels does it here). */
export const EXCLUSION_LABELS: Record<ExclusionTag, string> = {
  dairy: msg("Dairy"),
  eggs: msg("Eggs"),
  fish: msg("Fish"),
  peanuts: msg("Peanuts"),
  treeNuts: msg("Tree nuts"),
  gluten: msg("Gluten"),
  meat: msg("Meat"),
};

/* ────────────────────────────────────────────────────────────────────────────
 * ONE unified, fail-closed allergen & diet detector.
 *
 * The same detector now serves every surface — bundled USDA foods, live
 * online recipes, Apple-Intelligence prose replies and curated recipe
 * seasonings — so the app can never give two different answers for the same
 * ingredient.
 *
 * Method (never a whole-line exemption):
 *   1. lowercase the text,
 *   2. strip the CATEGORY-SPECIFIC safe phrases (e.g. "coconut milk" is
 *      removed for the DAIRY test only),
 *   3. test that category's keyword list against what is left.
 *
 * Because the strip is category-specific, "Simmer with butter and coconut
 * milk" STILL fails the dairy test (the word "butter" survives the strip)
 * while "coconut yoghurt", "cream of tartar" and "almond milk" do not.
 * ──────────────────────────────────────────────────────────────────────────── */

/** Strip category-specific safe phrases before running that category's test. */
function stripSafe(text: string, safeRe: RegExp): string {
  return text.replace(safeRe, " ");
}

/* ── Keyword lists ────────────────────────────────────────────────────────── */

/* "mince" alone is NOT meat: "Mince Pies" and "Minced Garlic" are ordinary
 * words, so only the actual meat compounds are matched. */
const MEAT_RE =
  /\b(meat|meats|meatballs?|meatloaf|sausages?|hot[\s-]?dogs?|steaks?|ribs?|beef|pork|bacon|ham|salami|pepperoni|prosciutto|pancetta|chorizo|lamb|mutton|veal|venison|goat|chicken|turkey|duck|goose|poultry|bison|brisket|mincemeat|minced\s+(?:beef|pork|lamb|chicken|turkey|meat|veal)|ground\s+(?:beef|pork|turkey|chicken|lamb)|lard|suet|gelatin|gelatine|tallow|oxtail|tripe|kielbasa|andouille|pastrami|mortadella|bresaola|duck\s+fat|pork\s+belly|(?:chicken|beef|pork|bone)\s+(?:stock|broth))\b/i;

const FISH_RE =
  /\b(fish|salmon|tuna|cod|codfish|halibut|tilapia|trout|mackerel|sardines?|anchov(?:y|ies)|herring|haddock|bass|snapper|mahi|pollock|catfish|flounder|swordfish|monkfish|hake|plaice|pike|kippers?|shrimps?|prawns?|crabs?|lobsters?|clams?|mussels?|oysters?|scallops?|squid|calamari|octopus|crawfish|crayfish|langoustines?|bonito|dashi|caviar|surimi|sea\s+bream|bream|eel|whitebait|seafood|fish\s+sauce|oyster\s+sauce|worcestershire)\b/i;

const DAIRY_RE =
  /\b(milks?|creams?|butters?|ghee|cheeses?|cheddar|mozzarella|provolone|parmesan|swiss|feta|ricotta|gouda|brie|halloumi|paneer|cottage\s+cheese|cream\s+cheese|yoghurts?|yogurts?|kefir|whey|casein|caseinate|lactose|dairy|gelato|half[-\ ]and[-\ ]half|buttermilk|sour\s+cream|creme\s+fraiche|mascarpone|condensed\s+milk|evaporated\s+milk|ice\s+cream|custard|latte|cappuccino|milkshake|pesto)\b/i;

const EGG_RE =
  /\b(eggs?|egg\s+yolks?|egg\s+whites?|mayonnaise|mayo|aioli|meringues?|omelets?|omelettes?|frittatas?|quiche|albumin)\b/i;

const PEANUT_RE = /\b(peanuts?|peanut\s+butter|satay|groundnuts?)\b/i;

const TREE_NUT_RE =
  /\b(almonds?|walnuts?|cashews?|pecans?|pistachios?|hazelnuts?|filberts?|macadamias?|brazil\s+nuts?|pine\s+nuts?|chestnuts?|pralines?|marzipan|nutella|tree\s+nuts?|pesto)\b/i;

/* ── Gluten: TWO keyword lists + a clause-aware, fail-closed check ──────────
 *
 * A certified gluten-free product is still a cookie, a loaf, a roll and a
 * pasta. Treating the PRODUCT FORM as proof of gluten therefore false-positived
 * every "Gluten Free …" food in the catalogue. The fix keeps two clearly
 * separated lists:
 *
 *   1. GLUTEN_GRAIN_RE — words that ARE gluten (wheat, barley, rye, malt,
 *      seitan, soy sauce, teriyaki, the literal word "gluten", …). These fail
 *      closed ALWAYS, even inside a clause that claims to be gluten-free: a
 *      real gluten word is never a description of a certified product.
 *   2. GLUTEN_FORM_RE — generic baked/grain product FORMS (flour, bread,
 *      pasta, cookies, crackers, tortillas, …). A form word is only proof of
 *      gluten when its own clause does NOT claim to be gluten-free.
 *
 * The check itself is clause-aware (see `hasGluten`), so a "gluten-free"
 * claim in one clause can never excuse a wheat bread in the next one.
 * ────────────────────────────────────────────────────────────────────────── */

/** Words that ARE gluten. Always fail closed, even in a "gluten-free" clause. */
/* Unqualified wheat-only forms live here, NOT in GLUTEN_FORM_RE: a claim of
 * "gluten-free" can never excuse "all-purpose flour", "breadcrumbs", sourdough
 * and friends. GLUTEN_SAFE_RE still runs FIRST, so a properly qualified
 * "gluten-free all-purpose flour" / "gluten-free sourdough" is stripped away
 * before this list is consulted. */
const GLUTEN_GRAIN_RE =
  /\b(wheat|barley|rye|seitan|semolina|spelt|farro|kamut|triticale|bulgur|malted|malt|soy\s+sauce|teriyaki|egg\s+roll\s+wrappers?|gluten|all[\s-]?purpose\s+flours?|enriched\s+flours?|plain\s+flours?|strong\s+flours?|self[\s-]?rising\s+flours?|bread\s+flours?|cake\s+flours?|pastry\s+flours?|breadcrumbs?|panko|croutons?|couscous|sourdough|wheatena|farina|matzo|matzah|zwieback|rusks?)\b/i;

/** Generic baked/grain product forms. Gluten only when the clause makes no
 *  gluten-free claim of its own. */
const GLUTEN_FORM_RE =
  /\b(flours?|breads?|baguettes?|buns?|rolls?|toast|pastas?|spaghetti|penne|macaroni|fettuccine|linguine|tagliatelle|lasagnes?|lasagnas?|noodles?|ramen|udon|crackers?|tortillas?|pitas?|naans?|ciabatta|brioche|pastry|pastries|pie\s+crusts?|biscuits?|cookies?|shortbread|wafers?|cakes?|muffins?|pancakes?|waffles?|bagels?|croissants?|pretzels?|phyllo|filo|focaccia|chapati|roti|paratha|crumpets?|scones?|gnocchi|ravioli|tortellini|orzo|wontons?|dumplings?|doughnuts?|donuts?|brownies?|graham|breadsticks?|flatbreads?|cornbreads?|gingerbreads?|shortbreads?)\b/i;

/* ── Category-specific safe phrases (stripped before that category only) ──── */

const MEAT_SAFE_RE =
  /\b(meatless|meat[\s-]?free|plant[\s-]?based|vegan|vegetarian|imitation|impossible|beyond|tofu|soy|jackfruit|seitan|goat(?:'s|s)?\s+(?:cheese|milk|yogurt|yoghurt|butter|curd))\b/gi;

/* "seafood-free" and "shellfish-free" are clean negations of the FISH
 * category — they never hide a real fish ingredient. */
const FISH_SAFE_RE =
  /\b(goldfish\s+cracker|starfish|fish[\s-]?free|seafood[\s-]?free|shellfish[\s-]?free|vegan)\b/gi;

/* ORDER MATTERS: the multi-word dairy replacements come FIRST so
 * "dairy free ice cream" is consumed whole (the bare "dairy free" rule would
 * otherwise leave "ice cream" behind and false-positive). */
const DAIRY_SAFE_RE =
  /\bplant[\s-]?based\s+(?:sour\s+cream|cream\s+cheese|ice\s+cream|condensed\s+milk|milk|cream|yoghurt|yogurt|butter|cheese)\b|\b(?:coconut|almond|soy|soya|oat|rice|hemp|cashew|pea|flax|macadamia|hazelnut|plant(?:[\s-]?based)?|tofu)\s+(?:sour\s+cream|cream\s+cheese|ice\s+cream|whipped\s+cream|heavy\s+cream|condensed\s+milk|milk|cream|yoghurt|yogurt|butter|cheese)\b|\b(?:vegan|dairy[\s-]?free|non[\s-]?dairy|milk[\s-]?free|lactose[\s-]?free)\s+(?:ice\s+cream|sour\s+cream|cream\s+cheese|whipped\s+cream|cheese|butter|cream|milk|yogurt|yoghurt|pesto|custard|gelato|milkshake)\b|\b(?:coconut|almond|soy|soya|oat|rice|hemp|cashew|pea|flax|macadamia|hazelnut|plant)\s+(?:milk|cream|yoghurt|yogurt|butter)\b|\b(?:peanut|almond|cashew|sunflower|pumpkin|sesame|seed|apple|cocoa|shea)\s+butter\b|\bcream\s+of\s+tartar\b|\bcream\s+of\s+coconut\b|\bnut\s+butters?\b|\b(?:dairy[\s-]?free|non[\s-]?dairy|milk[\s-]?free|lactose[\s-]?free)\b|\bvegan\b|\bbutternut\b|\bbutterhead\b|\bbutter\s+beans?\b/gi;

const EGG_SAFE_RE = /\b(eggplants?|eggs?[\s-]?free|no\s+eggs?|vegan)\b/gi;

const PEANUT_SAFE_RE = /\b(peanuts?[\s-]?free)\b/gi;

/* "nut free pesto" must be consumed BEFORE the shorter "nut free" rule,
 * otherwise "pesto" survives and false-positives as a tree nut. */
const TREE_NUT_SAFE_RE =
  /\b(water\s+chestnuts?|nuts?[\s-]?free\s+pesto|tree[\s-]?nuts?[\s-]?free|nuts?[\s-]?free|nutmeg|coconut)\b/gi;

/* "gluten free" is only safe together with the food words it governs
 * ("gluten free almond flour", "gluten-free bread crumbs"). The safe-word
 * list is deliberately closed: an arbitrary following word ("with wheat",
 * "or bread") is NEVER eaten, so real gluten still fails closed.
 *
 * "wheat free" is safe on its own (it is a claim ABOUT the absence of
 * wheat), so "Schar, Gluten-Free, Wheat-Free, Classic White Bread" is never
 * read as a wheat product.
 *
 * "toast" as a cooking verb is handled by TOAST_VERB_RE below, applied to
 * each trimmed clause BEFORE this list: it needs a left anchor (clause start,
 * comma, or "to"/"then"/"next"/"now"/"finally") AND a cooking complement, so
 * only the verb is consumed and its object is left behind to be judged on its
 * own ("Toast tortillas" and "Toast the breadsticks" still fail closed, while
 * "Toast the slices and serve." is clean). "the toast"/"your toast" are
 * explicitly excluded from the complement lookahead, so "Toast the toast in a
 * skillet." can never eat the food. "corn tortillas" is a certified-safe
 * object: the verb is stripped, then the object is stripped by its own rule,
 * so "Toast corn tortillas" stays clean. Unanchored "toast for breakfast",
 * "Serve toast until golden" and "Dry toast" keep their food noun. */
const GLUTEN_SAFE_RE =
  /\bwheat[\s-]?free\b|\bgluten[\s-]?free(?:\s+(?:all[\s-]?purpose|almond|oat|rice|corn|chickpea|coconut|tapioca|cassava|potato|buckwheat|soy|tamari|whole[\s-]?grain|baking|pizza|pie|bread|pasta|cookie|cookies|cake|cakes|muffin|muffins|pancake|pancakes|waffle|waffles|pastry|pastries|cracker|crackers|tortilla|tortillas|noodle|noodles|pita|pitas|bun|buns|roll|rolls|bagel|bagels|panko|breadcrumb|breadcrumbs|crouton|croutons|flour|flours|dough|crust|crusts|sauce|biscuit|biscuits|oatmeal|oats|malt|malted|graham|breadstick|breadsticks|flatbread|flatbreads|cornbread|cornbreads|gingerbread|couscous|sourdough))*\b|\brice\s+cakes?\b|\bpuffed\s+rice\s+cakes?\b|\b(?:rice|glass|kelp|zucchini|buckwheat)\s+noodles?\b|\bsoba\s+100%\s+buckwheat\b|\bcorn\s+tortillas?\b|\b(?:almond|coconut|chickpea|oat|rice|corn|tapioca|cassava|potato|buckwheat|sorghum|quinoa|millet|amaranth|teff|arrowroot)\s+flours?\b|\b(?:spring|summer|rice[\s-]?paper)\s+rolls?\b|\bbuckwheat\b|\b(?:brazilian\s+cheese\s+bread|p[aã]o\s+de\s+queijo|colombian\s+cheese\s+bread|almoj[aá]banas?)\b/gi;

/** "toast" only as a cooking verb: a clause-start/comma/coordination left
 *  anchor plus a cooking complement right after the word. Applied per clause
 *  BEFORE GLUTEN_SAFE_RE so the bread noun always fails closed. */
const TOAST_VERB_RE =
  /(?:^|,\s*|\b(?:to|then|next|now|finally)\s+)(?:(?:lightly|gently|briefly|dry)[\s-]+)?toast(?=\s+(?:the\s+(?!toast\b)|your\s+(?!toast\b)|for\s+(?:(?:\d+(?:\s*[-–]\s*\d+)?|a\s+few|one|two|three|four|five|several)\s*(?:minutes?|mins?|seconds?|secs?|hours?|hrs?)|a\s+(?:minute|min|second|sec))\b|until\b|briefly\b|lightly\b|gently\b|slowly\b|over\s+(?:low|medium|high)\b|in\s+(?:a|an|the)\s+(?:dry\s+)?(?:pan|skillet|oven|pot|wok)\b|on\s+(?:low|medium|high)\b|them\b|it\b|well\b|evenly\b|seeds?\b|nuts?\b|almonds?\b|walnuts?\b|pecans?\b|cashews?\b|pine\s+nuts?\b|sesame\b|spices?\b|cumin\b|coriander\b|coconut\b|oats?\b|rice\b|quinoa\b|chips?\b|peanuts?\b|corn\s+tortillas?\b))/gi;

/**
 * Clause boundaries for the gluten check.
 *
 * A sentence, line, semicolon or colon always ends a clause, and so does ANY
 * coordination or verb clause ("and breadcrumbs", "made of all-purpose flour",
 * "contains gluten", "uses breadcrumbs"). The gluten-free claim in the first
 * half can therefore never excuse a real gluten form or grain in the second.
 */
const GLUTEN_CLAUSE_SPLIT_RE =
  /[.!?;:\n]+|\b(?:served\s+with|topped\s+with|paired\s+with|made\s+(?:with|of|from)|mix(?:ing)?\s+in|fold(?:ing)?\s+in|but|however|contains|containing|uses|using|add(?:ing)?|with|plus|and|or)\b/i;

/** A clause that explicitly claims to be gluten-free. */
const GLUTEN_FREE_CLAIM_RE = /\bgluten[\s-]?free\b/i;

const HONEY_RE = /\bhoney\b/i;
const HONEY_SAFE_RE = /\b(?:no|without|zero|free\s+from)\s+honey\b|\bhoney[\s-]?free\b|\bhoney[\s-]?less\b/gi;

/* ────────────────────────────────────────────────────────────────────────────
 * Public, shared API
 * ──────────────────────────────────────────────────────────────────────────── */

/** Canonical order of every exclusion tag, so every surface lists the same
 *  badges in the same order. */
const EXCLUSION_TAG_ORDER: readonly ExclusionTag[] = [
  "dairy", "eggs", "fish", "peanuts", "treeNuts", "gluten", "meat",
];

/**
 * Whether a passage contains gluten — clause-aware and fail-closed.
 *
 * The passage is split into independent clauses (sentence/line/semicolon/colon
 * boundaries and additive contrasts such as "with wheat bread"). Every clause
 * is then judged on its own:
 *
 *   1. the safe-word list is stripped ("gluten-free", "wheat-free", "rice
 *      flour", "buckwheat", …),
 *   2. a real gluten word (wheat, barley, rye, malt, soy sauce, the literal
 *      word "gluten", …) ALWAYS means gluten — even inside a "gluten-free"
 *      clause, because a certified product never carries one,
 *   3. a generic product form (flour, bread, pasta, cookies, …) means gluten
 *      only when the clause itself makes no gluten-free claim.
 *
 * So "Gluten Free Chocolate Chip Cookies" is clean, while "gluten-free
 * pasta with wheat bread", "gluten-free pasta with breadcrumbs" and "Try
 * gluten-free oats. Then toast sourdough bread." all fail closed.
 */
export function hasGluten(raw: string): boolean {
  if (!raw) return false;
  const lower = raw.toLowerCase();
  for (const clause of lower.split(GLUTEN_CLAUSE_SPLIT_RE)) {
    const text = clause.trim();
    if (!text) continue;
    const cleaned = stripSafe(text.replace(TOAST_VERB_RE, " "), GLUTEN_SAFE_RE);
    // A real gluten word is never part of a certified gluten-free product.
    if (GLUTEN_GRAIN_RE.test(cleaned)) return true;
    // Any clause that claims gluten-free is exempt from the generic FORM test.
    // "contains gluten" never survives this far — the grain test above already
    // caught it, and the new clause split isolates it from the claim anyway.
    if (GLUTEN_FREE_CLAIM_RE.test(text)) continue;
    // A generic product form only counts when nothing claims to be gluten-free.
    if (GLUTEN_FORM_RE.test(cleaned)) return true;
  }
  return false;
}

/**
 * Whether a passage names an EXPLICIT gluten grain (wheat, sourdough,
 * all-purpose flour, breadcrumbs, …), independent of any gluten-free claim.
 *
 * Used by the online-recipe filter to tell a real grain in a title ("Wheat
 * Bread", "Sourdough Bread") apart from a generic form word ("Cheese Bread")
 * that a naturally gluten-free starch-backed recipe may legitimately use.
 */
export function hasExplicitGlutenGrain(raw: string): boolean {
  if (!raw) return false;
  const lower = raw.toLowerCase();
  for (const clause of lower.split(GLUTEN_CLAUSE_SPLIT_RE)) {
    const text = clause.trim();
    if (!text) continue;
    if (GLUTEN_GRAIN_RE.test(stripSafe(text.replace(TOAST_VERB_RE, " "), GLUTEN_SAFE_RE))) return true;
  }
  return false;
}

/**
 * Infer every dietary/allergen tag implied by a free-text passage.
 *
 * Used for bundled USDA food names & ingredient strings, live online recipe
 * titles & ingredients, Apple-Intelligence prose replies and curated recipe
 * seasonings — one detector, one answer, always fail-closed.
 */
export function inferTextExclusionTags(text: string): ExclusionTag[] {
  const raw = text.toLowerCase();
  const tags: ExclusionTag[] = [];

  if (DAIRY_RE.test(stripSafe(raw, DAIRY_SAFE_RE))) tags.push("dairy");
  if (EGG_RE.test(stripSafe(raw, EGG_SAFE_RE))) tags.push("eggs");
  if (FISH_RE.test(stripSafe(raw, FISH_SAFE_RE))) tags.push("fish");
  if (PEANUT_RE.test(stripSafe(raw, PEANUT_SAFE_RE))) tags.push("peanuts");
  if (TREE_NUT_RE.test(stripSafe(raw, TREE_NUT_SAFE_RE))) tags.push("treeNuts");
  if (hasGluten(raw)) tags.push("gluten");
  if (MEAT_RE.test(stripSafe(raw, MEAT_SAFE_RE))) tags.push("meat");

  return tags;
}

/**
 * Whether a passage mentions honey. Honey is not an allergen tag, but it is
 * never vegan, so the vegan filter needs it.
 */
export function containsHoney(text: string): boolean {
  return HONEY_RE.test(text.toLowerCase().replace(HONEY_SAFE_RE, " "));
}

/**
 * Conservatively infer dietary/allergen tags from a food's name and optional
 * brand/qualifier/ingredients string. Used both on live online results and
 * as a safety net for bundled USDA SR Legacy items that omit allergen tags
 * (e.g. "Candies, milk chocolate", "Crackers, milk", "Milk and cereal bar").
 *
 * The name and the extra text are screened SEPARATELY and their tags are
 * unioned: a "Gluten-Free Cookies" name never excuses a "contains wheat"
 * ingredient list, and a plain "Cookies, gluten-free" name with a safe
 * ingredient list is never tagged.
 */
export function inferFoodExclusionTags(
  name: string,
  extra?: string | null,
): ExclusionTag[] {
  const tags = new Set<ExclusionTag>();
  for (const part of [name, extra ?? ""]) {
    if (typeof part !== "string" || !part.trim()) continue;
    for (const tag of inferTextExclusionTags(part)) tags.add(tag);
  }
  return EXCLUSION_TAG_ORDER.filter((tag) => tags.has(tag));
}

/** Effective exclusion tags for any Food: union of its explicit catalogue tags
 *  and conservative name/qualifier/brand/ingredient detection so allergen
 *  badges never miss obvious foods like "Candies, milk chocolate" or
 *  "Crackers, milk".
 *
 *  Every field is screened on its own so a "Gluten Free" product name can
 *  never swallow the gluten hiding in its own ingredient list. */
export function effectiveExclusionTags(food: Food): ExclusionTag[] {
  const combined = new Set<ExclusionTag>(food.tags ?? []);
  for (const part of [food.name, food.qualifier, food.brand, food.ingredients]) {
    if (typeof part !== "string" || !part.trim()) continue;
    for (const tag of inferTextExclusionTags(part)) combined.add(tag);
  }
  return Array.from(combined);
}

/** Return the user's active exclusions matched by this food (tag IDs). */
export function matchingExclusionTags(food: Food, exclusions: readonly ExclusionTag[]): ExclusionTag[] {
  if (exclusions.length === 0) return [];
  const tags = effectiveExclusionTags(food);
  return tags.filter((tag) => exclusions.includes(tag));
}

/** Return consumer-readable exclusion labels matched by this food ("Dairy", "Tree nuts", …). */
export function matchingExclusionLabels(food: Food, exclusions: readonly ExclusionTag[]): string[] {
  return matchingExclusionTags(food, exclusions).map((tag) => {
    const label = EXCLUSION_LABELS[tag] as string | undefined;
    return label === undefined ? tag : t(label);
  });
}
