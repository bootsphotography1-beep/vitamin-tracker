/** Hidden ingredients: the cooking fats, dressings and sauces a photo rarely
 *  shows but that carry a large share of a meal's calories.
 *
 *  Deterministic rules shared by the Worker, the app's portion-confirm card
 *  and the stress-test harness. Nothing here calls a model. */

export type HiddenKey =
  | "olive-oil"
  | "vegetable-oil"
  | "butter"
  | "ranch-dressing"
  | "vinaigrette"
  | "mayonnaise"
  | "pesto"
  | "peanut-sauce"
  | "teriyaki-sauce"
  | "sour-cream"
  | "cheese-sauce"
  | "gravy";

export interface HiddenIngredient {
  key: HiddenKey;
  /** Sentence-case label for the card. */
  label: string;
  /** USDA search phrase used for grounding. */
  usdaQuery: string;
  /** Default portion as said, and its grams. */
  portion: string;
  grams: number;
  /** Grams per household unit, for caption amounts. */
  gramsPer: { tbsp: number; tsp: number; cup: number };
  /** Words that mean this ingredient is already on the plate or in the note. */
  aliases: RegExp;
  family: "oil" | "butter" | "dressing" | "sauce";
}

export const HIDDEN_LIBRARY: Record<HiddenKey, HiddenIngredient> = {
  "olive-oil": { key: "olive-oil", label: "Olive oil", usdaQuery: "oil olive salad or cooking", portion: "1 tbsp", grams: 13.5,
    gramsPer: { tbsp: 13.5, tsp: 4.5, cup: 216 }, aliases: /\bolive\s+oil\b|\bevoo\b/i, family: "oil" },
  "vegetable-oil": { key: "vegetable-oil", label: "Cooking oil", usdaQuery: "oil canola", portion: "1 tbsp", grams: 14,
    gramsPer: { tbsp: 14, tsp: 4.7, cup: 218 }, aliases: /\b(?:vegetable|canola|sunflower|avocado|coconut|sesame|cooking)\s+oil\b|(?<!olive\s)\boil\b/i, family: "oil" },
  butter: { key: "butter", label: "Butter", usdaQuery: "butter salted", portion: "1 tsp", grams: 5,
    gramsPer: { tbsp: 14.2, tsp: 4.7, cup: 227 }, aliases: /\bbutter(?:ed)?\b|\bghee\b/i, family: "butter" },
  "ranch-dressing": { key: "ranch-dressing", label: "Ranch dressing", usdaQuery: "salad dressing ranch", portion: "2 tbsp", grams: 30,
    gramsPer: { tbsp: 15, tsp: 5, cup: 240 }, aliases: /\branch\b|\bcaesar\b|\bblue cheese dressing\b|\bcreamy dressing\b/i, family: "dressing" },
  vinaigrette: { key: "vinaigrette", label: "Vinaigrette", usdaQuery: "salad dressing italian", portion: "2 tbsp", grams: 30,
    gramsPer: { tbsp: 15, tsp: 5, cup: 240 }, aliases: /\bvinaigrette\b|\bitalian dressing\b|\bdressing\b/i, family: "dressing" },
  mayonnaise: { key: "mayonnaise", label: "Mayonnaise", usdaQuery: "mayonnaise regular", portion: "1 tbsp", grams: 14,
    gramsPer: { tbsp: 14, tsp: 4.6, cup: 220 }, aliases: /\bmayo(?:nnaise)?\b|\baioli\b/i, family: "sauce" },
  pesto: { key: "pesto", label: "Pesto", usdaQuery: "pesto sauce", portion: "2 tbsp", grams: 32,
    gramsPer: { tbsp: 16, tsp: 5.3, cup: 256 }, aliases: /\bpesto\b/i, family: "sauce" },
  "peanut-sauce": { key: "peanut-sauce", label: "Peanut sauce", usdaQuery: "peanut sauce", portion: "2 tbsp", grams: 36,
    gramsPer: { tbsp: 18, tsp: 6, cup: 288 }, aliases: /\bpeanut sauce\b|\bsatay\b/i, family: "sauce" },
  "teriyaki-sauce": { key: "teriyaki-sauce", label: "Teriyaki sauce", usdaQuery: "sauce teriyaki", portion: "2 tbsp", grams: 36,
    gramsPer: { tbsp: 18, tsp: 6, cup: 288 }, aliases: /\bteriyaki\b|\bstir[- ]fry sauce\b|\bsoy sauce\b/i, family: "sauce" },
  "sour-cream": { key: "sour-cream", label: "Sour cream", usdaQuery: "sour cream regular", portion: "2 tbsp", grams: 24,
    gramsPer: { tbsp: 12, tsp: 4, cup: 230 }, aliases: /\bsour cream\b|\bcrema\b/i, family: "sauce" },
  "cheese-sauce": { key: "cheese-sauce", label: "Cheese sauce", usdaQuery: "cheese sauce", portion: "1/4 cup", grams: 60,
    gramsPer: { tbsp: 15, tsp: 5, cup: 240 }, aliases: /\bcheese sauce\b|\bqueso\b|\bnacho cheese\b/i, family: "sauce" },
  gravy: { key: "gravy", label: "Gravy", usdaQuery: "gravy brown", portion: "1/4 cup", grams: 60,
    gramsPer: { tbsp: 15, tsp: 5, cup: 240 }, aliases: /\bgravy\b/i, family: "sauce" },
};

