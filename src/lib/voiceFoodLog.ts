import { takeVoiceSlot, VOICE_LIMIT_MESSAGE } from "./voiceQuota";
import { loadCatalog, loadedCatalogFoods } from "../data/catalogAccess";
import { FOODS } from "../data/foods";
import type { Food } from "../data/foodTypes";
import { rememberBarcodeFood } from "./barcodeLookup";
import { customToFood } from "./foods";
import { isFoodScaleQuestion } from "./mikeChat";
import { mealMoment } from "./mikeMealMoment";
import { getMealConfig, mealName, resolveLogMeal, type MealConfig, type MealId } from "./diaryMeals";
import { consentedAiRoute, fetchJson } from "./mikeRecipeAssistant";
import { scaleFood, type MealSlot } from "./nutrition";
import { searchOnlineFoods } from "./onlineFoodSearch";
import { universalUnitsForFood } from "./portionUnits";
import { readAmount, servingNamed, wholeServing, writeAmounts, type NamedServing } from "./spokenAmount";
import { helpingGrams, listedAs, measuredGrams, sizedGrams } from "./spokenFoods";
import { tidySpoken } from "./spokenLine";
import { isPackageServing } from "./startingAmount";
import { filterFoods } from "./search";
import type { CustomFood } from "./storage";
import { usualWeightsForQuery } from "./usualFoods";
import type { VoiceLogMealSlot, VoiceLogResult } from "../../supabase/functions/mike-chat/foodLogParser";
import { formatNumber, t } from "../i18n";

export interface VoiceLogParseItem {
  spoken: string;
  query: string;
  quantity: number;
  unit: string;
  estimatedGrams: number;
  confidence: number;
  /** Nothing said what one of these weighs, so `estimatedGrams` is a stand-in and the food's own serving is better. */
  rough?: true;
  /** A number was said for the food itself, with no unit: "half a pizza", "3 cookies". */
  counted?: true;
}

export interface VoiceLogResolvedItem {
  id: string;
  spoken: string;
  query: string;
  quantity: number;
  unit: string;
  unitGrams: number;
  grams: number;
  checked: boolean;
  food: Food | null;
  sourceLabel: string | null;
  calories: number | null;
  protein: number | null;
  carbohydrates: number | null;
  totalFat: number | null;
}

export interface VoiceLogPlan {
  /** "unclear" means nothing is logged; `reply` is a follow-up question. */
  intent: "log_food" | "question" | "recipe_request" | "unclear";
  /** A visible meal id (a default or one of the person's own meals). */
  mealSlot: MealId;
  reply: string;
  items: VoiceLogResolvedItem[];
  /** A trailing question to answer on the next line after the log. */
  question?: string;
}

const QUESTION_START =
  /^(?:what|why|how|when|where|who|which|can|could|should|would|is|are|do|does|did|am\s+i|tell\s+me|explain|describe|rate|compare|check)\b/i;
const RECIPE_PHRASE =
  /\b(?:recipes?|ideas?|suggestions?|suggest|recommend|what\s+(?:should|can|could)\s+i\s+(?:eat|cook|make)|find\s+(?:a|me|some)|looking\s+for|craving|high[- ]iron\s+dinner|quick\s+breakfast|quick\s+and\s+easy|high[- ]protein\s+(?:breakfast|lunch|dinner|meal))\b/i;
const RECIPE_OPENER = /^(?:something|anything|some\s+ideas?|ideas?\s+for|what\s+(?:can|could|should)\s+i\s+(?:make|cook|eat))\b/i;
const GREETING_OR_THANKS = /^(?:hi|hello|hey|yo|thanks|thank\s+you|thx|good\s+(?:morning|afternoon|evening))\b/i;
const LOG_LEAD =
  /^(?:log\b|record\b|add\b|track\b|(?:i|we)\s+(?:just\s+)?(?:had|ate|drank|finished)\b|just\s+(?:had|ate|drank)\b|had\s+|ate\s+|drank\s+|for\s+(?:breakfast|lunch|dinner|supper|snacks?)\b|my\s+(?:breakfast|lunch|dinner|snacks?)\s+was\b)/i;
