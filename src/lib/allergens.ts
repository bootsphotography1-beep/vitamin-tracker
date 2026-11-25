import type { ExclusionTag, Food } from "../data/foodTypes";

/** Consumer-facing labels for every exclusion tag. */
export const EXCLUSION_LABELS: Record<ExclusionTag, string> = {
  dairy: "Dairy",
  eggs: "Eggs",
  fish: "Fish",
  peanuts: "Peanuts",
  treeNuts: "Tree nuts",
  gluten: "Gluten",
  meat: "Meat",
};

const PLANT_MILK_OR_SAFE_DAIRY_RE =
  /\b(oat|almond|soy|soya|coconut|rice|hemp|cashew|pea|flax|macadamia|plant|hazelnut)\s+(milk|yogurt|cheese|cream|creamer|butter)\b|\b(peanut|almond|cashew|sunflower|pumpkin|sesame|seed|apple|cocoa|shea)\s+butter\b|\b(butternut|butterhead|butter\s*bean|cream\s+of\s+tartar|dairy[- ]free|non[- ]dairy|milk[- ]free|vegan)\b/gi;

const DAIRY_RE =
  /\b(milk|cheese|cheddar|mozzarella|parmesan|provolone|swiss|feta|gouda|brie|ricotta|cottage\s+cheese|cream\s+cheese|yogurt|yoghurt|butter|buttermilk|cream|half[- ]and[- ]half|whey|casein|caseinate|lactose|dairy|ghee|kefir|custard|ice\s+cream|gelato|latte|cappuccino|milkshake|sour\s+cream)\b/i;

const EGG_SAFE_RE = /\b(eggplant|egg[- ]free|no\s+egg|vegan)\b/gi;
const EGG_RE = /\b(egg|eggs|egg\s+white|egg\s+yolk|mayonnaise|mayo|albumin|meringue|omelet|omelette|frittata|quiche)\b/i;

const FISH_SAFE_RE = /\b(goldfish\s+cracker|starfish|fish[- ]free|vegan)\b/gi;
const FISH_RE =
  /\b(salmon|tuna|cod|tilapia|trout|sardine|sardines|anchovy|anchovies|mackerel|halibut|haddock|pollock|herring|catfish|flounder|snapper|mahi|swordfish|shrimp|prawn|crab|lobster|clam|clams|oyster|oysters|scallop|scallops|mussel|mussels|squid|calamari|octopus|fish|seafood)\b/i;

const PEANUT_SAFE_RE = /\b(peanut[- ]free)\b/gi;
const PEANUT_RE = /\b(peanut|peanuts|peanut\s+butter)\b/i;

const TREE_NUT_SAFE_RE = /\b(nutmeg|water\s+chestnut|butternut|donut|doughnut|coconut|peanut|peanuts|nut[- ]free|tree[- ]nut[- ]free)\b/gi;
const TREE_NUT_RE =
  /\b(almond|almonds|walnut|walnuts|cashew|cashews|pecan|pecans|pistachio|pistachios|hazelnut|hazelnuts|filbert|macadamia|brazil\s+nut|pine\s+nut|pine\s+nuts|chestnut|chestnuts|praline|marzipan|nutella|tree\s+nut|tree\s+nuts)\b/i;

const GLUTEN_SAFE_RE = /\b(gluten[- ]free|wheat[- ]free|buckwheat)\b/gi;
const GLUTEN_RE =
  /\b(wheat|barley|rye|gluten|semolina|spelt|farro|kamut|triticale|couscous|seitan|bulgur|bread|pasta|spaghetti|macaroni|noodle|noodles|cracker|crackers|biscuit|biscuits|bagel|croissant|muffin|pancake|waffle|pretzel|flour\s+tortilla)\b/i;

const MEAT_SAFE_RE = /\b(meatless|plant[- ]based|vegan|vegetarian|imitation|impossible|beyond|tofu|soy|jackfruit)\b/gi;
const MEAT_RE =
  /\b(beef|pork|bacon|chicken|turkey|lamb|veal|ham|sausage|salami|pepperoni|prosciutto|bison|venison|duck|goose|meat|meatball|brisket|steak|ribs|poultry|gelatin)\b/i;

/** Strip explicit safe phrases before running conservative keyword checks so
 *  foods like "oat milk", "peanut butter", "butternut squash", or "eggplant"
 *  never trigger false-positive dairy/egg/tree-nut warnings. */
function stripSafe(text: string, safeRe: RegExp): string {
  return text.replace(safeRe, " ");
}

/** Conservatively infer dietary/allergen tags from a food's name and optional
 *  brand/qualifier/ingredients string. Used both on live online results and
 *  as a safety net for bundled USDA SR Legacy items that omit allergen tags
 *  (e.g. "Candies, milk chocolate", "Crackers, milk", "Milk and cereal bar"). */
export function inferFoodExclusionTags(
  name: string,
  extra?: string | null,
): ExclusionTag[] {
  const raw = `${name} ${extra ?? ""}`.toLowerCase();
  const tags = new Set<ExclusionTag>();

  if (DAIRY_RE.test(stripSafe(raw, PLANT_MILK_OR_SAFE_DAIRY_RE))) {
    tags.add("dairy");
  }
  if (EGG_RE.test(stripSafe(raw, EGG_SAFE_RE))) {
    tags.add("eggs");
  }
  if (FISH_RE.test(stripSafe(raw, FISH_SAFE_RE))) {
    tags.add("fish");
  }
  if (PEANUT_RE.test(stripSafe(raw, PEANUT_SAFE_RE))) {
    tags.add("peanuts");
  }
  if (TREE_NUT_RE.test(stripSafe(raw, TREE_NUT_SAFE_RE))) {
    tags.add("treeNuts");
  }
  if (GLUTEN_RE.test(stripSafe(raw, GLUTEN_SAFE_RE))) {
    tags.add("gluten");
  }
  if (MEAT_RE.test(stripSafe(raw, MEAT_SAFE_RE))) {
    tags.add("meat");
  }

  return Array.from(tags);
}

/** Effective exclusion tags for any Food: union of its explicit catalogue tags
 *  and conservative name/ingredient detection so allergen badges never miss
 *  obvious foods like "Candies, milk chocolate" or "Crackers, milk". */
export function effectiveExclusionTags(food: Food): ExclusionTag[] {
  const combined = new Set<ExclusionTag>(food.tags ?? []);
  const extra = [food.qualifier, food.brand, food.ingredients].filter(Boolean).join(" ");
  for (const inferred of inferFoodExclusionTags(food.name, extra)) {
    combined.add(inferred);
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
  return matchingExclusionTags(food, exclusions).map((tag) => EXCLUSION_LABELS[tag] ?? tag);
}