export interface HiddenSuggestion {
  key: HiddenKey;
  label: string;
  portion: string;
  grams: number;
  usdaQuery: string;
  /** Sentence-case reason shown as the card's prompt. */
  reason: string;
}

export interface CaptionIngredient {
  key: HiddenKey;
  label: string;
  grams: number;
  portion: string;
  usdaQuery: string;
}

interface Rule {
  when: RegExp;
  /** Checked against preparation only when set. */
  prep?: boolean;
  /** Skip when the whole plate matches: a sushi or soup plate hides no olive oil, a wok dish no butter. */
  notOnPlate?: RegExp;
  suggest: HiddenKey;
  reason: string;
}

/** Raw fish, sushi rolls and brothy soups: no cooking fat to ask about. */
const SUSHI_OR_SOUP = /\b(?:sushi|nigiri|sashimi|maki|poke|ceviche|tartare|crudo|pho|soup|broth|ramen|miso)\b|\b(?:tuna|salmon|crab|california|eel|shrimp|spicy|dragon|rainbow|volcano|crunch|tempura|philadelphia)\b[^|]*\broll\b/i;
/** Wok and noodle dishes: cooked in neutral oil with a sauce, rarely butter or olive oil. */
const WOK = /\b(?:stir[- ]?fr(?:y|ied)|wok|udon|yakisoba|soba|lo mein|chow mein|pad thai|pad see ew|drunken noodles|fried rice|noodles?)\b/i;
/** Fatty grilled meats: the fat is in the meat, not added. */
const FATTY_GRILL = /\b(?:pork belly|bulgogi|galbi|kalbi|samgyeopsal|korean bbq|brisket|pulled pork)\b/i;