const QUANTITY_UNIT_PATTERN =
  /\b(?:\d+(?:\.\d+|\/\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|couple)\s+(?:large\s+|medium\s+|small\s+)?(?:eggs?|slices?|pieces?|cups?|tablespoons?|tbsp|teaspoons?|tsp|ounces?|oz|grams?|g\b|ml|bowls?|handfuls?|servings?|pats?|scoops?|fillets?|bananas?|apples?|coffees?|toasts?|yogurts?|avocados?|potatoes?|bagels?|muffins?)\b/i;
const MEAL_CONTEXT_PATTERN = /\bfor\s+(?:breakfast|lunch|dinner|supper|snacks?)\b/i;

/** The meal a spoken or typed log goes to: an explicit word ("breakfast", "lunch", "dinner", "snack") wins, else the shared
 *  clock (mealMoment). The result is always a VISIBLE meal: when the chosen default is hidden on this account the log goes to
 *  the first visible meal (resolveLogMeal). Added meals are never inferred from the clock or the words. */
export function inferMealSlotFromText(text: string, now: Date = new Date(), config: MealConfig = getMealConfig()): MealId {
  const lower = text.toLowerCase();
  let slot: MealSlot;
  if (/\b(?:breakfast|morning|brunch)\b/.test(lower)) slot = "breakfast";
  else if (/\b(?:lunch|midday)\b/.test(lower)) slot = "lunch";
  else if (/\b(?:dinner|supper|tonight)\b/.test(lower)) slot = "dinner";
  else if (/\bsnacks?\b/.test(lower)) slot = "snacks";
  // One shared source for "which meal is it by the clock": the Log sheet, the tab + and voice logging all read mealMoment().
  else slot = mealMoment(now).slot;
  return resolveLogMeal(config, slot);
}

/** Not foods, though an amount can come before them: "half the time", "a few questions". */
const AMOUNT_OF_OTHER = /\b(?:marathons?|past|asleep|questions?|things?|times?|days?|weeks?|months?|years?|hours?|minutes?|miles?|km|reps?|sets?|people|ideas?|options?|calories|goals?|tips?|exercises?|workouts?|i|i'm|me|is|are|was|feel)\b/i;

const FOOD_WORD =
  /\b(?:eggs?|toasts?|breads?|bagels?|muffins?|croissants?|doughnuts?|donuts?|waffles?|cereal|granola|oats?|oatmeal|porridge|yogh?urts?|milk|cheese|butter|chicken|turkey|beef|pork|bacon|ham|steaks?|sausages?|hot ?dogs?|meatballs?|ribs|lamb|salmon|tuna|fish|shrimps?|prawns?|tofu|rice|quinoa|pasta|spaghetti|lasagn[ae]|noodles?|ramen|sushi|salad|broccoli|spinach|kale|carrots?|potato(?:es)?|tomato(?:es)?|cucumbers?|peppers?|onions?|corn|avocados?|beans?|lentils?|chickpeas?|hummus|curry|stew|chili|nuts?|raisins|dates|figs?|apples?|bananas?|oranges?|pears?|peach(?:es)?|plums?|mango(?:es|s)?|pineapples?|melons?|watermelons?|cantaloupes?|grapefruits?|kiwis?|[a-z]*berr(?:y|ies)|lemons?|limes?|brownies?|chocolates?|cand(?:y|ies)|ice cream|popcorn|pretzels?|coffees?|teas?|lattes?|beers?|wine|soda|coke)\b/i;
const namesFood = (text: string) => FOOD_WORD.test(text) || MADE_DISH.test(text) || COUNTED_GRAMS.some(({ re }) => re.test(text));

/** "½ pizza", "two thirds of a pizza", "a few almonds": the line starts with how much of something. A spoken amount also
 *  opens ordinary chat ("half my day"), so it needs a food after it. */
function opensWithAmount(line: string): boolean {
  if (/^\d+(?:\.\d+)?\s+[a-z]/i.test(line)) return true;
  const written = writeAmounts(line);
  const amount = readAmount(written);
  if (!amount.stated || !(amount.vague || /^\.?\d/.test(written)) || amount.rest.split(/\s+/).length > 8 || AMOUNT_OF_OTHER.test(amount.rest)) return false;
  return /^[\d.½¼¾⅓⅔⅛]/.test(line) || namesFood(amount.rest);
}

/** Fast client-side router: returns true when the utterance looks like food
 *  logging rather than a question, food-scale guide lookup, or recipe hunt. */
export function isLikelyFoodLogUtterance(prompt: string): boolean {
  const clean = prompt.trim();
  if (!clean) return false;
  const split = splitTrailingQuestion(clean);
  if (split.question) return isLikelyFoodLogUtterance(split.food);
  if (isFoodScaleQuestion(clean)) return false;
  if (GREETING_OR_THANKS.test(clean) && !LOG_LEAD.test(clean)) return false;
  if (LOG_LEAD.test(clean) || /^(?:please\s+log|can\s+you\s+log)\b/i.test(clean)) return true;
  if (clean.endsWith("?") || QUESTION_START.test(clean)) return false;
  if (RECIPE_PHRASE.test(clean) || RECIPE_OPENER.test(clean)) return false;
  if (opensWithAmount(clean)) return true;
  if (MEAL_CONTEXT_PATTERN.test(clean) || QUANTITY_UNIT_PATTERN.test(clean)) return true;
  // Short comma/"and" food lists like "chicken, rice and broccoli" or "scrambled eggs, butter"
  if (/\b\d+(?:\.\d+)?(?:g|grams?|ml|oz)\b/i.test(clean)) return true;
  if (/(?:,| and | with | plus |&)/i.test(clean) && clean.split(/\s+/).length <= 16) return true;
  return false;
}

const UNIT_ALIASES: Array<{ re: RegExp; unit: string; defaultGrams: number; /** Every food's own is different. */ rough?: true }> = [
  { re: /^(?:grams?|g)\b/i, unit: "g", defaultGrams: 1 },
  { re: /^(?:kilograms?|kilos?|kg)\b/i, unit: "kg", defaultGrams: 1000 },
  { re: /^(?:milliliters?|millilitres?|ml)\b/i, unit: "ml", defaultGrams: 1 },
  { re: /^(?:fluid\s+ounces?|fl\.?\s*oz)\b/i, unit: "fl oz", defaultGrams: 29.57 },
  { re: /^(?:ounces?|oz)\b/i, unit: "oz", defaultGrams: 28.35 },
  { re: /^(?:pounds?|lbs?)\b/i, unit: "lb", defaultGrams: 453.6 },
  { re: /^(?:tablespoons?|tbsps?)\b/i, unit: "tbsp", defaultGrams: 15 },
  { re: /^(?:teaspoons?|tsps?)\b/i, unit: "tsp", defaultGrams: 5 },
  { re: /^(?:cups?|glass(?:es)?\s+of|mugs?\s+of)\b/i, unit: "cup", defaultGrams: 240 },
  { re: /^(?:slices?)\b/i, unit: "slice", defaultGrams: 32, rough: true },
  { re: /^(?:pieces?)\b/i, unit: "piece", defaultGrams: 32, rough: true },
  { re: /^(?:bowls?)\b/i, unit: "bowl", defaultGrams: 250 },
  { re: /^(?:scoops?)\b/i, unit: "scoop", defaultGrams: 30, rough: true },
  { re: /^(?:cans?)\b/i, unit: "can", defaultGrams: 355, rough: true },
  { re: /^(?:bottles?)\b/i, unit: "bottle", defaultGrams: 500, rough: true },
  { re: /^(?:lit(?:er|re)s?)\b/i, unit: "l", defaultGrams: 1000 },
  { re: /^(?:pints?)\b/i, unit: "pint", defaultGrams: 473 },
  { re: /^(?:plates?|platters?)\s+of\b/i, unit: "plate", defaultGrams: 350 },
  { re: /^(?:bags?|packets?|packs?|pouch(?:es)?|box(?:es)?)\s+of\b/i, unit: "bag", defaultGrams: 40, rough: true },
  { re: /^(?:strips?|rashers?)\s+of\b/i, unit: "strip", defaultGrams: 10, rough: true },
  { re: /^(?:bars?\s+of)\b/i, unit: "bar", defaultGrams: 50, rough: true },
  { re: /^(?:pats?)\b/i, unit: "pat", defaultGrams: 5 },
  { re: /^(?:shots?)\s+of\b/i, unit: "shot", defaultGrams: 44 },
  { re: /^(?:spoonfuls?|dollops?)\b/i, unit: "tbsp", defaultGrams: 15 },
  { re: /^(?:handfuls?)\b/i, unit: "handful", defaultGrams: 30 },
  { re: /^(?:fillets?)\b/i, unit: "fillet", defaultGrams: 140 },
  { re: /^(?:servings?)\b/i, unit: "serving", defaultGrams: 100, rough: true },
];

/** What one weighs of the foods people count: "a few almonds" is not three 100 g servings. */
const COUNTED_GRAMS: Array<{ re: RegExp; grams: number }> = [
  { re: /\b(?:almonds?|cashews?|pecans?)$/i, grams: 1.5 },
  { re: /\b(?:peanuts?|pistachios?)$/i, grams: 0.8 },
  { re: /\bwalnuts?$/i, grams: 4 },
  { re: /\b(?:grapes?|olives?)$/i, grams: 5 },
  { re: /\bblueberr(?:y|ies)$/i, grams: 1.4 },
  { re: /\bstrawberr(?:y|ies)$/i, grams: 12 },
  { re: /\bcherr(?:y|ies)$/i, grams: 8 },
  { re: /\b(?:raspberr(?:y|ies)|m ?(?:and|&) ?m'?s|smarties|skittles|goldfish|cheetos|doritos)$/i, grams: 2 },
  { re: /\boreos?(?: cookies?)?$/i, grams: 11 },
  { re: /\b(?:mc\s?)?nuggets?$/i, grams: 16 },
  { re: /\b(?<!hot )wings?$/i, grams: 34 },
  { re: /\b(?:meatballs?|falafels?|prunes?)$/i, grams: 25 },
  { re: /\b(?:shrimps?|prawns?|scallops?|oysters?|mussels?)$/i, grams: 13 },
  { re: /\b(?:sausages?|bratwursts?|brats?)$/i, grams: 75 },
  { re: /\b(?:sausage|breakfast) links?$/i, grams: 25 },
  { re: /\bribs?$/i, grams: 45 },
  { re: /\bchicken\s+(?:tenders?|fingers?|strips?)$/i, grams: 45 },
  { re: /\b(?:pork|lamb) chops?$/i, grams: 140 },
  { re: /\b(?:pizza rolls?|onion rings?|mushrooms?|baby carrots?|cherry tomato(?:es)?)$/i, grams: 14 },
  { re: /\b(?:tater tots?|pretzels?)$/i, grams: 8 },
  { re: /\bbacon$/i, grams: 9 },
  { re: /\b(?:celery|carrot) sticks?$/i, grams: 10 },
  { re: /\bcroissants?$/i, grams: 57 },
  { re: /\b(?:crackers?|chips?|(?<!coffee )crisps?)$/i, grams: 3 },
];

const DEFAULT_FOOD_GRAMS: Array<{ re: RegExp; unit: string; grams: number }> = [
  { re: /\beggs?\b/i, unit: "large egg", grams: 50 },
  { re: /\bbanana\b/i, unit: "banana", grams: 118 },
  { re: /\bapple\b/i, unit: "apple", grams: 182 },
  { re: /\bavocado\b/i, unit: "avocado", grams: 150 },
  { re: /\b(?:toast|bread)\b/i, unit: "slice", grams: 32 },
  { re: /\bbutter\b/i, unit: "tbsp", grams: 14 },
  { re: /\boil\b/i, unit: "tbsp", grams: 14 },
  { re: /\b(?:coffee|tea|latte)s?\b/i, unit: "cup", grams: 240 },
  { re: /\bmilk\b/i, unit: "cup", grams: 244 },
  { re: /\byogurt\b/i, unit: "container", grams: 170 },
  { re: /\b(?:oats?|oatmeal|porridge)\b/i, unit: "cup cooked", grams: 234 },
  { re: /\brice\b/i, unit: "cup cooked", grams: 158 },
  { re: /\bchicken\b/i, unit: "serving", grams: 140 },
  { re: /\b(?:salmon|fish|tuna)\b/i, unit: "fillet", grams: 140 },
  { re: /\bbroccoli\b/i, unit: "cup", grams: 91 },
  { re: /\b(?:spinach|kale|greens)\b/i, unit: "cup", grams: 30 },
  { re: /\bcheese\b/i, unit: "oz", grams: 28 },
];

/** Made of the food before it, so that food's weight says nothing: "cheese pizza", "chicken nuggets", "rice cakes". */
const MADE_DISH =
  /\b(?:pizzas?|sandwich(?:es)?|subs?|wraps?|burgers?|burritos?|tacos?|quesadillas?|nuggets?|tenders|strips|wings?|cakes?|pies?|muffins?|bagels?|cookies?|soups?|salads?|pancakes?|crackers?|chips|bars?|rolls?|pudding|smoothies?|juice|fries|(?:mac|macaroni) and cheese|grilled cheese|(?:apple|banana) (?:slices|chips)|egg whites?|(?:iced|sweet) tea|(?:avocado|french) toast|fish and chips|cheese sticks?|(?:cottage|cream) cheese|ricotta|string cheese|melts?|casseroles?|curry|tarts?|crisps?|poutine|chili|lasagna|omelett?es?|(?:chicken|egg|tuna|butter) (?:salad|chicken|masala))$/i;

const NAME_TAIL =
  /^(?:\s+(?:breasts?|thighs?|drumsticks?|fillets?|steaks?|over\s+easy|cooked|raw|dry|boiled|scrambled|fried|baked|grilled|roasted|steamed|plain|cereal|with|in|from|on|for|and|no)\b.*|[,(].*|\s*)$/i;

/** "Wontons in chili oil" are wontons. */
const mainFood = (query: string) => query.replace(/(?<=[a-z]{3,})\s+(?:in|on|over|with|topped|stuffed|covered)\s+.*$/i, "");

/** What one of a well-known food weighs. The last food named is the food: "banana bread" is bread. */
function knownFood(said: string): (typeof DEFAULT_FOOD_GRAMS)[number] | undefined {
  const query = mainFood(said);
  if (MADE_DISH.test(query)) return undefined;
  const ends = (entry: (typeof DEFAULT_FOOD_GRAMS)[number]) => {
    const match = entry.re.exec(query);
    return match ? match.index + match[0].length : 0;
  };
  const last = DEFAULT_FOOD_GRAMS.filter((entry) => ends(entry) > 0).sort((a, b) => ends(b) - ends(a))[0];
  // "Butter tart" is not butter and "egg whites" are not eggs. A cut or a way of cooking may follow: "chicken thigh".
  return last && NAME_TAIL.test(query.slice(ends(last))) ? last : undefined;
}

/** Words that describe a meal's occasion, place or size but name no food:
 *  "a holiday dinner", "a rest day brunch", "a big lunch". ("date" is left out:
 *  it is also a fruit.) */
export const MEAL_OCCASION_WORDS: ReadonlySet<string> = new Set([
  "holiday", "holidays", "wedding", "birthday", "christmas", "xmas", "thanksgiving", "easter", "anniversary",
  "graduation", "new", "year", "years", "festive", "celebration", "party", "potluck", "picnic", "buffet", "bbq",
  "family", "team", "work", "office", "business", "company", "staff", "school", "break", "room", "breakroom",
  "romantic", "fancy", "nice", "good", "great", "lovely", "proper", "big", "huge", "large", "light", "small",
  "little", "quick", "late", "early", "healthy", "cheat", "rest", "game", "day", "night", "sunday", "weekend",
  "morning", "afternoon", "evening", "midnight", "bedtime", "mid", "hospital",
  "airport", "hotel", "plane", "train", "restaurant", "takeout", "take", "out", "homemade", "home", "cooked",
  "full", "heavy", "simple", "normal", "usual", "typical", "first", "second", "today's", "todays", "kids",
]);
/** People a meal is shared with: "dinner with my family" names no food. */
export const MEAL_COMPANY_WORDS: ReadonlySet<string> = new Set([
  "family", "friend", "friends", "team", "colleagues", "coworkers", "co", "workers", "kids", "children",
  "parents", "partner", "wife", "husband", "boyfriend", "girlfriend", "mom", "mum", "dad", "in", "laws",
  "boss", "class", "classmates", "roommates", "folks", "grandparents", "family's",
]);
const MEAL_WORDS = new Set(["breakfast", "brunch", "lunch", "dinner", "supper", "snack", "snacks", "meal", "meals"]);

/** "holiday", "big lunch", "rest day brunch": an occasion or a meal, never a food to search for. */
function namesNoFood(query: string): boolean {
  const words = query.toLowerCase().split(/[^a-z']+/).filter(Boolean);
  return words.length > 0 && words.every((word) => MEAL_OCCASION_WORDS.has(word) || MEAL_WORDS.has(word));
}

/** Foods that are usually a splash in a hot drink, not a glass. */
const SPLASH_IN_DRINK = /^(?:(?:some|a\s+little|a\s+bit\s+of|a\s+dash\s+of)\s+)?((?:oat\s+|almond\s+|soy\s+|whole\s+|skim\s+)?milk|cream|half\s+and\s+half|creamer)$/i;
const HOT_DRINK = /^(?:morning\s+|afternoon\s+|iced\s+)?(?:coffee|tea|latte|cappuccino|americano|espresso|cold\s+brew|chai)$/i;
/** "add milk to my coffee" / "I put honey in my tea": the coffee or tea is
 *  already there, so only what was added is new. Meals and lists are not
 *  foods ("add a banana to my breakfast", "add milk to my shopping list"). */
const ADD_TO_FOOD =
  /^(?:(?:please\s+)?(?:can\s+you\s+)?(?:add|put)|(?:i|we)\s+(?:just\s+)?(?:added|put|poured|stirred|mixed))\s+(.+?)\s+(?:(?:to|into)\s+(?:(?:my|the|our)\s+)?|(?:in|on)\s+(?:my|the|our)\s+)([a-z][a-z' -]*?)$/i;
/** A topping added without an amount is a spoonful, not a 100 g serving. */
const SPOONFUL_TOPPING =
  /^(?:(?:some|a\s+little|a\s+bit\s+of|a\s+drizzle\s+of|a\s+spoon(?:ful)?\s+of)\s+)?(honey|(?:brown\s+)?sugar|maple\s+syrup|syrup|agave(?:\s+syrup)?|jam|jelly|(?:peanut|almond|nut)\s+butter|butter|cream\s+cheese|(?:olive\s+)?oil|chia\s+seeds|flax\s*seeds?|ground\s+flax(?:seed)?)$/i;
const NOT_A_FOOD_TARGET =
  /^(?:(?:food\s+)?(?:diary|log|journal|tracker)|(?:today'?s\s+)?(?:breakfast|brunch|lunch|dinner|supper|snacks?|meals?)|.*\blist)$/i;

const plainName = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Stands in for the names of the person's own foods while a line is read, where reading would change, split or count one:
 *  "Kraft Dinner", "Rice and Beans", "7 Up". `restore` puts them back as they were said. */
function keepOwnNames(text: string, ownNames: readonly string[]): { line: string; restore: (part: string) => string } {
  const said = ` ${plainName(text)} `;
  const kept: string[] = [];
  let line = text;
  for (const name of [...ownNames].sort((a, b) => b.length - a.length)) {
    const plain = plainName(name);
    if (!plain || !said.includes(` ${plain} `)) continue;
    const alone = parseFoodLogLocally(name).items;
    // A food named "Lunch" is still the word lunch.
    if (alone.length === 0 || (alone.length === 1 && plainName(alone[0]!.query) === plain)) continue;
    line = line.replace(new RegExp(`(?<![\\p{L}\\p{N}])${plain.split(" ").join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "giu"), (found) => {
      if (kept.length === 26) return found;
      kept.push(found);
      return `ownfood${String.fromCharCode(96 + kept.length).repeat(3)}`;
    });
  }
  return { line, restore: (part) => part.replace(/ownfood([a-z])\1\1/gi, (all, letter: string) => kept[letter.toLowerCase().charCodeAt(0) - 97] ?? all) };
}

/** "Um, please log two eggs": the sounds before the request. */
const tidyStart = (raw: string) => raw.trim()
  // Not somebody's dinner.
  .replace(/\b(?:[ck]raft\s+dinner|k\.?d\.?(?=\s|$|,))/gi, "kraft mac and cheese")
  .replace(/^(?:(?:u+[mh]+|erm?|h+m+|so|oh|ok(?:ay)?|well|yeah|hey(?:\s+mike)?)\b[,.\s]+)+/i, "");

function stripLoggingFraming(raw: string): string {
  let s = raw.trim().replace(/[.!?]+$/, "");
  // Diary dictation: "write this down: I had…", "note: 2 eggs", "write in my diary: …".
  s = s.replace(/^(?:please\s+)?(?:write|jot|note)(?:\s+(?:this|that|it))?(?:\s+down)?(?:\s+(?:in|into|to)\s+(?:my\s+)?(?:food\s+)?(?:diary|log|journal))?\s*[:,-]\s*|^(?:please\s+)?(?:write|jot)(?:\s+(?:this|that|it))?\s+down\s+/i, "");
  const addTo = ADD_TO_FOOD.exec(s);
  if (addTo && !NOT_A_FOOD_TARGET.test(addTo[2].trim())) {
    const added = addTo[1].trim();
    const splash = SPLASH_IN_DRINK.exec(added);
    if (splash && HOT_DRINK.test(addTo[2].trim())) return `2 tbsp ${splash[1]}`;
    const topping = SPOONFUL_TOPPING.exec(added);
    return topping ? `1 tbsp ${topping[1]}` : added;
  }
  s = s.replace(
    /^(?:please\s+)?(?:can\s+you\s+)?(?:log|record|add|track)\s+(?:that\s+)?(?:(?:i|we)\s+(?:just\s+)?(?:had|ate|drank)\s+)?/i,
    "",
  );
  s = s.replace(/^(?:i|we)\s+(?:just\s+)?(?:had|ate|drank|finished)\s+/i, "");
  s = s.replace(/^just\s+(?:had|ate|drank)\s+/i, "");
  s = s.replace(/^my\s+(?:breakfast|lunch|dinner|supper|snacks?)\s+was\s+/i, "");
  s = s.replace(/^for\s+(?:breakfast|lunch|dinner|supper|snacks?)\s*(?:i\s+(?:had|ate)\s+)?/i, "");
  s = s.replace(/\s+(?:for\s+)?(?:breakfast|lunch|dinner|supper|snacks?)(?:\s+today|\s+this\s+morning|\s+tonight)?$/i, "");
  s = s.replace(/\s+(?:today|this\s+morning|tonight)$/i, "");
  return s.trim();
}

function parseLeadingQuantityAndUnit(chunk: string): VoiceLogParseItem | null {
  const spoken = chunk.trim();
  if (!spoken) return null;
  const amount = readAmount(spoken.replace(/^(?:then|also|plus|after\s+that)\s+/i, "").replace(/^(?:a\s+)?splash\s+of\s+/i, "2 tbsp "));
  let quantity = amount.quantity;
  let rest = amount.rest;
  // "A 6 piece nuggets" and "6 pieces of nuggets" are 6 nuggets.
  const pieces = /^(?:(\d+)\s+)?pieces?\s+(?:of\s+)?(.+)$/i.exec(rest);
  if (pieces && COUNTED_GRAMS.some(({ re }) => re.test(pieces[2]!))) {
    quantity *= Number(pieces[1] ?? 1);
    rest = pieces[2]!;
  }
  // "Two 8 oz steaks" are 16 oz.
  const each = /^\d+(?:\.\d+)?\s*(?:g|grams?|oz|ounces?|ml|lbs?|pounds?|fl oz)\b/i.test(rest) ? readAmount(rest) : null;
  if (each) {
    quantity *= each.quantity;
    rest = each.rest;
  }

  let unit: string | null = null;
  let gramsPerUnit: number | null = null;
  let rough = false;
  let scale = 1;
  const measured = rest.replace(/^(?:large|big|small|medium|thin|thick|full|heaping|level|huge|tiny)\s+/i, "");
  for (const alias of UNIT_ALIASES) {
    const match = measured.match(alias.re);
    if (match) {
      unit = alias.unit;
      gramsPerUnit = alias.defaultGrams;
      rough = alias.rough ?? false;
      // "A small bowl" and "a big plate" are not the usual one.
      if (/^(?:bowl|plate|handful|slice|piece|fillet|scoop)$/.test(unit)) scale = /^(?:small|thin|tiny)\b/i.test(rest) ? 0.7 : /^(?:large|big|thick|huge|heaping)\b/i.test(rest) ? 1.3 : 1;
      rest = measured.slice(match[0].length).trim();
      rest = rest.replace(/^of\s+/i, "").replace(/^(?:cans?|bottles?|glass(?:es)?|bags?|box(?:es)?|cartons?)\s+of\s+/i, "").trim();
      break;
    }
  }

  // Size adjectives when no explicit weight/cup unit was given
  rest = rest.replace(/^(?:an?|the|some)\s+/i, "");
  const size = /^(large|medium|small|whole|big|little|tall|grande|venti|kids|jumbo|extra[\s-]large|regular|footlong)\s+(?=\S)/i.exec(rest);
  if (size && (!/^regular$/i.test(size[1]!) || sizedGrams(rest, "medium"))) rest = rest.slice(size[0].length);
  rest = rest.trim();
  const query = rest.trim();
  if (!query) return null;

  if (unit === "kg") {
    unit = "g";
    quantity *= 1000;
    gramsPerUnit = 1;
  }
  const counted = !unit && amount.stated;
  let smallGrams: number | null = null;
  let helping: number | null = null;
  const sized = !unit && size ? sizedGrams(query, size[1]!) : null;
  if (unit && gramsPerUnit != null) {
    const held = measuredGrams(query, unit);
    if (held) {
      gramsPerUnit = held;
      rough = false;
      // A cup of wine is not what "a glass" of it is.
      if (unit === "cup" && /^glass/i.test(measured)) unit = "glass";
      else if (unit === "cup") gramsPerUnit = 240;
    }
    gramsPerUnit *= scale;
  } else if (sized) {
    unit = "serving";
    gramsPerUnit = sized;
    helping = sized;
  } else {
    const known = knownFood(query);
    const small = counted && !known ? COUNTED_GRAMS.find((entry) => entry.re.test(mainFood(query))) : undefined;
    // "Half a pizza" is half of one, not half a helping.
    helping = known || small || (counted && /\bpizzas?$/i.test(query)) ? null : helpingGrams(mainFood(query));
    rough = !known && !small && !helping;
    unit = known?.unit ?? (small ? mainFood(query).split(/\s+/).at(-1)!.toLowerCase() : "serving");
    gramsPerUnit = known?.grams ?? small?.grams ?? helping ?? 100;
    if (small) smallGrams = quantity * small.grams;
  }

  // Not capped: an absurd amount must keep its real size so the follow-up can echo it.
  const estimatedGrams = smallGrams ?? Math.max(1, Math.round(quantity * gramsPerUnit));
  return {
    spoken,
    query,
    quantity,
    unit,
    estimatedGrams,
    confidence: 0.72,
    ...(rough ? { rough: true as const } : {}),
    ...(counted && !sized && (rough || smallGrams !== null || helping !== null) ? { counted: true as const } : {}),
  };
}

const FILLING = "(?:(?:black|refried|roast|ground|pulled|cream|peanut|almond|smoked|swiss|cheddar|goat|blue)\\s+)?(?:beans?|cheese|ham|turkey|bacon|eggs?|sausage|chicken|beef|pork|steak|tuna|salmon|shrimp|spinach|broccoli|mushrooms?|peppers?|onions?|tomato(?:es)?|lettuce|rice|butter|jelly|jam|avocado|salami|pepperoni|potato(?:es)?|lamb|veggies?|vegetables?|noodles?|corn|leek|peas?|garlic|lentils?|barley|cucumber|honey|banana|strawberry|blueberry|cheddar|swiss|feta|kale)";
const DISH = "(?:burritos?|soups?|sandwich(?:es)?|omelett?es?|quesadillas?|wraps?|pizzas?|bowls?|casseroles?|stews?|bagels?|biscuits?|melts?|croissants?|pies?|stir[\\s-]?fry|paninis?|subs?|tacos?|salads?|pasta|dip|muffins?|mcmuffins?|enchiladas?|pierogi(?:es)?|perog(?:y|ies)|chowder|quiche|toasties?|rolls?|dumplings?|smoothies?|curry|burgers?|scones?)";
const TWO_FILLINGS = new RegExp(`\\b(${FILLING})(?:\\s*,\\s*|\\s+)(?:and\\s+|&\\s+)?(${FILLING})\\s*,?\\s+(?:and|&|n)\\s+(${FILLING}(?:\\s+on\\s+an?\\s+)?(?:\\s+${DISH})?)\\b`, "gi");
const ONE_DISH = new RegExp(`(?<!\\b(?:of|cooked|steamed|\\d)\\s+(?:[a-z]+\\s+)?)\\b(${FILLING})\\s+(?:and|&|n)\\s+(?=${FILLING}\\s+(?:(?:breakfast|noodle|egg|flatbread|tortilla)\\s+)?${DISH}\\b)`, "gi");
/** Dishes that have "and" in their names. */
const NAMED_DISH = /\b(mac(?:aroni)?|half|fish|sweet|hot|biscuits?|salt|cookies|sour cream|pork|beans|franks|spaghetti|bangers|oil|m|surf|pigs|chicken|peanut butter|ham|shake)\s*(?:and|&|\bn\b)\s*(cheese|half|chips|sour|gravy|vinegar|cream|onion|beans|franks|meatballs|mash|vinegar|m'?s|turf|dumplings|jelly|jam|bake)\b/gi;
const TOGETHER = /^(?:mac(?:aroni)? cheese|half half|fish chips|sweet sour|hot sour|biscuits? gravy|salt vinegar|cookies cream|sour cream onion|pork beans|beans franks|franks beans|spaghetti meatballs|bangers mash|oil vinegar|m m'?s|surf turf|chicken dumplings|peanut butter (?:jelly|jam)|ham cheese|shake bake)$/;

/** "Mac and cheese", "a bean and cheese burrito" and "a bacon, egg and cheese" are each one food. */
function keepDishes(line: string): string {
  const joined = line.replace(NAMED_DISH, (all, first: string, second: string) =>
    TOGETHER.test(`${first} ${second}`.toLowerCase()) ? `${/^macaroni$/i.test(first) ? "mac" : first}__and__${second}` : all);
  return joined
    .replace(/\b(leek|potato|broccoli|spinach|bacon|cheddar)\s+and\s+(leek|potato|cheddar|cheese|feta|bacon|broccoli)\s+(?=(?:soup|chowder|quiche|omelette|pie|bake)\b)/gi, "$1__and__$2 ")
    .replace(/\b(pounder|whopper|mcdouble)s?\s+with\s+cheese\b/gi, "$1__with__cheese")
    .replace(/\b(oats?|fruit|nuts?|honey|almond|cranberry|dark chocolate)\s+(?:and|&|n)\s+(?=(?:honey|nuts?|almond|sea salt|chocolate|date)\s+(?:(?:granola|protein|cereal)\s+)?bars?\b)/gi, "$1__and__")
    .replace(TWO_FILLINGS, (all, first: string, second: string, third: string) => {
      const dish = new RegExp(`\\b${DISH}$`, "i").test(third);
      return dish || /^bacon|^ham|^sausage|^egg/i.test(first) && /^eggs?$/i.test(second) && /cheese$/i.test(third) ? `${first} ${second}__and__${third}` : all;
    })
    .replace(ONE_DISH, "$1__and__");
}

/** Split compound utterances while protecting two-word phrases with "and"/"with" like
 *  "mac and cheese". */
function splitFoodClauses(cleaned: string): string[] {
  const placeholder = keepDishes(cleaned).replace(/\b(coffee|tea|chai|cold brew|americano)\s+with\s+(?:a\s+)?((?:(?:oat|almond|soy|coconut|skim|whole|2%)\s+)?milk|cream|half__and__half)\b/gi,"$1, 2 tbsp $2");
  return placeholder
    .split(/\s*(?:,|;|\band\b|\bwith\b|\bplus\b|\s&\s|\n|\.\s+)\s*/i)
    .map((part) => part.replace(/__(and|with)__/g, " $1 ").trim())
    .filter((part) => part.length > 0)
    // "The breakfast buffet, three pancakes and two eggs": the foods are the ones after it.
    .filter((part, at, all) => at > 0 || all.length === 1 || !OCCASION.test(part) || namesFood(part) || /^\d/.test(part));
}
const OCCASION = /\b(?:breakfast|brunch|lunch|dinner|supper|buffet|special|usual|take-?(?:out|away)|combo|meal|leftovers)$/i;


/** Spoken amounts as digits, before a line is split into foods (see `writeAmounts`). */
export const normalizeSpokenQuantities = writeAmounts;

const TRAILING_QUESTION =
  /(?:^|[,;.:!]\s*|\s+(?:and|then|also)\s+)(?:(?:and\s+|then\s+|also\s+)*(?:(?:a|one)\s+(?:quick\s+)?question\s*[:,-]?\s*|question\s*[:,-]?\s*)?)((?:how|what|whats|what['’]s|why|when|which|where|who|can|could|should|would|is|are|do|does|am\s+i|tell\s+me|explain|compare)\b[^]*)$/i;

/** Split "2 protein bars, then a question: how much protein is that?" into
 *  the food part and the trailing question. */
export function splitTrailingQuestion(text: string): { food: string; question: string | null } {
  const clean = text.trim();
  const match = TRAILING_QUESTION.exec(clean);
  if (!match || match.index === undefined) return { food: clean, question: null };
  const question = match[1].trim();
  const food = clean
    .slice(0, match.index)
    .replace(/[\s,;:.!-]+$/g, "")
    .replace(/\b(?:and|then|also)\s*$/i, "")
    .replace(/[\s,;:.!-]+$/g, "")
    .trim();
  const hasMarker = /question/i.test(match[0]);
  if (!food || (!hasMarker && !question.endsWith("?") && question.split(/\s+/).length < 3)) {
    return { food: clean, question: null };
  }
  return { food, question: question.endsWith("?") ? question : `${question}?` };
}

const BARE_MEAL_PROMPT = /^(?:my\s+)?(?:breakfast|lunch|dinner|supper|snacks?)$/i;

export function parseFoodLogLocally(
  text: string,
  now: Date = new Date(),
  /** Names of the person's own foods, which are never respelled. */
  ownNames: readonly string[] = [],
): {
  intent: "log_food";
  mealSlot: MealId;
  items: VoiceLogParseItem[];
  reply: string;
  /** A question that followed the foods ("…, how much protein is that?"). */
  question?: string;
} {
  const split = splitTrailingQuestion(text);
  if (split.question) {
    return { ...parseFoodLogLocally(split.food, now, ownNames), question: split.question };
  }
  const mealSlot = inferMealSlotFromText(text, now);
  const slotTitle = mealName(getMealConfig(), mealSlot);
  if (BARE_MEAL_PROMPT.test(text.replace(/^(?:please\s+)?(?:log|record|add|track)\s+/i, "").trim())) {
    return {
      intent: "log_food",
      mealSlot,
      items: [],
      reply: t("Sure — tell me what you had for {meal}, and I’ll look up each item to check before logging.", { meal: slotTitle }),
    };
  }
  const own = keepOwnNames(text, ownNames);
  const stripped = normalizeSpokenQuantities(tidySpoken(stripLoggingFraming(tidyStart(own.line))));
  if (!stripped || BARE_MEAL_PROMPT.test(stripped)) {
    return {
      intent: "log_food",
      mealSlot,
      items: [],
      reply: t("Sure — tell me what you had for {meal}, and I’ll look up each item to check before logging.", { meal: slotTitle }),
    };
  }
  const items = splitFoodClauses(stripped)
    .map(parseLeadingQuantityAndUnit)
    // "a holiday dinner and a coffee": the occasion is not a food to search for.
    .filter((item): item is VoiceLogParseItem => item !== null && !namesNoFood(item.query))
    .map((item) => ({ ...item, spoken: own.restore(item.spoken), query: own.restore(item.query) }))
    .slice(0, 16);

  return {
    intent: "log_food",
    mealSlot,
    items,
    reply: items.length > 0
      ? t("Got it — check these portions for {meal} and tap Log.", { meal: slotTitle })
      : t("Tell me what you ate for {meal} (for example: \"2 scrambled eggs and a banana\").", { meal: slotTitle }),
  };
}

function queryFallbacks(query: string, unit = ""): string[] {
  const clean = query.trim().toLowerCase().replace(/,\s*/g, " ").replace(/\s+/g," ");
  const withoutModifiers = clean
    .replace(/\b(?:black|fresh|raw|cooked|steamed|grilled|roasted|baked|plain|unsweetened|salted|unsalted|fillets?|portion)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const base = withoutModifiers || clean;
  const preferred: string[] = [];
  const mapped: string[] = [];
  const asked = /\b(?:raw|dry|dried|uncooked)\b/.test(clean);
  const main = mainFood(clean);
  const listed = listedAs(main);
  if (listed) preferred.push(listed);

  if (/\bfrench\s+toast\b/.test(clean)) {
    // a real dish: keep as asked
  } else if (/\btoast(?:ed)?\b/.test(clean)) {
    const kind = /\b(?:sourdough|whole\s*(?:wheat|grain)|rye|white|brown)\b/.exec(clean)?.[0];
    if (kind) preferred.push(`${kind} bread`);
    preferred.push("toasted bread", "bread");
    mapped.push("sourdough bread");
  }
  if (/\b(?:oatmeal|porridge)\b/.test(clean) || (/^(?:rolled\s+|old[- ]fashioned\s+)?oats?$/.test(clean) && /^(?:bowl|serving|cup)$/i.test(unit))) {
    preferred.push("oatmeal cooked with water", "oatmeal cooked", "oatmeal");
  }
  if (!asked && /^(?:white\s+|brown\s+|basmati\s+|jasmine\s+)?rice$/.test(clean)) preferred.push(`${clean} cooked`, "rice cooked");
  if (!asked && /^(?:pasta|spaghetti|noodles?|macaroni|penne|quinoa|couscous)$/.test(clean)) preferred.push(`${clean} cooked`);
  if (/\bscrambled\s+eggs?\b/.test(clean)) mapped.push("egg", "eggs");
  if (/\bblack\s+coffee\b/.test(clean)) mapped.push("coffee");
  if (/\b(?:latte|espresso|coffee)\b/.test(clean)) mapped.push("coffee");
  if (/\b(?:oatmeal|oats)\b/.test(clean)) mapped.push("oats", "oatmeal");
  if (/\bpb\b/.test(clean)) mapped.push("peanut butter");
  // The USDA spelling: "donut" finds no generic food at all.
  if (/\bdonuts?\b/.test(clean)) mapped.push(base.replace(/\bdonut(s?)\b/g, "doughnut$1"), "doughnut");
  const candidates = [...preferred];
  // Plain toast/oatmeal queries must not fall back to the raw word ("French toast", dry oats).
  if (preferred.length === 0 || !/^(?:toast|toasted|oatmeal|porridge)\b/.test(clean)) candidates.push(clean);
  if (withoutModifiers && withoutModifiers !== clean) candidates.push(withoutModifiers);
  if (main !== clean) candidates.push(main);
  candidates.push(...mapped);
  const words = base.split(/\s+/).filter((w) => w.length >= 3);
  // "grilled chicken" may fall back to "chicken", but "ham sandwich" must not
  // fall back to any sandwich at all: the filling is the food.
  const last = words[words.length - 1];
  if (words.length > 1 && !GENERIC_DISH_ONLY.test(last) && (!KIND_OF_DISH.test(last) || words.slice(0, -1).every((word) => /^(?:cold|hot|warm|some)$/.test(word) || MEAL_OCCASION_WORDS.has(word)))) candidates.push(last);
  // "cold turkey sandwich" -> "turkey sandwich".
  if (words.length > 2 && (GENERIC_DISH_ONLY.test(last) || KIND_OF_DISH.test(last))) candidates.push(words.slice(-2).join(" "));
  return [...new Set(candidates.filter(Boolean))];
}

/** A dish word on its own names no recipe: "a sandwich" could be 250 or 800 kcal. */
const GENERIC_DISH_ONLY = /^(?:sandwich(?:es)?|subs?|wraps?)$/i;

/** "What kind of sandwich was it?" for a bare dish word, otherwise null. */
export function genericDishFollowUp(query: string): string | null {
  const dish = query.trim().toLowerCase();
  if (!GENERIC_DISH_ONLY.test(dish)) return null;
  if (dish.startsWith("sandwich")) return t("What kind of sandwich was it?");
  if (dish.startsWith("sub")) return t("What kind of sub was it?");
  return t("What kind of wrap was it?");
}

/** USDA writes brand names in capitals ("HOT POCKETS Ham 'N Cheese…"). */
const isGenericFood = (food: Food) => food.source === "usda" && !food.brand && !/\b[A-Z][A-Z'’]{2,}\b/.test(food.name);

const OTHER_KIND = /\b(?:dressing|babyfood|seasoning|shells|curry powder)\b|^(?:sauce|vinegar|oil)\b/gi;
/** "Caesar salad" is not its dressing, and "tacos" are not taco shells. */
const notWhatWasSaid = (name: string, query: string) =>
  (name.match(OTHER_KIND) ?? []).some((word) => !query.toLowerCase().includes(word.toLowerCase().replace(/s$/, "")) && !(/dressing/i.test(word) && /mayonnaise/i.test(name)) &&
    // "Sriracha" is a sauce by name.
    !(/^(?:sauce|vinegar|oil)$/i.test(word) && nameTokens(query).every((token) => nameTokens(name).includes(token))));
/** Words for a kind of dish. Alone they find any of them: "lentil soup" must not become tomato soup. */
const KIND_OF_DISH = /^(?:salads?|soups?|sauces?|curry|curries|pies?|rolls?|bars?|stews?|bowls?|plates?|melts?|clubs?|dressing|powder|shakes?|smoothies?|dinners?|casseroles?|dip|noodles|cakes?|tarts?|cereal|crisp|drink|mix|claw|kids|pops?|pockets?|sticks?|tubes?|yolks?|combo|special|platters?|desserts?|spread|cups?|rings|balls|fry)$/i;

/** Among loose hits, the generic food that has every word asked for: "ham
 *  sandwich" finds a ham sandwich, not the first frozen pocket that ranks. */
function bestLooseHit(hits: readonly Food[], query: string): { food: Food; hasAll: boolean } {
  const wanted = nameTokens(query).filter((token) => !NAME_MODIFIER_OK.has(token));
  const hasAll = (food: Food) => {
    const tokens = new Set(nameTokens(food.name));
    return wanted.every((token) => tokens.has(token));
  };
  const best = hits.find((food) => hasAll(food) && isGenericFood(food)) ?? hits.find(hasAll);
  return best ? { food: best, hasAll: true } : { food: hits[0], hasAll: false };
}

/** The last word said is in the food's name. */
function namesTheFood(name: string, query: string): boolean {
  const last = nameTokens(mainFood(query)).at(-1);
  return !last || (!KIND_OF_DISH.test(last) && nameTokens(name).includes(last));
}

const NAME_MODIFIER_OK = new Set([
  "cooked", "raw", "dry", "fresh", "plain", "whole", "wheat", "white", "brown", "grain", "rolled",
  "boiled", "hard", "soft", "scrambled", "fried", "poached", "roasted", "baked", "grilled", "steamed",
  "salted", "unsalted", "sweet", "lowfat", "low", "fat", "nonfat", "reduced", "skim", "with", "without",
  "skin", "water", "toasted", "brewed", "prepared", "large", "medium", "small", "lean", "boneless",
  "skinless", "breast", "greek", "atlantic", "farmed", "wild", "regular", "ripe", "sliced", "of", "and",
  "in", "the", "a", "an", "s", "sourdough", "rye", "whole-wheat", "long", "grain", "instant", "quick",
]);
const NAME_TRAILING_REJECT = new Set([
  "bran", "powder", "flour", "cake", "cookie", "cookies", "bar", "bars", "spread", "sauce", "oil",
  "juice", "pie", "pudding", "bread", "beans", "mix", "substitute", "dressing", "chips",
  // "Beef, sandwich steaks" are steaks and "sandwich-type" crackers are crackers, not a sandwich.
  "steak", "type",
  // "Oil, sesame, salad or cooking" is not a salad.
  "cooking",
  // "Pizza rolls" are not a pizza.
  "roll",
]);

function stemWord(w: string): string {
  return w.replace(/(?:ies)$/, "y").replace(/(?:es)$/, (m) => m).replace(/s$/, "");
}
function nameTokens(segment: string): string[] {
  return segment.toLowerCase().split(/[^a-z]+/).filter(Boolean).map(stemWord);
}

/** True when the food's name is the thing that was asked for: an exact or
 *  word-boundary match where no other food word modifies it ("Peanut butter"
 *  is not "butter", "Oat bran" is not "oats"). */
export function isStrictNameMatch(foodName: string, query: string): boolean {
  const q = nameTokens(query).filter((t) => !NAME_MODIFIER_OK.has(t) || nameTokens(query).length === 1);
  if (q.length === 0) return true;
  const head = q[q.length - 1];
  const asked = new Set(nameTokens(query));
  for (const segment of foodName.split(",")) {
    const tokens = nameTokens(segment);
    const at = tokens.indexOf(head);
    if (at < 0) continue;
    const before = tokens.slice(0, at);
    const after = tokens.slice(at + 1);
    if (before.every((t) => asked.has(t) || NAME_MODIFIER_OK.has(t)) &&
        after.every((t) => asked.has(t) || !NAME_TRAILING_REJECT.has(t))) {
      return true;
    }
  }
  return false;
}

/** The food list calls this something else ("hot dog" is a frankfurter), so sharing no word with the name is no mistake. */
export const hasListedName = (query: string): boolean => listedAs(mainFood(query)) !== null;

/** Units that measure weight or volume directly. Every other unit is a count. */
const MASS_OR_VOLUME_UNIT = /^(?:g|grams?|kg|ml|millilit(?:er|re)s?|oz|lbs?|fl oz|ounces?|pounds?)\b/i;
export const MAX_COUNTABLE_QUANTITY = 24;
export const MAX_PLAUSIBLE_GRAMS = 2500;
export const MAX_PLAUSIBLE_KCAL = 3000;

export interface ImplausibleAmount {
  reason: "count" | "grams" | "kcal";
  /** Short follow-up that echoes the amount and asks again. Nothing is logged. */
  followUp: string;
}

function formatWeight(grams: number): string {
  if (grams >= 1000) return `${Number((grams / 1000).toFixed(1))} kg`;
  return `${Math.round(grams)} g`;
}

/**
 * An amount nobody eats in one log line: a countable unit above 24, more than
 * 2,500 g, or one item above 3,000 kcal. Returns the follow-up to show instead
 * of logging, or null when the amount is plausible.
 */
export function implausibleAmount(item: {
  spoken?: string;
  query: string;
  quantity: number;
  unit: string;
  grams: number;
  kcal?: number | null;
}): ImplausibleAmount | null {
  const countable = !MASS_OR_VOLUME_UNIT.test(item.unit.trim());
  const spoken = item.spoken?.trim();
  const label = spoken && spoken.length <= 60 ? spoken : `${Number(item.quantity.toFixed(2))} ${item.query}`;
  // 30 almonds weigh less than one egg.
  const tiny = item.grams > 0 && item.grams / item.quantity < 10 && item.grams <= 250;
  if (countable && !tiny && item.quantity > MAX_COUNTABLE_QUANTITY) {
    return { reason: "count", followUp: t("{label} is about {weight}. How many did you have?", { label, weight: formatWeight(item.grams) }) };
  }
  if (item.grams > MAX_PLAUSIBLE_GRAMS) {
    return { reason: "grams", followUp: t("{label} is about {weight}. How much did you have?", { label, weight: formatWeight(item.grams) }) };
  }
  if (item.kcal != null && item.kcal > MAX_PLAUSIBLE_KCAL) {
    return {
      reason: "kcal",
      followUp: t("{label} comes to about {kcal} kcal. How much did you have?", {
        label,
        kcal: formatNumber(Math.round(item.kcal / 100) * 100),
      }),
    };
  }
  return null;
}

/** Keep household-unit portions realistic for the matched entry: a bowl of a
 *  dense (dry) food is not 250 g, and a "fillet" is not a whole 350 g side. */
function sanePortion(
  food: Food,
  item: VoiceLogParseItem,
  portion: { quantity: number; unit: string; unitGrams: number; grams: number },
): { quantity: number; unit: string; unitGrams: number; grams: number } {
  const unit = item.unit.toLowerCase();
  const kcalPer100 = scaleFood(food, 100).energy ?? 0;
  const qty = item.quantity;
  if (unit === "bowl" && kcalPer100 > 250) {
    const unitGrams = /cereal|granola|muesli|oat/i.test(food.name) ? 45 : 60;
    return { quantity: item.quantity, unit: "bowl", unitGrams, grams: Math.round(qty * unitGrams) };
  }
  // The resolved grams follow the parsed portion. A matched serving size must
  // never multiply a count ("76 eggs" x a 100 g serving = 7600 g).
  if (!item.rough && item.estimatedGrams >= 10 && portion.grams > item.estimatedGrams * 1.8) {
    return {
      quantity: item.quantity,
      unit: item.unit,
      unitGrams: Math.max(1, Math.round((item.estimatedGrams / qty) * 10) / 10),
      grams: Math.round(item.estimatedGrams),
    };
  }
  return portion;
}

/** A cup of wine is a cup, though a glass of it is less. */
const DRINK = /\b(?:wine|champagne|prosecco|ros[eé]|whisk(?:e)?y|bourbon|scotch|rum|vodka)$/i;
const WEIGHED = new Set(["oz", "lb", "ml", "fl oz"]);

/** The food's own serving for the unit that was said, or null when its record has none. */
function ownServing(food: Food, item: VoiceLogParseItem): NamedServing | null {
  const unit = item.unit.trim().toLowerCase();
  if (item.counted) return wholeServing(food, item.query);
  const names = unit === "slice" ? ["slice", "piece"] : unit === "piece" ? ["piece", "slice"] : [unit];
  for (const name of names) {
    const found = servingNamed(food.servings, name);
    if (found) return found;
  }
  return null;
}

/** "A Coke" is one serving of the person's own Coke, not of an ordinary one. Null when a size, weight or other measure was said. */
function savedServing(food: Food, item: VoiceLogParseItem) {
  if (item.unit !== "serving" || ownServing(food, item) || /\b(?:small|medium|large|big|little|tall|grande|venti|jumbo|kids)\b/i.test(item.spoken)) return null;
  const serving = food.servings[0];
  return serving ? { quantity: item.quantity, unit: serving.label, unitGrams: serving.grams, grams: Math.max(1, Math.round(item.quantity * serving.grams)) } : null;
}

function resolvePortion(food: Food, item: VoiceLogParseItem, /** The person's own food: its serving is always right. */ theirs = false): {
  quantity: number;
  unit: string;
  unitGrams: number;
  grams: number;
} {
  const unit = item.unit.trim().toLowerCase();
  if (/^(?:g|grams?)$/.test(unit)) return { quantity: item.quantity, unit: "g", unitGrams: 1, grams: Math.max(1, Math.round(item.quantity)) };
  /** `quantity` of something that weighs `unitGrams`. */
  const portion = (quantity: number, label: string, unitGrams: number) =>
    ({ quantity, unit: label, unitGrams, grams: Math.max(1, Math.round(quantity * unitGrams)) });

  const universal = universalUnitsForFood(food.servings).find((u) => u.shortLabel.toLowerCase() === unit);
  if (universal?.grams && WEIGHED.has(unit)) return portion(item.quantity, universal.label, universal.grams);
  // Counted in the serving as it is printed: 1 pizza is 2 of "1/2 pizza (150 g)", and 3 cookies are 1.5 of "2 cookies".
  const own = ownServing(food, item);
  // Cups and spoons stay what was said, at the weight the label gives them.
  // An empty taco shell is not "a taco": a serving far from an ordinary helping is not one of the food.
  const ratio = own && !theirs && unit === "serving" && !item.rough ? own.serving.grams / own.count / (item.estimatedGrams / item.quantity) : 1;
  if (own && (item.counted ? ratio > 0.55 && ratio < 2 : ratio > 0.75 && ratio < 1.35) && (own.count === 1 || !universal?.grams)) return portion(item.quantity / own.count, own.serving.label, own.serving.grams);
  // Popcorn is not water: a cup of it weighs 8 g, not 237 g.
  if (universal?.grams) return portion(item.quantity, universal.label, (DRINK.test(item.query) ? null : measuredGrams(item.query, unit)) ?? universal.grams);
  if (item.rough && (item.counted ? item.quantity <= 1 : unit === "serving")) {
    const serving = item.counted ? food.servings.find(isPackageServing) : food.servings.find((s) => /\bserving\b/i.test(s.label));
    // "RACC" is the FDA's word for a usual serving.
    if (serving) return portion(item.quantity, /^RACC\b/.test(serving.label) ? "serving" : serving.label, serving.grams);
  }

  const grams = Math.max(1, Math.round(item.estimatedGrams));
  // Small counts keep their exact weight each, so changing the amount stays right.
  const unitGrams = Math.max(0.1, Math.round((item.estimatedGrams / item.quantity) * 10) / 10);
  return { quantity: item.quantity, unit: item.unit || "serving", unitGrams, grams };
}

export interface ResolveVoiceFoodOptions {
  customFoods?: CustomFood[];
  catalogFoods?: readonly Food[];
  offlineOnly?: boolean;
  signal?: AbortSignal;
}

export async function resolveVoiceFoodItems(
  parsedItems: readonly VoiceLogParseItem[],
  options: ResolveVoiceFoodOptions = {},
): Promise<VoiceLogResolvedItem[]> {
  const customFoodsConverted = (options.customFoods ?? []).filter((c) => !c.quickMacro && !c.archived).map(customToFood);
  const customIds = new Set(customFoodsConverted.map((c) => c.id));
  const catalog = options.catalogFoods ?? loadedCatalogFoods() ?? FOODS;
  const pool = [...customFoodsConverted, ...catalog];
  const needsFullCatalog = !options.catalogFoods && !loadedCatalogFoods() && parsedItems.some((item) => !queryFallbacks(item.query, item.unit).some((q) => filterFoods(pool, q, "all", { usual: usualWeightsForQuery(item.query) }).some((hit) => isStrictNameMatch(hit.name, q))));
  const fullCatalog = needsFullCatalog ? await loadCatalog().catch(() => null) : null;

  return Promise.all(
    parsedItems.map(async (item, index): Promise<VoiceLogResolvedItem> => {
      const id = `vitem-${index}-${item.query.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24)}`;
      const usual = usualWeightsForQuery(item.query);
      let matched: Food | null = null;
      let isOnlineMatch = false;

      const candidates = queryFallbacks(item.query, item.unit);
      const pools: Array<readonly Food[]> = [pool];
      if (fullCatalog) pools.push([...customFoodsConverted, ...fullCatalog]);
      let looseMatch: Food | null = null;
      let looseHasAll = false;
      // Exact / word-boundary names win over substring hits; a food whose name
      // only contains the word as a modifier ("Peanut butter" for "butter") is
      // used only when nothing better exists anywhere.
      // A bare "sandwich" is asked about, never guessed: only the person's own
      // custom "Sandwich" counts ("Crackers, wheat, sandwich" is a cracker).
      const genericDish = GENERIC_DISH_ONLY.test(item.query.trim());
      const listedName = listedAs(mainFood(item.query));
      // The person's own "Coke" is their Coke, whatever the food list calls one.
      if (listedName) {
        const theirs = pool.filter((food) => customIds.has(food.id) || usual.has(food.id));
        matched = filterFoods(theirs, item.query, "all", { usual }).find((food) => isStrictNameMatch(food.name, item.query)) ?? null;
      }
      for (const candidateQuery of matched ? [] : candidates) {
        for (const candidatePool of pools) {
          const hits = filterFoods([...candidatePool], candidateQuery, "all", { usual }).filter((hit) => customIds.has(hit.id) || !notWhatWasSaid(hit.name, candidateQuery));
          if (hits.length === 0) continue;
          // The food list's own words need no second guess.
          const listed = candidateQuery === listedName;
          const named = hits.filter((hit) => customIds.has(hit.id) || (!genericDish && (listed ? bestLooseHit([hit], candidateQuery).hasAll : isStrictNameMatch(hit.name, candidateQuery))));
          const strict = named[0];
          if (strict) {
            matched = strict;
            // "Half a pizza" and "a slice of pizza" need a pizza that says what one weighs. The person's own food always stays.
            if (item.rough && (item.counted || item.unit !== "serving") && !knownFood(item.query) && !customIds.has(strict.id) && !usual.has(strict.id) && !ownServing(strict, item)) {
              matched = named.find((hit) => isGenericFood(hit) && isStrictNameMatch(hit.name.split(",")[0]!, candidateQuery) && ownServing(hit, item)) ?? strict;
            }
            break;
          }
          // A later, shorter query whose hit has every word it asked for beats
          // an earlier hit that only shares some of them.
          const loose = bestLooseHit(hits, candidateQuery);
          if (!looseMatch || (loose.hasAll && !looseHasAll)) {
            looseMatch = loose.food;
            looseHasAll = loose.hasAll;
          }
        }
        if (matched) break;
      }
      if (!matched && !genericDish && !options.offlineOnly) {
        try {
          const online = await searchOnlineFoods(item.query, { signal: options.signal });
          if (online.foods.length > 0) {
            matched = online.foods[0];
            rememberBarcodeFood(matched);
            isOnlineMatch = true;
          }
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") throw error;
        }
      }

      // A loose hit still has to be the kind of food that was said: no beef for "garlic naan".
      if (!matched && looseMatch && !genericDish && (looseHasAll || namesTheFood(looseMatch.name, item.query))) matched = looseMatch;

      if (!matched) {
        return {
          id,
          spoken: item.spoken,
          query: item.query,
          quantity: item.quantity,
          unit: item.unit,
          unitGrams: Math.max(0.1, Math.round((item.estimatedGrams / item.quantity) * 10) / 10),
          grams: Math.max(1, Math.round(item.estimatedGrams)),
          checked: false,
          food: null,
          sourceLabel: null,
          calories: null,
          protein: null,
          carbohydrates: null,
          totalFat: null,
        };
      }

      const theirs = customIds.has(matched.id);
      const portion = (theirs ? savedServing(matched, item) : null) ?? sanePortion(matched, item, resolvePortion(matched, item, theirs));
      const scaled = scaleFood(matched, portion.grams);
      const sourceLabel = customIds.has(matched.id)
        ? t("Your custom food")
        : usual.has(matched.id)
          ? t("Your usual")
          : isOnlineMatch
            ? t("Online")
            : matched.source === "usda"
              ? "USDA"
              : t("Label");

      return {
        id,
        spoken: item.spoken,
        query: item.query,
        quantity: portion.quantity,
        unit: portion.unit,
        unitGrams: portion.unitGrams,
        grams: portion.grams,
        checked: true,
        food: matched,
        sourceLabel,
        calories: scaled.energy ?? null,
        protein: scaled.protein ?? null,
        carbohydrates: scaled.carbohydrates ?? null,
        totalFat: scaled.totalFat ?? null,
      };
    }),
  );
}

export interface ParseAndResolveOptions extends ResolveVoiceFoodOptions {
  now?: Date;
}

function unclearPlan(mealSlot: MealId, followUp: string): VoiceLogPlan {
  return { intent: "unclear", mealSlot, reply: followUp, items: [] };
}

export async function parseAndResolveVoiceLog(
  prompt: string,
  options: ParseAndResolveOptions = {},
): Promise<VoiceLogPlan> {
  const now = options.now ?? new Date();
  let parsed: VoiceLogResult | null = null;
  const split = splitTrailingQuestion(prompt);
  if (split.question) {
    const foodPlan = await parseAndResolveVoiceLog(split.food, options);
    return foodPlan.intent === "log_food" ? { ...foodPlan, question: split.question } : foodPlan;
  }

  const route = options.offlineOnly ? null : await consentedAiRoute("foodLog");
  if (route && (typeof navigator === "undefined" || navigator.onLine !== false)) {
    if (!takeVoiceSlot("cloud")) return unclearPlan(inferMealSlotFromText(prompt, now), t(VOICE_LIMIT_MESSAGE));
    try {
      const response = await fetchJson<VoiceLogResult>(route.url, {
        method: "POST",
        headers: route.headers,
        signal: options.signal,
        timeoutMs: 8000,
        body: {
          kind: "voice_log",
          prompt,
          currentHour: now.getHours(),
        },
      });
      if (response && typeof response === "object" && typeof response.intent === "string") {
        parsed = response;
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
    }
  }

  if (parsed && parsed.intent !== "log_food") {
    return {
      intent: parsed.intent,
      mealSlot: inferMealSlotFromText(prompt, now),
      reply: parsed.reply ?? "",
      items: [],
    };
  }

  const local = parseFoodLogLocally(prompt, now, options.customFoods?.map((food) => food.name));
  const localOrCloud = parsed && parsed.intent === "log_food" && Array.isArray(parsed.items) && parsed.items.length > 0
    ? {
        intent: "log_food" as const,
        mealSlot: parsed.mealSlot
          ? resolveLogMeal(getMealConfig(), parsed.mealSlot as VoiceLogMealSlot)
          : inferMealSlotFromText(prompt, now),
        items: parsed.items,
        reply: parsed.reply || t("Got it — check these portions and tap Log."),
      }
    : local;

  // Local and cloud items are checked the same way: an absurd count or weight is
  // asked about, never logged.
  for (const item of localOrCloud.items) {
    const implausible = implausibleAmount({
      spoken: item.spoken,
      query: item.query,
      quantity: item.quantity,
      unit: item.unit,
      grams: item.estimatedGrams,
    });
    if (implausible) return unclearPlan(localOrCloud.mealSlot, implausible.followUp);
  }

  const resolvedItems = localOrCloud.items.length > 0
    ? await resolveVoiceFoodItems(localOrCloud.items, options)
    : [];

  // Second gate on the matched portions: a food whose grams or kcal are absurd
  // for the amount asked is not logged either.
  for (const item of resolvedItems) {
    if (!item.checked || !item.food) continue;
    const implausible = implausibleAmount({
      spoken: item.spoken,
      query: item.query,
      quantity: item.quantity,
      unit: item.unit,
      grams: item.grams,
      kcal: item.calories,
    });
    if (implausible) return unclearPlan(localOrCloud.mealSlot, implausible.followUp);
  }

  return {
    intent: "log_food",
    mealSlot: localOrCloud.mealSlot,
    reply: localOrCloud.reply,
    items: resolvedItems,
  };
}