const RULES: Rule[] = [
  { when: WOK, suggest: "vegetable-oil", notOnPlate: SUSHI_OR_SOUP, reason: "Cooked in oil? Restaurant stir-fries often use 1 to 2 tbsp." },
  { when: WOK, suggest: "teriyaki-sauce", notOnPlate: SUSHI_OR_SOUP, reason: "A sauce on the noodles or rice?" },
  { when: /\b(?:spicy|crunch|dragon|volcano|tempura|dynamite|baked)\b[^|]*\broll\b|\broll\b[^|]*\b(?:spicy|crunch)\b/i,
    suggest: "mayonnaise", reason: "Spicy mayo or a creamy sauce on the roll?" },
  { when: /\b(?:fried|pan[- ]?fried|sauteed|sautéed|stir[- ]?fried|seared|roasted|grilled|browned|scrambled)\b/i, prep: true,
    notOnPlate: new RegExp(`${SUSHI_OR_SOUP.source}|${WOK.source}|${FATTY_GRILL.source}`, "i"), suggest: "olive-oil", reason: "Cooked in oil?" },
  { when: /\b(?:fried|sauteed|sautéed|seared|scrambled|pan)\b/i, prep: true,
    notOnPlate: new RegExp(`${SUSHI_OR_SOUP.source}|${WOK.source}|${FATTY_GRILL.source}`, "i"), suggest: "butter", reason: "Or cooked in butter?" },
  { when: /\b(?:salad|greens|lettuce|spinach salad|slaw|kale)\b/i, notOnPlate: new RegExp(`${SUSHI_OR_SOUP.source}|${WOK.source}`, "i"),
    suggest: "vinaigrette", reason: "Any dressing on the salad?" },
  { when: /\b(?:salad|wings|veggie sticks|crudit)/i, notOnPlate: new RegExp(`${SUSHI_OR_SOUP.source}|${WOK.source}`, "i"),
    suggest: "ranch-dressing", reason: "Ranch or a creamy dressing?" },
  { when: /\b(?:pasta|spaghetti|penne|linguine|fettuccine)\b/i, suggest: "olive-oil", reason: "Oil or sauce on the pasta?" },
  { when: /\b(?:pasta|gnocchi)\b/i, suggest: "pesto", reason: "Pesto or a creamy sauce?" },
  { when: /\b(?:toast|bread|bagel|pancakes?|waffles?|baked potato|corn|roll|biscuit|english muffin)\b/i, notOnPlate: SUSHI_OR_SOUP,
    suggest: "butter", reason: "Butter on it?" },
  { when: /\b(?:steamed|boiled)\b.*\b(?:vegetables?|broccoli|green beans|carrots|peas)\b|\b(?:vegetables?|broccoli|green beans|carrots|peas)\b/i,
    notOnPlate: new RegExp(`${SUSHI_OR_SOUP.source}|${WOK.source}`, "i"), suggest: "butter", reason: "Butter or oil on the vegetables?" },
  { when: /\b(?:bowl|burrito|tacos?|quesadilla|nachos|fajitas?)\b/i, suggest: "sour-cream", reason: "Sour cream or crema?" },
  { when: /\b(?:nachos|fries|broccoli)\b/i, suggest: "cheese-sauce", reason: "Cheese sauce on top?" },
  { when: /\b(?:sandwich|burger|wrap|sub|blt|club)\b/i, suggest: "mayonnaise", reason: "Mayo or aioli?" },
  { when: /\b(?:stir[- ]?fry|rice bowl|poke|teriyaki|fried rice|bowl)\b/i, suggest: "teriyaki-sauce", reason: "A sauce on the bowl?" },
  { when: /\b(?:satay|pad thai|spring rolls?|noodle salad)\b/i, suggest: "peanut-sauce", reason: "Peanut sauce?" },
  { when: /\b(?:mashed potato|turkey|roast beef|biscuits)\b/i, suggest: "gravy", reason: "Gravy on it?" },
];

/** Desserts and fruit: no cooking-oil, butter or savory sauce questions (a fried banana or a chocolate
 *  spring roll is not asked about olive oil or peanut sauce). */
const SWEET = /\b(?:chocolate|dessert|cake|cheesecake|brownie|cookies?|ice cream|gelato|sorbet|churros?|mochi|pudding|pie|tart|donuts?|doughnuts?|bananas?|strawberr(?:y|ies)|fruit|crepes?|caramel|custard|flan|tiramisu|melon|watermelon|berries)\b/i;

const NO_FAT_NOTE = /\b(?:no|without|zero)\s+(?:oil|butter|fat|dressing|sauce)\b|\b(?:dry|air[- ]?fried|plain)\b/i;

const UNIT_PATTERN = "(tbsps?|tablespoons?|tbs|tsps?|teaspoons?|cups?|g|grams?|ml)";
const AMOUNT_PATTERN = "(\\d+(?:\\.\\d+)?|\\d+\\/\\d+|½|¼|a|an|one|two|three|half(?: a)?)";

function amountValue(raw: string): number {
  const text = raw.toLowerCase();
  if (text === "½" || text.startsWith("half")) return 0.5;
  if (text === "¼") return 0.25;
  if (text === "a" || text === "an" || text === "one") return 1;
  if (text === "two") return 2;
  if (text === "three") return 3;
  if (text.includes("/")) {
    const [top, bottom] = text.split("/").map(Number);
    return bottom ? top / bottom : 1;
  }
  return Number(text);
}

function gramsFor(ingredient: HiddenIngredient, amount: number, unit: string | undefined): number {
  const u = (unit ?? "").toLowerCase();
  if (!u) return ingredient.grams * amount;
  if (u.startsWith("g")) return amount;
  if (u === "ml") return amount * (ingredient.gramsPer.tbsp / 15);
  if (u.startsWith("tb") || u.startsWith("tablespoon")) return amount * ingredient.gramsPer.tbsp;
  if (u.startsWith("ts") || u.startsWith("teaspoon")) return amount * ingredient.gramsPer.tsp;
  if (u.startsWith("cup")) return amount * ingredient.gramsPer.cup;
  return ingredient.grams * amount;
}

function portionLabel(amount: number, unit: string | undefined, fallback: string): string {
  if (!unit) return fallback;
  const u = unit.toLowerCase();
  const short = u.startsWith("tb") || u.startsWith("tablespoon") ? "tbsp" : u.startsWith("ts") || u.startsWith("teaspoon") ? "tsp"
    : u.startsWith("cup") ? (amount === 1 ? "cup" : "cups") : u.startsWith("g") ? "g" : u;
  const shown = Number.isInteger(amount) ? String(amount) : amount === 0.5 ? "1/2" : amount === 0.25 ? "1/4" : amount.toFixed(1);
  return short === "g" ? `${shown} g` : `${shown} ${short}`;
}

/** Fats and sauces the person named in their note ("cooked in 1 tbsp olive oil"). */
export function parseCaptionIngredients(caption: string): CaptionIngredient[] {
  const out: CaptionIngredient[] = [];
  if (!caption) return out;
  const text = caption.toLowerCase();
  const order: HiddenKey[] = ["olive-oil", "butter", "ranch-dressing", "vinaigrette", "mayonnaise", "pesto", "peanut-sauce",
    "teriyaki-sauce", "sour-cream", "cheese-sauce", "gravy", "vegetable-oil"];
  for (const key of order) {
    const ingredient = HIDDEN_LIBRARY[key];
    const match = ingredient.aliases.exec(text);
    if (!match) continue;
    // "no oil" is a statement of absence, never an ingredient.
    const before = text.slice(Math.max(0, match.index - 12), match.index);
    if (/\b(?:no|without|zero)\s+(?:\w+\s+)?$/.test(before)) continue;
    if (out.some((existing) => HIDDEN_LIBRARY[existing.key].family === ingredient.family && existing.key !== key
      && ingredient.family === "oil")) continue;
    if (key === "vinaigrette" && out.some((existing) => existing.key === "ranch-dressing")) continue;
    const window = text.slice(Math.max(0, match.index - 40), match.index);
    const amountMatch = new RegExp(`(?:^|\\s)${AMOUNT_PATTERN}\\s*${UNIT_PATTERN}?\\s*(?:of\\s+)?(?:\\w+\\s+)?$`, "i").exec(window);
    const amount = amountMatch ? amountValue(amountMatch[1]) : 1;
    const unit = amountMatch?.[2];
    const grams = Math.round(gramsFor(ingredient, Number.isFinite(amount) && amount > 0 ? amount : 1, unit) * 10) / 10;
    out.push({
      key,
      label: ingredient.label,
      grams: Math.min(250, Math.max(1, grams)),
      portion: amountMatch && unit ? portionLabel(amount, unit, ingredient.portion) : ingredient.portion,
      usdaQuery: ingredient.usdaQuery,
    });
  }
  return out;
}

/** Up to four hidden-ingredient prompts for the portion-confirm card. */
export function suggestHiddenIngredients(
  items: ReadonlyArray<{ name: string; preparation?: string }>,
  caption = "",
  limit = 4,
): HiddenSuggestion[] {
  const present = items.map((item) => `${item.name} ${item.preparation ?? ""}`).join(" | ");
  const stated = parseCaptionIngredients(caption);
  const quietFats = NO_FAT_NOTE.test(caption);
  const out: HiddenSuggestion[] = [];
  const seen = new Set<HiddenKey>(stated.map((item) => item.key));
  for (const ingredient of Object.values(HIDDEN_LIBRARY)) {
    if (ingredient.aliases.test(present)) seen.add(ingredient.key);
  }
  const statedFamilies = new Set(stated.map((item) => HIDDEN_LIBRARY[item.key].family));
  for (const item of items) {
    const name = item.name;
    if (SWEET.test(name)) continue;
    const prep = `${item.preparation ?? ""} ${name}`;
    for (const rule of RULES) {
      if (out.length >= limit) return out;
      if (seen.has(rule.suggest)) continue;
      const ingredient = HIDDEN_LIBRARY[rule.suggest];
      if (quietFats && (ingredient.family === "oil" || ingredient.family === "butter")) continue;
      if (statedFamilies.has(ingredient.family) && (ingredient.family === "oil" || ingredient.family === "butter")) continue;
      const subject = rule.prep ? prep : name;
      if (!rule.when.test(subject)) continue;
      if (rule.notOnPlate?.test(present)) continue;
      // One cooking-oil question per plate is enough.
      if (ingredient.family === "oil" && out.some((s) => HIDDEN_LIBRARY[s.key].family === "oil")) continue;
      seen.add(rule.suggest);
      out.push({
        key: ingredient.key,
        label: ingredient.label,
        portion: ingredient.portion,
        grams: ingredient.grams,
        usdaQuery: ingredient.usdaQuery,
        reason: rule.reason,
      });
    }
  }
  return out;
}
