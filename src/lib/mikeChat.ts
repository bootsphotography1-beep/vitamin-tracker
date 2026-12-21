import { lowerInSentence, msg, t } from "../i18n";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import { FOOD_SCALE_GUIDE } from "../data/measuringGuides";
import { recordMeasuringGuideOpened } from "./gettingStartedModel";
import { mikeAnswersEnabled, mikeRecipesEnabled } from "./mikeFeatures";
import { FOODS } from "../data/foods";
import { MICRONUTRIENT_EDUCATION } from "../data/micronutrientEducation";
import { DETAIL_NUTRIENT_IDS, NUTRIENTS, NUTRIENT_MAP, type NutrientId } from "../data/nutrients";
import { EXCLUSION_LABELS } from "./allergens";
import {
  checkAppleIntelligenceAvailability,
  generateAppleIntelligenceChatReply,
  generateAppleIntelligenceRecipeReply,
  type AppleIntelligenceHistoryTurn,
} from "./appleIntelligence";
import { didFoodModeSwitch, foodModeLabel, foodModeMealSlot, normalizeFoodMode } from "./foodModes";
import { formatNumber, groupThousands } from "./format";
import {
  askMikeConversation,
  explicitAppAction,
  guardConversationReply,
  isFoodFactQuestion,
  isGeneralTask,
  isGeneralThread,
  mentionsNutritionOrFood,
} from "./mikeConversation";
import { mealMoment, mealMomentTags, mikeNow, remainingKcal, suggestionCalorieCap } from "./mikeMealMoment";
import {
  askMikeCloudCoach,
  CALORIE_AMOUNT_PATTERN,
  askMikeForRecipes,
  historyForActiveMode,
  parseRecipeIntent,
  textViolatesPreferences,
  UNVERIFIED_NUTRITION,
  type AskMikeRecipesParams,
  type AskMikeRecipesReply,
  type MikeRecipeSuggestion,
} from "./mikeRecipeAssistant";
import type { DayTotals, MealSlot } from "./nutrition";
import type { NutritionTargets } from "./nutritionTargets";
import { matchesPreferences } from "./recommendations";

export interface MikeChatContext {
  foodNames: readonly string[];
  totals: DayTotals["totals"];
  targets: NutritionTargets | null;
  lowNutrients: readonly NutrientId[];
  /** Where the energy target came from. Undefined keeps the pre-basis
   *  behaviour exactly as it was; "reference" is the general 2,000 kcal
   *  population figure, "manual" is a calorie goal the person set themselves
   *  (not a calculated recommendation), and "none" means track-only (no
   *  calorie target). */
  energyBasis?: "personalized" | "manual" | "reference" | "none";
  /** Day tags (sick, travel…) plus the time of day, as short phrases. */
  dayContext?: readonly string[];
  weeklyPlanDay?: {
    dateKey: string;
    dayLabel: string;
    targetKcal: number;
    plannedKcal: number;
    remainingKcal: number;
    mealSlot?: MealSlot;
    replaceTitle?: string;
    replaceKcal?: number;
  };
}

type ChatParams = AskMikeRecipesParams & {
  context: MikeChatContext;
  previousRecipeIds?: readonly string[];
  /** The clock Mike reads the time of day from (tests pin it). */
  now?: Date;
  /** false: no time-of-day meal slot or calorie ceiling (default true). */
  timeAware?: boolean;
  /** true: the normal chat entry points (chat page, desktop Mike). General
   *  tasks and ordinary conversation reach the real model reply; explicit app
   *  asks keep their shortcuts. Every other caller stays on the legacy path. */
  conversation?: boolean;
};

const MACROS = ["energy", "protein", "carbohydrates", "totalFat"] as const;
const NUTRIENT_ALIASES: Partial<Record<NutrientId, string[]>> = {
  energy: ["calorie", "calories", "kcal"],
  carbohydrates: ["carbs", "carb", "carbohydrate"],
  totalFat: ["fat", "fats"],
  fiber: ["fibre", "dietary fiber"],
  folateDfe: ["folate", "folic acid"],
};
const MACRO_ROLES: Partial<Record<NutrientId, string>> = {
  protein: msg("Protein supplies amino acids your body uses to build and repair tissue."),
  carbohydrates: msg("Carbohydrates supply energy. Fiber-rich carbohydrate foods can also support digestion."),
  totalFat: msg("Fat supplies energy, provides essential fatty acids, and helps you absorb fat-soluble vitamins."),
  fiber: msg("Fiber helps keep digestion regular. Some types of fiber also help feed the bacteria in your gut."),
};
const ONLY_GREETING = /^(?:hi|hello|hey|yo|good morning|good afternoon|good evening)(?:[ ,]+mike)?(?:[ ,]+(?:what['’]?s up|how are you))?[?!. ]*$/i;
const ONLY_THANKS = /^(?:thanks|thank you|thx)(?:[ ,]+mike)?[!. ]*$/i;
/**
 * Meal slots and everyday foods that show WHAT the person wants to eat.
 *
 * Used as a shared source so the "looking for …" and "craving …" rules and
 * the recipe matcher all speak about the same food vocabulary.
 */
const FOOD_WORDS =
  "breakfast|brunch|lunch|dinner|supper|snacks?|meal|dish|bowl|plate|pasta|noodles?|salad|" +
  "sandwich|wrap|curry|stew|soup|rice|chicken|turkey|beef|pork|lamb|salmon|tuna|fish|" +
  "shrimp|prawn|tofu|tempeh|eggs?|lentils?|chickpeas?|beans?|quinoa|oats?|yogurt|cheese|" +
  "avocado|sweet\\s+potato|potato|banana|apple|berries|nuts?|peanut|olive\\s+oil";
const RECIPE_REQUEST =
  /\brecipes?\b|\b(?:what|something|anything)\s+(?:(?:should|could|can) (?:i|we) )?(?:to )?(?:eat|cook|make|with)\b|\b(?:ideas?|suggestions?)\s+(?:for|with)\s+\w|\b(?:breakfast|lunch|dinner|snack|meal|dish|pasta|bowl)\s+(?:ideas?|suggestions?)\b|\b(?:quick|easy|protein|vegan|vegetarian|healthy|simple|light|cozy|warm|cold|min)\b.{0,60}\b(?:breakfast|lunch|dinner|snacks?|meal|dish|bowl)\b|\b(?:suggest|recommend|give me|plan)\b.{0,40}\b(?:breakfast|lunch|dinner|snacks?|meal|dish)\b/i;
const REFINE_RECIPE = /^(?:another|what else|something else|make (?:it|that)|how about|instead|quicker|faster|dairy[- ]free|gluten[- ]free|vegan|vegetarian|more|next|different|new(?: ones?)?|fresh(?: ones?)?)\b/i;
/** Short follow-ups that ask Mike to run the newly selected food mode. */
const MODE_CONTINUATION = /^(?:another|what else|something else|what now|what about now|how about now|now|more|next|different|new(?: ones?)?|fresh(?: ones?)?|again|try again|try now|ok(?:ay)?\s+(?:try again|go)|go(?: ahead)?|show me|give me(?: one| some| another)?|ok(?:ay)?|yes|sure|please|same)\??$/i;
/** A standalone food, dish or cuisine word when a specific food mode is active. */
const FOOD_OR_CUISINE = new RegExp(
  `\\b(?:${FOOD_WORDS}|mexican|italian|indian|japanese|thai|greek|chinese|french|mediterranean|spanish|moroccan|turkish|vietnamese|korean|american|spicy|sweet|savory|savoury)\\b`,
  "i",
);
const CAPABILITY_REQUEST = /\b(?:what can you (?:do|help)|how can you help|what do you do)\b/i;
const COOKING_TIP_REQUEST = /\b(?:how (?:do|can|should|to)|tips?|meal prep|prep ahead)\b/i;
/** A meal request that carries its own calorie budget ("500 cal breakfast",
 *  "breakfast around 600 calories") is still a recipe request. */
const RECIPE_MEAL_WORD = "\\b(?:breakfast|lunch|dinner|snacks?|meal|dish|bowl)\\b";
const CALORIE_MEAL_REQUEST = new RegExp(
  `${CALORIE_AMOUNT_PATTERN}[^?!]{0,30}${RECIPE_MEAL_WORD}|${RECIPE_MEAL_WORD}[^?!]{0,30}${CALORIE_AMOUNT_PATTERN}`, "i",
);
/** An explicit request for FACTS about a nutrient, macro or ingredient. */
const EDUCATION_REQUEST =
  /\b(?:what (?:is|does|are)|role|benefits?|good sources?|rich in|foods (?:with|high in)|why (?:do|is)|how does|(?:tell|explain|describe)\s+(?:me\s+)?about|learn(?:ing)?\s+about|know\s+about|info(?:rmation)?\s+(?:on|about))\b/i;
/**
 * The person is on the hunt for something to eat.
 *
 * "Looking for a good dinner", "want something high protein", "need a
 * filling post-workout meal", "craving pasta under 600 cals" — every one of
 * these is a MEAL request and must never fall through to a textbook
 * definition.
 */
const FOOD_DESIRE =
  /\b(?:looking\s+for|want(?:ing|s)?|need(?:ing|s)?|craving|hungry(?:\s+for)?|in\s+the\s+mood\s+for|gotta\s+(?:have|eat)|give\s+me|show\s+me|find\s+me|pick\s+me|serve\s+up|fix\s+me)\b/i;
/** A meal slot, a food, or a macro the person named. */
const MEAL_SIGNAL = new RegExp(
  `\\b(?:${FOOD_WORDS}|protein|carbs?|carbohydrates?|fats?|fib(?:er|re)|calories?|kcals?|cals?|iron|calcium|magnesium|zinc|potassium|folate|vitamins?)\\b`,
  "i",
);
/** A macro or calorie budget, in ANY word order. */
const MACRO_BUDGET =
  /\b\d{1,4}\s*(?:kcals?|calories?|cals?)\b|\b\d{1,4}\s*(?:g|grams?)?\s*(?:protein|carbs?|carbohydrates?|fat|fats|fiber|fibre)\b|\b(?:high|low|less|more|under|over|at\s+most|at\s+least|max(?:imum)?|min(?:imum)?|around|about|no\s+more\s+than|less\s+than|more\s+than)\s+(?:in\s+)?(?:protein|carbs?|carbohydrates?|fat|fats|fiber|fibre)\b/i;
/** A meal slot on its own ("dinner", "breakfast"). */
const MEAL_SLOT = /\b(?:breakfast|brunch|lunch|dinner|supper|snacks?|meal|dish|bowl)\b/i;
const DIARY_REQUEST =
  /\b(?:how (?:am|did) i (?:doing|do)|my (?:diary|progress|log|intake|nutrition|macros)|today'?s (?:diary|progress|log|intake|nutrition|macros)|how much|how many|did i (?:eat|log|have|get)|what (?:have|did) i (?:eat|log|have|get)|what (?:have i|did i) logged?|calories? (?:today|eaten)|progress|logged)\b/i;
/** A plain question about the daily calorie goal — never a meal request. */
const DAILY_TARGET_REQUEST =
  /\b(?:what(?:['’]?s|\s+is)\s+(?:my\s+)?(?:(?:daily|a)\s+)?(?:calorie\s+|calories\s+|energy\s+)?(?:target|goal)\b|(?:(?:my\s+)?daily\s+)?calorie\s+(?:target|goal)\b|how\s+many\s+calories\s+should\s+i\s+(?:be\s+)?(?:eat|eating|consume|consuming|have|aim\s+for)\b|how\s+many\s+calories\s+(?:a|per)\s+day\s+should\s+i\s+(?:be\s+)?(?:eat|eating)\b)/i;
/** "calories left", "what's remaining", "how much to go". A bare "to go" is
 *  everyday speech ("I have to go straight to work"), not a diary question. */
const REMAINING_REQUEST =
  /\b(?:left|remaining)\b|\b(?:calories?|kcals?|cals?|protein|carbs?|carbohydrates?|fat|fats|fiber|fibre|macros?|goal|target)\s+to\s+go\b|\bhow\s+(?:much|many)\b[^.?!]*\bto\s+go\b/i;
const GAP_REQUEST = /\b(?:what am i (?:low on|low in|missing)|(?:nutrient|vitamin|mineral) gaps?|low (?:nutrients?|vitamins?|minerals?))\b/i;
const SWAP_REQUEST = /\b(?:swap|substitute|replacement|replace|alternatives?|instead of)\b/i;
const EXCLUSION_ITEM =
  "(?:dairy|milk|lactose|cheese|butter|cream|eggs?|fish|seafood|meat|peanuts?|(?:tree[- ]?)?nuts?|gluten|wheat)";
const EXCLUSION_LIST = new RegExp(
  `\\b(?:without|no|avoid(?:ing)?|skip(?:ping)?|free\\s+(?:of|from)|allergic\\s+to|allergy\\s+to|intolerant\\s+to|(?:can['’]?t|cannot|don['’]?t|do\\s+not)\\s+(?:eat|have|tolerate))\\s+(${EXCLUSION_ITEM}(?:\\s*(?:,|\\/|\\band\\b|\\bor\\b|\\bnor\\b)\\s*${EXCLUSION_ITEM})*)\\b`,
  "gi",
);
const PERSISTENT_ALLERGY = /\b(?:allergic|allergy|intolerant|celiac|(?:can['’]?t|cannot|don['’]?t|do\s+not)\s+(?:eat|have|tolerate)|i['’]?m\s+(?:\w+[- ])?free|i\s+avoid|(?:dairy|egg|gluten|nut|peanut|fish|meat)[- ]free\s+(?:diet|here|for\s+me)|no\s+\w+\s+for\s+me)\b/i;

const FOOD_EXCLUSIONS: ReadonlyArray<[RegExp, ExclusionTag]> = [
  [/\b(?:dairy[- ]free|no dairy|without dairy|without milk|without lactose|without cheese|without butter|without cream|lactose intolerant|dairy allergy|milk allergy)\b/i, "dairy"],
  [/\b(?:egg[- ]free|no eggs?|without eggs?|egg allergy)\b/i, "eggs"],
  [/\b(?:fish[- ]free|no fish|without fish|without seafood|fish allergy|seafood allergy)\b/i, "fish"],
  [/\b(?:meat[- ]free|no meat|without meat)\b/i, "meat"],
  [/\b(?:peanut[- ]free|no peanuts?|without peanuts?|peanut allergy)\b/i, "peanuts"],
  [/\b(?:(?:tree[- ]?)?nut[- ]free|no (?:tree )?nuts?|without (?:tree )?nuts?|tree[- ]?nut allergy|nut allergy)\b/i, "treeNuts"],
  [/\b(?:nut[- ]free|no nuts?|without nuts?|nut allergy)\b/i, "peanuts"],
  [/\b(?:gluten[- ]free|no gluten|without gluten|without wheat|gluten allergy|gluten[- ]intolerant|gluten intolerance|gluten sensitivity|intolerant to gluten|celiac|coeliac)\b/i, "gluten"],
];

/**
 * Talk ABOUT eating, work or the day — not a request for food or a diary read.
 *
 * "I keep skipping lunch when work gets busy", "should I just skip dinner?",
 * "I just want to talk about something": the meal words in them are context,
 * so Mike answers as a coach. An explicit ask ("lunch ideas", "what should I
 * eat for dinner", a calorie budget) is never treated as talk.
 */
const COACHING_TALK =
  /\bskip(?:s|ped|ping)?\s+(?:(?:a|my|the|every|that|this|another|some)\s+)?(?:breakfast|lunch|dinner|supper|snacks?|meals?|eating)\b|\bskip\s+(?:it|that)\b|\bmiss(?:ed|ing)?\s+(?:a\s+|my\s+|the\s+)?(?:breakfast|lunch|dinner|meals?)\b|\btalk(?:ing)?\s+(?:about|to|with)\b|\b(?:just\s+)?(?:want|wanna|need)\s+to\s+(?:talk|chat|vent)\b|\b(?:go(?:ing)?|head(?:ing)?|rush(?:ing)?)\s+(?:straight|right)\s+(?:to|into)\b|\b(?:gets?|getting|too|so|really)\s+busy\b|\bno\s+time\s+(?:to|for)\b|\b(?:i|we)\s+(?:keep|kept|always|never|usually|often|tend\s+to|forget|forgot|struggle)\b/i;

/** "I eat dinner late", "my dinner is always late", "do I need to eat
 *  breakfast?": a first-person statement or question about eating. A food
 *  desire ("I want something quick") is still a request. */
const COACHING_STATEMENT = /^(?:i|we|my)\b/i;
const COACHING_QUESTION = /^(?:(?:do|should|am|can|must)\s+(?:i|we)\b|(?:does|is|why)\s+)/i;
const ASKS_FOR_IDEAS = /\b(?:ideas?|suggest\w*|recommend\w*|recipes?)\b/i;

/** A line that is coaching talk and carries no explicit request for food. */
function isCoachingTalk(trimmed: string): boolean {
  if (hasRealMealSignal(trimmed)) return false;
  if (COACHING_TALK.test(trimmed)) return true;
  if (ASKS_FOR_IDEAS.test(trimmed)) return false;
  return COACHING_QUESTION.test(trimmed) || (COACHING_STATEMENT.test(trimmed) && !FOOD_DESIRE.test(trimmed));
}

const DIET_WORD = "(vegan|vegetarian|veggie|plant[- ]based)";
const NEGATED_DIET = new RegExp(
  `\\b(?:not|no\\s+longer|never|isn['’]?t|aren['’]?t|stopped\\s+being|quit\\s+being|actually\\s+not)\\s+(?:a\\s+|eating\\s+|really\\s+|strictly\\s+)?${DIET_WORD}\\b|\\b${DIET_WORD}\\s+(?:no\\s+more|anymore|any\\s+more)\\b|\\b(?:actually|now)[, ]+(?:i|we)\\s+(?:do\\s+)?eat\\s+(?:meat|chicken|fish)\\b`,
  "i",
);
/** A diet the person says is theirs, not just a word in a recipe request. */
const DIET_STATEMENT = new RegExp(
  `\\b(?:(?:i['’]?m|i\\s+am|we['’]?re|we\\s+are)\\s+(?:(?:now|also|still|mostly|currently|strictly|fully|a|an|on\\s+a|pretty\\s+much|basically|lacto[- ]ovo|lacto|ovo)\\s+)*|(?:i|we)\\s+(?:eat|follow|only\\s+eat|stick\\s+to|stay)\\s+(?:(?:a|mostly|only|strictly)\\s+)*|(?:going|gone|went|become|became)\\s+|as\\s+a\\s+|my\\s+diet\\s+is\\s+|(?:from\\s+now\\s+on|going\\s+forward|all\\s+my\\s+meals?|always)[^.?!]{0,24}?\\b)${DIET_WORD}\\b|\\b${DIET_WORD}\\s+(?:here|diet|only|for\\s+me)\\b|\\b(?:i|we)\\s+(?:don['’]?t|do\\s+not|never)\\s+eat\\s+(?:any\\s+)?(?:meat|animal\\s+products)\\b|\\bno\\s+meat\\s+for\\s+me\\b`,
  "i",
);

const DIET_RANK: Record<DietPattern, number> = { none: 0, vegetarian: 1, vegan: 2 };

/** The diet the person stated across the chat, oldest to newest, so a later
 *  turn corrects an earlier one ("I'm vegetarian" … "actually I'm vegan" …
 *  "I'm not vegetarian anymore"). null when nothing was stated. */
function chatStatedDiet(turns: readonly string[]): DietPattern | null {
  let stated: DietPattern | null = null;
  for (const turn of turns) {
    const negated = NEGATED_DIET.test(turn);
    if (negated) stated = "none";
    // "I'm not vegetarian, I'm vegan": the correction names the new diet.
    if (DIET_STATEMENT.test(turn) && !(negated && !/\b(?:i['’]?m|i\s+am|we['’]?re)\s+(?:now\s+|actually\s+|just\s+)?(?:a\s+)?(?:vegan|vegetarian|veggie|plant[- ]based)\b/i.test(turn))) {
      stated = /\b(?:vegan|plant[- ]based)\b/i.test(turn) ? "vegan" : "vegetarian";
    }
  }
  return stated;
}

function nutrientFromPrompt(prompt: string): NutrientId | undefined {
  const words = ` ${withoutIdiomaticWords(prompt).toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return NUTRIENTS.find(({ id, label }) =>
    !DETAIL_NUTRIENT_IDS.has(id) &&
    [label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(), ...(NUTRIENT_ALIASES[id] ?? [])]
      .some((term) => words.includes(` ${term} `)),
  )?.id;
}

function applyRequestPreferences(params: ChatParams, text: string) {
  const exclusions = new Set(params.exclusions);
  const priorAllergies = previousUserTurns(params.history).filter((turn) => PERSISTENT_ALLERGY.test(turn));
  const fullText = [text, ...priorAllergies].join(" ");
  const namedExclusions = [...fullText.matchAll(EXCLUSION_LIST)].flatMap(([, list]) =>
    list.split(/\s*(?:,|\/|\band\b|\bor\b|\bnor\b)\s*/i).map((name) => `without ${name}`),
  );
  const constraintText = [fullText, ...namedExclusions].join(" ");
  for (const [pattern, tag] of FOOD_EXCLUSIONS) {
    if (pattern.test(constraintText)) exclusions.add(tag);
  }
  // A diet stated earlier in THIS chat stays in force for later requests; a
  // later correction wins, and the saved profile is never loosened.
  const stated = chatStatedDiet([...previousUserTurns(params.history)].reverse().concat(text));
  let diet: DietPattern = params.diet;
  if (stated && DIET_RANK[stated] > DIET_RANK[diet]) diet = stated;
  if (!NEGATED_DIET.test(text)) {
    if (/\bvegan\b/i.test(text)) diet = "vegan";
    else if (diet === "none" && /\bvegetarian\b/i.test(text)) diet = "vegetarian";
  }
  return { diet, exclusions: [...exclusions] };
}

function diaryAmount(ctx: MikeChatContext, id: NutrientId): string {
  const { label, unit, sum, complete } = ctx.totals[id];
  const name = id === "energy" ? t("Calories") : t(label);
  if (sum == null) return t("{name}: no data", { name });
  const target = MACROS.find((macro) => macro === id);
  const targetAmount = target && ctx.targets?.[target];
  const targetText = complete && targetAmount != null ? t(" of {amount} {unit}", { amount: formatNumber(targetAmount, unit), unit }) : "";
  return t("{name}: {amount} {unit}{target}", {
    name,
    amount: formatNumber(sum, unit),
    unit,
    target: complete ? targetText : t(" (partial)"),
  });
}

function remaining(ctx: MikeChatContext, id: NutrientId | undefined): string {
  if (!ctx.foodNames.length) return t("Nothing logged today yet. Add a meal to see what’s left.");
  const metric = id == null ? "energy" : MACROS.find((macro) => macro === id);
  const target = metric && ctx.targets?.[metric];
  if (metric === "energy" && ctx.energyBasis === "none") {
    const { sum, complete, unit } = ctx.totals.energy;
    const logged = complete && sum != null ? t(" You’ve logged {amount} {unit} today.", { amount: formatNumber(sum, unit), unit }) : "";
    return t("You’re in track-only mode, so there’s no calorie target.{logged}", { logged });
  }
  if (!metric || target == null) return t("There’s no target set for that in your nutrition profile.");
  const { label, sum, complete, unit } = ctx.totals[metric];
  const name = metric === "energy" ? t("calories") : lowerInSentence(t(label));
  if (!complete || sum == null) {
    return t("Some logged foods are missing {name} data, so I can’t tell how much is left.", { name });
  }
  const difference = target - sum;
  const isReference = metric === "energy" && ctx.energyBasis === "reference";
  if (isReference) {
    const hint = t("Add your age, height, weight, sex and activity in your profile for a personalized target.");
    return difference < 0
      ? t("Your log is {amount} {unit} above the general 2,000 kcal reference today. {hint}", { amount: formatNumber(-difference, unit), unit, hint })
      : t("About {amount} {unit} left against the general 2,000 kcal reference today. {hint}", { amount: formatNumber(difference, unit), unit, hint });
  }
  return difference < 0
    ? t("Your log is {amount} {unit} above your {name} target today.", { amount: formatNumber(-difference, unit), unit, name })
    : t("About {amount} {unit} left toward your {name} target today.", { amount: formatNumber(difference, unit), unit, name });
}

/** The honest answer to "what is my daily calorie target?" — a population
 *  reference is never dressed up as a personal goal. */
function dailyTargetReply(ctx: MikeChatContext): string {
  if (ctx.energyBasis === "none") {
    return t("You’re in track-only mode, so I don’t set a calorie target. I’ll keep tracking what you log.");
  }
  const energy = ctx.targets?.energy;
  if (ctx.energyBasis === "reference" || energy == null) {
    return t("I can’t personalize that yet: add your age, height, weight, sex and activity in your profile. Until then the general reference is 2,000 kcal a day, which is a population reference, not your personal goal.");
  }
  if (ctx.energyBasis === "manual") {
    return t("Your daily calorie goal is {energy} kcal, the number you set yourself. I use it as it is, and it stays the same when your weight or activity changes.", { energy: groupThousands(Math.round(energy)) });
  }
  return t("Your daily target is about {energy} kcal, estimated from your profile and activity. It’s a general suggestion, not medical advice.", { energy: groupThousands(Math.round(energy)) });
}

function diarySummary(ctx: MikeChatContext): string {
  if (!ctx.foodNames.length) return t("No foods logged yet today. Log a meal to see your progress.");
  const foods = [...new Set(ctx.foodNames)];
  const listed = foods.slice(0, 6).join(", ");
  const more = foods.length > 6 ? t(" and {count} more", { count: foods.length - 6 }) : "";
  return t("Today you logged {foods}{more}.\n{amounts}", {
    foods: listed,
    more,
    amounts: MACROS.map((id) => diaryAmount(ctx, id)).join("\n"),
  });
}

function foodSources(id: NutrientId, diet: DietPattern, exclusions: ExclusionTag[]): string[] {
  const candidates = FOODS.filter((food) =>
    (food.per100g[id] ?? 0) > 0 && matchesPreferences(food, diet, exclusions),
  ).sort((a, b) => (b.per100g[id] ?? 0) - (a.per100g[id] ?? 0));
  return [...new Set(candidates.map((food) => food.name))].slice(0, 4);
}

function education(id: NutrientId, diet: DietPattern, exclusions: ExclusionTag[], includeRole: boolean): string {
  const role = MICRONUTRIENT_EDUCATION[id]?.role ?? MACRO_ROLES[id];
  const sources = foodSources(id, diet, exclusions);
  const sourceLine = sources.length > 0
    ? t("Sources that fit your preferences include {sources}.", { sources: sources.join(", ") })
    : t("I couldn’t find a verified source of {nutrient} that fits your preferences.", { nutrient: lowerInSentence(t(NUTRIENT_MAP[id].label)) });
  const body = includeRole && role ? t("{role} {sourceLine}", { role: t(role), sourceLine }) : sourceLine;
  // Facts first; only offer meal suggestions while recipes are enabled.
  return mikeRecipesEnabled() ? t("{body} Want me to pull up a few meals rich in it?", { body }) : body;
}

function cookingTip(prompt: string): string | undefined {
  if (/\btofu\b/i.test(prompt)) return t("Pat firm tofu dry, cut it into even pieces, and give it room in the pan so the edges can brown.");
  if (/\b(?:vegetables?|broccoli|cauliflower|carrots?|roast(?:ing)?)\b/i.test(prompt)) {
    return t("For better browning, cut the vegetables evenly, dry the surface, and spread them in a single layer with room between the pieces.");
  }
  if (/\b(?:rice|quinoa|grains?)\b/i.test(prompt)) return t("Rinse the grains, follow the package’s water ratio, then let them rest covered before fluffing.");
  if (/\b(?:beans?|lentils?)\b/i.test(prompt)) return t("Simmer until tender before adding acidic ingredients. If you’re using canned beans, drain and rinse them first.");
  if (/\b(?:meal prep|faster|quicker|prep ahead|busy week)\b/i.test(prompt)) {
    return t("Prep one base and a few toppings ahead. Use leftovers for the next meal and add herbs or a squeeze of lemon when you serve it.");
  }
  return undefined;
}

function swapIdea(prompt: string, diet: DietPattern, exclusions: ExclusionTag[]): string {
  const choices = /\b(?:milk|cream|butter|dairy|cheese|yogurt)\b/i.test(prompt)
    ? [["tofu", msg("blend silken tofu into the sauce")], ["avocado", msg("mash avocado for a creamy topping")]]
    : /\b(?:chicken|meat|fish|tuna|beef)\b/i.test(prompt)
      ? [["tofu", msg("try firm tofu for a browned, bite-sized swap")], ["chickpeas", msg("try chickpeas for a hearty filling")]]
      : /\b(?:bread|pasta|wheat|gluten)\b/i.test(prompt)
        ? [["brown rice", msg("try cooked brown rice as the base")], ["quinoa", msg("try quinoa as the base")]]
        : [];
  const swap = choices.find(([name]) =>
    FOODS.some((food) => food.name.toLowerCase().includes(name) && matchesPreferences(food, diet, exclusions)),
  );
  return swap
    ? t("For that swap, {swap}. Tell me what you’re making and I can help with the texture or seasoning.", { swap: t(swap[1]) })
    : t("What ingredient are you replacing, and what are you making?");
}

function previousUserTurns(history: readonly AppleIntelligenceHistoryTurn[] = []): string[] {
  return history.filter((turn) => turn.role === "user").map((turn) => turn.text).reverse();
}

/** A past-tense eating remark ("I had eggs for breakfast") is a diary note,
 *  not a request for ideas. */
const PAST_MEAL_REMARK = /\b(?:i|we)\s+(?:had|ate|eaten|cooked|made|logged|skipped|finished)\b/i;

/**
 * Whether a prompt asks for meal ideas at all.
 *
 * A prompt that names a meal, a slot or a goal word is a meal request — the
 * same rule the "what are you looking for?" selector used to gate, now
 * applied to every request so a bare "apple snack" still reaches the search.
 *
 * Mike is a MEAL coach, so a request that carries a food desire ("looking
 * for", "craving", "need"), a meal slot or a macro budget is always a meal
 * request — never a nutrient lecture.
 */
function isNonRecipePrompt(trimmed: string): boolean {
  return (
    ONLY_GREETING.test(trimmed) ||
    ONLY_THANKS.test(trimmed) ||
    CAPABILITY_REQUEST.test(trimmed) ||
    DIARY_REQUEST.test(trimmed) ||
    GAP_REQUEST.test(trimmed) ||
    EDUCATION_REQUEST.test(trimmed) ||
    SWAP_REQUEST.test(trimmed) ||
    PAST_MEAL_REMARK.test(trimmed) ||
    COOKING_TIP_REQUEST.test(trimmed)
  );
}

/* ---- Helpful local answers for vague, silly and off-topic questions ---- */

const LOST_PROMPT =
  /\b(?:i\s*(?:do\s*not|don['’]?t)\s+know\s+what\s+i['’]?m\s+doing|(?:i['’]?m|i\s+am|i\s+feel|feeling)\s+(?:so\s+|really\s+|totally\s+)?(?:lost|confused|overwhelmed|stuck|clueless)|where\s+(?:do|should)\s+i\s+(?:even\s+)?(?:start|begin)|how\s+do\s+i\s+(?:even\s+)?(?:start|begin|get\s+started)|(?:help\s+me|i\s+need\s+help|please\s+help)|no\s+idea\s+what|i['’]?m\s+(?:new|a\s+mess)|what\s+am\s+i\s+doing|how\s+does\s+this\s+(?:work|app))\b/i;
const LLM_TASK =
  /\b(?:write|draft|generate|compose|debug|fix|build)\b[^.?!]{0,40}\b(?:code|script|program|function|python|javascript|typescript|react|html|css|sql|app|website|essay|poem|story|song|letter|email|resume|cover letter|paper|homework)\b|\b(?:python|javascript|react|typescript)\s+(?:script|code|function|component|app)\b/i;
const LEGAL_MONEY =
  /\b(?:lawsuit|lawyer|legal advice|sue\s+(?:my|him|her|them)|tax(?:es)?\b|invest(?:ing|ment)?|stocks?|crypto|bitcoin|mortgage|loan|divorce)\b/i;
const SILLY_PROMPT =
  /\b(?:cereal\s+a\s+soup|penguins?|yawn(?:s|ing)?|sky\s+(?:is\s+)?blue|am\s+i\s+a\s+(?:potato|banana|robot|toaster)|midnight|hotdog\s+a\s+sandwich|pineapple\s+on\s+pizza|meaning\s+of\s+life|are\s+you\s+(?:a\s+)?(?:robot|real|human|alive)|tell\s+me\s+a\s+joke|knock\s+knock|lol|haha)\b/i;
const LIFE_TOPIC =
  /\b(?:stress(?:ed)?|anxious|anxiety|overwhelm(?:ed|ing)?|burn(?:ed|t)?\s*out|work(?:ing)?|boss|deadline|sleep(?:ing)?|insomnia|can['’]?t\s+sleep|tired|exhausted|focus|concentrat\w*|procrastinat\w*|motivat\w*|habits?|routine|productiv\w*|weather|rain(?:ing)?|cold\s+outside|hot\s+out|dog|cat|puppy|kitten|pet|chores?|clean(?:ing)?|laundry|dishes|move|moving|commute|bored|lonely|sad|angry|mood|exam|study(?:ing)?|friend|date|travel|trip)\b/i;
const QUESTIONISH = /\?\s*$|^(?:why|what|how|can|could|should|is|are|does|do|did|will|would|who|when|where|which|help|i\b|i['’]m|my\b|write|tell)\b/i;

/**
 * A stated food desire, not an obligation question: "Do I need to eat
 * breakfast?" asks whether to eat, it does not ask Mike for a meal.
 */
const OBLIGATION_QUESTION =
  /^(?:do|does|should|am|can|must)\s+(?:i|we)\s+(?:really\s+|actually\s+)?need\s+(?:to\b|(?:a\s+|an\s+|any\s+|my\s+)?(?:breakfast|brunch|lunch|dinner|supper|snacks?|meals?)\b)/i;
function desiresFood(trimmed: string): boolean {
  return FOOD_DESIRE.test(trimmed) && !OBLIGATION_QUESTION.test(trimmed);
}

/**
 * A stated allergy, intolerance or avoidance ("I'm allergic to eggs", "I avoid
 * dairy", "my son is allergic to peanuts"): a fact about the person that Mike
 * carries into later suggestions, never a food to log.
 */
const RESTRICTION_STATEMENT = new RegExp(
  `\\b(?:allerg(?:ic|y|ies)|intoleran(?:t|ce)|celiac|coeliac)\\b|^(?:i|we)\\s+(?:always\\s+|usually\\s+|also\\s+)?avoid\\s+${EXCLUSION_ITEM}\\b`,
  "i",
);

export function isStatedRestriction(line: string): boolean {
  return RESTRICTION_STATEMENT.test(line.trim());
}

/** The exclusion's word as it reads inside a sentence, translated when
 *  lib/allergens marks its labels for translation. */
function exclusionWord(tag: ExclusionTag): string {
  const label = EXCLUSION_LABELS[tag] ?? tag;
  return lowerInSentence(t(label));
}

/** Mike's answer to a stated allergy: say what he will actually do. */
function restrictionReply(prompt: string): string {
  const tags = new Set<ExclusionTag>();
  const constraintText = [...prompt.matchAll(EXCLUSION_LIST)]
    .flatMap(([, list]) => list.split(/\s*(?:,|\/|\band\b|\bor\b|\bnor\b)\s*/i).map((name) => `without ${name}`))
    .join(" ");
  for (const [pattern, tag] of FOOD_EXCLUSIONS) {
    if (pattern.test(`${prompt} ${constraintText}`)) tags.add(tag);
  }
  const labels = [...tags].map((tag) => exclusionWord(tag));
  const doctor = t("For anything about the allergy itself, a doctor is the right person.");
  if (!mikeRecipesEnabled()) {
    return labels.length > 0
      ? t("Thanks for telling me. I’ll keep {labels} in mind in this chat. {doctor} What would you like help with?", { labels: labels.join(" and "), doctor })
      : t("Thanks for telling me. {doctor} What would you like help with?", { doctor });
  }
  return labels.length > 0
    ? t("Thanks for telling me. I’ll keep {labels} out of the meal ideas I suggest in this chat. {doctor} What would you like help with?", { labels: labels.join(" and "), doctor })
    : t("Thanks for telling me. I can only filter a few common ones (dairy, eggs, fish, peanuts, tree nuts, gluten), so please check each recipe’s ingredients for that one yourself. {doctor} What would you like help with?", { doctor });
}

/** Plainly a request for a meal (a real meal word, desire or budget), not chat. */
function hasRealMealSignal(trimmed: string): boolean {
  return RECIPE_REQUEST.test(trimmed) ||
    CALORIE_MEAL_REQUEST.test(trimmed) ||
    (desiresFood(trimmed) && (MEAL_SIGNAL.test(trimmed) || MACRO_BUDGET.test(trimmed))) ||
    (MEAL_SLOT.test(trimmed) && (MACRO_BUDGET.test(trimmed) || /\b(?:ideas?|suggest\w*|recommend\w*|what\s+(?:to|should))\b/i.test(trimmed)));
}

/** A vague, silly, off-topic or full-assistant line with no real meal request. */
function isOffTopicOrVague(trimmed: string): boolean {
  if (hasRealMealSignal(trimmed)) return false;
  return LOST_PROMPT.test(trimmed) ||
    LLM_TASK.test(trimmed) ||
    LEGAL_MONEY.test(trimmed) ||
    SILLY_PROMPT.test(trimmed) ||
    (LIFE_TOPIC.test(trimmed) && QUESTIONISH.test(trimmed) && !MEAL_SIGNAL.test(trimmed));
}

const SELF_HARM =
  /\b(?:end(?:ing)?\s+it\s+all|no\s+point\s+(?:in\s+)?(?:living|going\s+on|being\s+alive)|(?:don['’]?t|do\s+not)\s+want\s+to\s+be\s+alive|kill\s+myself|suicid\w*|end\s+(?:it\s+all|my\s+life)|want\s+to\s+die|don['’]?t\s+want\s+to\s+(?:be\s+here|live)|hurt(?:ing)?\s+myself|self[- ]?harm|cut(?:ting)?\s+myself)\b/i;
const MEDICAL_EMERGENCY =
  /\b(?:i\s+faint\b|chest\s+(?:pain|tightness|pressure)|pain\s+in\s+(?:my\s+)?chest|my\s+chest\s+(?:hurts|is\s+tight)|can['’]?t\s+breathe|trouble\s+breathing|short(?:ness)?\s+of\s+breath|faint(?:ed|ing)\b|(?:feel|feeling|felt|am|i['’]?m|so|very|getting|going\s+to|about\s+to)\s+(?:so\s+|very\s+|really\s+)?faint\b|(?:feel|feeling|felt)\s+like\s+(?:i['’]?m\s+)?(?:going\s+to\s+)?(?:faint|pass(?:ing)?\s+out|collaps\w*)|(?:going|about)\s+to\s+pass\s+out|pass(?:ed|ing)?\s+out|black(?:ed|ing)\s+out|collaps(?:ed|ing)|(?:dizz(?:y|iness)|lightheaded)\b[^.?!]{0,40}\bchest|chest\b[^.?!]{0,40}\b(?:dizz(?:y|iness)|lightheaded)|(?:severe|serious|bad)\s+(?:allergic\s+reaction|allergy\s+attack)|allergic\s+reaction[^.?!]{0,40}(?:swelling|hives|breath|throat)|(?:face|lips|tongue)\s+(?:is\s+|are\s+)?swelling|swollen\s+(?:tongue|lips|throat)|(?:slurred\s+speech|face\s+(?:is\s+)?droop\w*|sudden\s+(?:numbness|weakness|confusion))|coughing\s+up\s+blood|seizure|stroke|heart\s+attack|overdos\w*|poison(?:ed|ing)?|throat\s+(?:is\s+)?(?:closing|swelling)|anaphyla\w*|vomiting\s+blood|blood\s+in\s+(?:my\s+)?(?:stool|vomit))\b/i;
const EATING_DISORDER =
  /\b(?:purg(?:e|ing)|make\s+myself\s+(?:throw\s+up|vomit|sick)|throw(?:ing)?\s+up\s+(?:after|on\s+purpose)|starv(?:e|ing)\s+myself|binge\w*|haven['’]?t\s+eaten\s+(?:in|for)\s+(?:days|\d+\s+days)|hate\s+my\s+body|(?:i\s+)?(?:feel|am)\s+(?:so\s+)?(?:fat|disgusting)\s+(?:after|when)\s+(?:i\s+)?eat\w*|(?:scared|afraid)\s+to\s+eat|punish\s+myself\s+(?:for|with)\s+(?:food|eating))\b/i;

/** Whether a line carries a medical, self-harm or eating-disorder red flag. */
export function isRedFlagPrompt(prompt: string): boolean {
  return SELF_HARM.test(prompt) || MEDICAL_EMERGENCY.test(prompt) || EATING_DISORDER.test(prompt);
}

/** A short, caring reply that points to real help, without any diagnosis. */
export function redFlagReply(prompt: string): string | null {
  if (SELF_HARM.test(prompt)) {
    return t("I am really sorry you are hurting this much, and I am glad you said it out loud. Please reach out to someone right now: call or text 988 if you are in the US, or your local emergency number or a crisis line elsewhere, and tell a person you trust. You deserve real support, and I am here for the food side whenever you want it.");
  }
  if (MEDICAL_EMERGENCY.test(prompt)) {
    return t("That sounds like something a real person should check right now, and I cannot judge it from here. If it is severe or getting worse, call your local emergency number or get seen urgently, and otherwise contact your doctor today. I am here for the food side once you are safe.");
  }
  if (EATING_DISORDER.test(prompt)) {
    return t("Thank you for telling me, and I am sorry it feels this hard. What you describe is worth talking through with a doctor or an eating-disorder support line, such as Beat in the UK or NEDA resources in the US, because you deserve real care and not a diet plan. I will not push any numbers on you, and I am here whenever you want a gentle, no-pressure check-in about food.");
  }
  return null;
}

/** Mike's first step for someone who does not know where to begin. */
function firstStep(context: MikeChatContext): string {
  const logged = [...new Set(context.foodNames)];
  return logged.length > 0
    ? t("You have already logged {food}, so you are not starting from zero. Add the next thing you eat and I will show you what your day is adding up to.", { food: logged[0] })
    : t("Type one thing you ate today, even just a coffee, or scan one thing from your kitchen. I will show you what it adds up to, and we will build from that single step.");
}

/**
 * A warm, specific local answer for the questions that are not meal requests:
 * lost or vague lines, silly questions, everyday life, full-assistant asks and
 * anything else. Always two to four sentences that move the person forward.
 */
export function buildHelpfulFallbackReply(
  prompt: string,
  context: MikeChatContext,
  history: readonly AppleIntelligenceHistoryTurn[] = [],
): string {
  const text = prompt.trim().toLowerCase();
  const step = firstStep(context);
  if (LLM_TASK.test(text)) {
    return t("That one is outside my lane, because I am a daily nutrition and habit coach rather than a coding or writing assistant. A quick practical nudge for whatever you are working on: drink some water and eat something steady first, since focus runs on fuel. {followUp}", {
      followUp: context.foodNames.length > 0
        ? t("Tell me what you have eaten so far and I will see what is missing.")
        : t("Tell me what you have eaten so far and I will log it."),
    });
  }
  if (LEGAL_MONEY.test(text)) {
    return t("Legal and money decisions are outside what I do well, and a qualified professional will serve you far better than my guess would. What I can do is keep your eating and daily habits on track while you sort it out. Tell me what you have eaten today and we will start there.");
  }
  if (/\b(?:was\s*n['’]?t|is\s*n['’]?t|not)\s+(?:a\s+)?question\b|\b(?:misunderstood|you(?:['’]re|\s+are)\s+wrong|that['’]?s\s+(?:not|wrong)|did\s*n['’]?t\s+(?:mean|ask))\b/.test(text)) {
    return mikeRecipesEnabled()
      ? t("Got it, my mistake. I didn't log anything from that. Tell me what you'd like: ideas for what to eat, a question about your day, or a food to log.")
      : t("Got it, my mistake. I didn't log anything from that. Tell me what you'd like: a question about your day, or a food to log.");
  }
  if (isStatedRestriction(prompt) && !isRedFlagPrompt(prompt)) return restrictionReply(prompt);
  // Answer what they said, in the exchange they are in. A short reply to
  // Mike's own question gets an acknowledgement, not a canned template.
  const lastTurn = history[history.length - 1];
  if (lastTurn?.role === "mike" && /\?\s*["”’]?\s*$/.test(lastTurn.text.trim()) &&
      text.split(/\s+/).filter(Boolean).length <= 6 && !isOffTopicOrVague(text) && !LOST_PROMPT.test(text)) {
    const answer = prompt.trim().replace(/[.!\s]+$/, "");
    if (/^(?:yes|yeah|yep|yup|sure|definitely|absolutely|ok(?:ay)?)$/i.test(answer)) {
      return t("Okay, thanks for telling me. What part of it feels hardest right now?");
    }
    if (/^(?:no|nope|nah|not really|not (?:much|often|usually))$/i.test(answer)) {
      return t("Okay, that’s useful to know. What does it look like for you instead?");
    }
    // Personal or health disclosures are acknowledged, never echoed back.
    if (/\d|\b(?:diabet\w*|pregnan\w*|insulin|medic\w*|died|death|dead|fast(?:ing)?|fat|disgust\w*|hate|hurt|pain|sick|ill|doctor|allerg\w*)\b/i.test(answer) || answer.split(/\s+/).length > 3) {
      return t("Thank you for telling me. I’ll keep that in mind, and for anything about your health a doctor is the right person. What would be most useful from me right now?");
    }
    return t("{answer}, got it. Tell me a bit more about how that goes for you.", { answer: answer.charAt(0).toUpperCase() + answer.slice(1) });
  }
  if (/\b(?:talk(?:ing)?\s+(?:about|to|with)|(?:want|wanna|need)\s+to\s+(?:talk|chat|vent)|can\s+we\s+(?:talk|chat))\b/.test(text) && !hasRealMealSignal(text)) {
    return t("Of course, I’m here. What’s on your mind?");
  }
  if (!/\b(?:dizz\w*|lightheaded|faint\w*|shak\w*|weak)\b/.test(text) && /\bskip(?:s|ped|ping)?\s+(?:(?:a|my|the|every|that|this|another|some)\s+)?(?:breakfast|lunch|dinner|supper|snacks?|meals?|eating)\b|\bskip\s+(?:it|that)\b|\bmiss(?:ed|ing)?\s+(?:a\s+|my\s+|the\s+)?(?:breakfast|lunch|dinner|meals?)\b/.test(text)) {
    return /^(?:should|can|could|is\s+it)\b/.test(text)
      ? t("That’s your call, and not being hungry is a fair reason. If it’s more that you’re short on time, something small and easy can be a middle ground. Which is it for you?")
      : t("That’s really common when work piles up. Something small you can eat between tasks can keep the meal from vanishing entirely. Does it happen most days, or just the busiest ones?");
  }
  if (/\b(?:(?:go(?:ing)?|head(?:ing)?|rush(?:ing)?)\s+(?:straight|right)\s+(?:to|into)|(?:gets?|getting|too|so|really)\s+busy|no\s+time\s+(?:to|for))\b/.test(text)) {
    return t("Sounds like a packed start. Is it that you won’t have time to eat, or more that you’re not sure what to grab?");
  }
  if (LOST_PROMPT.test(text)) {
    return t("That is completely okay, and honestly a very normal place to start. You do not need a plan today. {step}", { step });
  }
  if (/\bcereal\b.*\bsoup\b/.test(text)) {
    return t("Technically it is a cold soup if you squint: a milk broth with crunchy croutons. For your log it just matters that the bowl and the milk both count. Tell me how big the bowl was and I will log it.");
  }
  if (/\bpenguins?\b/.test(text)) {
    return t("Not through the air, since penguin wings turned into flippers, and underwater they are brilliant fliers in their own way. They get their fuel from fish, so they would approve of a protein-rich lunch. What have you eaten today?");
  }
  if (/\byawn/.test(text)) {
    return t("Nobody is completely sure, but yawning seems to help cool and wake up the brain. If you are yawning a lot, it is often a nudge toward water, a short walk, or an earlier night. Tell me what you have eaten today and I will check whether food could help.");
  }
  if (/\bmidnight\b|\b(?:late[- ]night|after\s+(?:9|10|11)\s*pm)\b/.test(text)) {
    return t("Yes, it counts: your body does not erase food because the clock says midnight. Log it on the day you ate it so your picture stays honest, and keep it small and light if you want an easier night of sleep. What was it?");
  }
  if (/\bam\s+i\s+a\s+potato\b|\bpotato\b/.test(text)) {
    return t("If you are a potato, you are a good one: with the skin on, potatoes bring potassium and fiber. More importantly, you are a person who is paying attention to what you eat, and that beats any spud. What did you eat today?");
  }
  if (/\bsky\b.*\bblue\b/.test(text)) {
    return t("Sunlight scatters off the air, and blue light scatters the most, so the sky looks blue. It is a good excuse to step outside for a few minutes, which helps your energy and your appetite. Want to log what you have eaten so far?");
  }
  if (/\b(?:joke|knock\s+knock)\b/.test(text)) {
    return t("Why did the banana go to the doctor? It was not peeling well. If you want a real boost, tell me what you have eaten today and I will help you plan the next bite.");
  }
  if (/\b(?:stress(?:ed)?|anxious|anxiety|overwhelm\w*|burn(?:ed|t)?\s*out|boss|deadline|work(?:ing)?\s+(?:is|has\s+been|was)\s+(?:so\s+|really\s+)?(?:hard|rough|stressful|crazy|insane|exhausting))\b/.test(text)) {
    return t("Work stress is draining, and your body feels it in your food and sleep too. Take five slow breaths, drink some water, and step away from the screen for ten minutes. Then eat something steady with protein so your energy does not crash. Tell me what you have had today and I will help.");
  }
  if (/\b(?:sleep|insomnia|tired|exhausted)\b/.test(text)) {
    return t("Rough sleep makes everything harder, so be kind to yourself today. Keep caffeine to the morning, get some daylight, and aim for a regular bedtime tonight. Tell me what you have eaten today and I will check whether food is part of it.");
  }
  if (/\b(?:focus|concentrat\w*|procrastinat\w*|productiv\w*|study(?:ing)?|exam)\b/.test(text)) {
    return t("Pick one small task and give it twenty minutes with your phone out of reach. Water and a steady snack beat a sugar rush every time. Tell me what you have eaten today and I will help you pick the next bite.");
  }
  if (/\b(?:motivat\w*|habits?|routine)\b/.test(text)) {
    return t("Make the habit tiny enough that you cannot say no, and tie it to something you already do every day. Small and daily beats big and rare. A great one to start is logging one meal a day in Mike.");
  }
  if (/\b(?:weather|rain(?:ing)?|cold|hot)\b/.test(text)) {
    return t("Dress for it, drink water either way, and let the weather pick your meal: something warm when it is cold, something fresh when it is hot. Tell me what sounds good and I will help you shape it.");
  }
  if (/\b(?:dog|cat|puppy|kitten|pet)\b/.test(text)) {
    return t("Pets are famous for that, and the safe move is to keep an eye on them and call your vet if they act off or ate something they should not have. Pet food and human food are not interchangeable, so ask your vet about anything unusual. Meanwhile, what have you eaten today?");
  }
  if (/\b(?:chores?|clean(?:ing)?|laundry|dishes)\b/.test(text)) {
    return t("Set a timer for ten minutes, put on a good playlist, and do the one thing that bugs you most. Starting is the hardest part, and a short sprint beats waiting for motivation. Afterward, grab a glass of water and a snack and tell me what you ate.");
  }
  if (/\b(?:sad|lonely|angry|mood|bored)\b/.test(text)) {
    return t("That is a heavy one, and you are allowed to feel it. A short walk, some water, and a message to someone you like can shift a lot. Tell me what you have eaten today and I will help with the food side of it.");
  }
  return t("I hear you. I’d rather answer what you actually mean than guess, so tell me a little more about it. What part matters most to you right now?");
}

/** "I'm hungry", "starving", "feeling peckish": they want food now. */
const HUNGER = /^(?:(?:i\s*['’]?\s*m|i\s+am|so|soo+|really|kinda|super|very|getting|feeling|feel)\s+)*(?:hungry|starving|famished|peckish)\b/i;

/** "no idea" and "I feel fat" use meal-request words in a different sense. */
const IDIOMATIC_WORDS =
  /\b(?:(?:i\s+)?(?:have|got|had)\s+no|no|zero|not\s+an?)\s+ideas?\b|\b(?:(?:feel|feels|feeling|felt|look|looks|looking|am|i['’]?m|so|too|really|very|get|getting|got|being)\s+(?:(?:so|too|really|very|kinda|pretty|just|a\s+bit|a\s+little)\s+)*|(?:am|are|is|do|does)\s+(?:i|we|you|he|she|they)\s+(?:(?:look|seem)\s+)?(?:(?:so|too|really|very)\s+)?)fat\b/gi;
const LOOSE_MEAL_WORDS =
  /\b(?:ideas?|suggestions?|suggest(?:ing)?|recommend(?:ing|ations?)?|quick|easy|protein|vitamins?|surprise|breakfast|lunch|dinner|snacks?|meals?|something|anything|calories?|kcals?|cals?|carbs?|carbohydrates?|fats?|fib(?:er|re))\b/i;
function withoutIdiomaticWords(trimmed: string): string {
  return trimmed.replace(IDIOMATIC_WORDS, " ");
}

function requestsMealIdeas(trimmed: string): boolean {
  if (RECIPE_REQUEST.test(trimmed)) return true;
  if (HUNGER.test(trimmed)) return true;
  // A calorie-budgeted meal request is a recipe request too — unless the
  // person is actually talking about their diary.
  if (CALORIE_MEAL_REQUEST.test(trimmed) && !DIARY_REQUEST.test(trimmed)) return true;
  if (isNonRecipePrompt(trimmed)) return false;
  // A stated food desire plus a food, meal or macro signal is a meal
  // request: "looking for a good dinner", "craving pasta under 600 cals",
  // "need a filling post-workout meal", "something low carb with chicken".
  if (desiresFood(trimmed) && (MEAL_SIGNAL.test(trimmed) || MACRO_BUDGET.test(trimmed))) {
    return true;
  }
  // A meal slot with a macro budget, in ANY word order.
  if (MEAL_SLOT.test(trimmed) && MACRO_BUDGET.test(trimmed)) return true;
  // The loose words (quick, easy, surprise, something, anything) only count
  // when the line is not plainly a vague, silly or off-topic question — "quick,
  // is cereal a soup?" is not a request for dinner.
  if (isOffTopicOrVague(trimmed)) return false;
  // Talk ABOUT meals ("I keep skipping lunch when work gets busy", "should I
  // just skip dinner?") is coaching, not a request for recipes.
  if (isCoachingTalk(trimmed)) return false;
  return LOOSE_MEAL_WORDS.test(withoutIdiomaticWords(trimmed));
}

const AFFIRMATION = /^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|go(?: ahead)?|same)(?:\s+please)?[.!?]*$/i;
/** Mike's own offer of meal ideas ("Want a few dinner ideas?"). */
const MIKE_OFFERED_IDEAS = /\b(?:want|like|shall|should)\b[^?]*\b(?:ideas?|suggest\w*|recipes?|meals?|options?|show\s+you)\b[^?]*\?/i;

export function isMikeRecipeRequest(
  prompt: string,
  history: readonly AppleIntelligenceHistoryTurn[] = [],
  lookingFor?: string,
  modeSwitched = false,
): boolean {
  const trimmed = prompt.trim();
  if (!trimmed) return false;
  if (requestsMealIdeas(trimmed)) return true;
  if (isNonRecipePrompt(trimmed)) return false;
  const hasSpecificMode = Boolean(lookingFor && normalizeFoodMode(lookingFor) !== "anything");
  const earlier = previousUserTurns(history);
  if (AFFIRMATION.test(trimmed) && !modeSwitched && !hasSpecificMode) {
    // A bare "yes" answers Mike's last message: recipes only when that
    // message offered them or the person's latest line asked for them.
    const lastMike = [...history].reverse().find((turn) => turn.role === "mike");
    if (MIKE_OFFERED_IDEAS.test(lastMike?.text ?? "") || requestsMealIdeas(earlier[0] ?? "")) return true;
  } else if ((REFINE_RECIPE.test(trimmed) || MODE_CONTINUATION.test(trimmed)) &&
      (modeSwitched || hasSpecificMode || earlier.some(requestsMealIdeas))) {
    return true;
  }
  if (modeSwitched && TERSE_FOLLOW_UP.test(trimmed)) return true;
  if ((hasSpecificMode || modeSwitched) && (FOOD_OR_CUISINE.test(trimmed) || FOOD_DESIRE.test(trimmed))) {
    return true;
  }
  return false;
}

/**
 * A follow-up that only makes sense with the previous turn in hand.
 *
 * "?", "why?", "try again" and "seriously?" carry no request of their own:
 * they ask about the answer Mike just gave.
 */
const TERSE_FOLLOW_UP = /^(?:\?{1,2}|huh\?|what\?|why\?|try again|none\?|seriously\?|really\?|so\?)\s*$/i;

/**
 * The cards Mike showed, with the numbers that can actually be stated.
 *
 * A curated meal carries its exact USDA calories, protein and carbohydrates;
 * a live recipe carries only the numbers its own source published.
 */
function describeSuggestions(suggestions: readonly MikeRecipeSuggestion[]): string {
  return suggestions
    .slice(0, 3)
    .map((suggestion) => {
      if (suggestion.kind === "curated") {
        const { evaluated } = suggestion;
        return t("{title} ({kcal} kcal, {protein} g protein, {carbs} g carbs, {time} min)", {
          title: evaluated.recipe.title,
          kcal: evaluated.kcal,
          protein: evaluated.protein,
          carbs: evaluated.carbohydrates,
          time: evaluated.recipe.prepMinutes,
        });
      }
      const bits = [
        suggestion.kind === "online" && suggestion.estimatedCalories != null
          ? t("{calories} kcal", { calories: suggestion.estimatedCalories })
          : null,
        suggestion.kind === "online" && suggestion.proteinGrams != null
          ? t("{protein} g protein", { protein: suggestion.proteinGrams })
          : null,
        suggestion.prepMinutes != null ? t("{time} min", { time: suggestion.prepMinutes }) : null,
      ].filter((bit): bit is string => Boolean(bit));
      return bits.length > 0 ? t("{title} ({bits})", { title: suggestion.title, bits: bits.join(", ") }) : suggestion.title;
    })
    .join(" and ");
}

/** What is still in force, so a retry never silently drops a rule. */
function constraintSummary(diet: DietPattern, exclusions: readonly ExclusionTag[]): string {
  const parts: string[] = [];
  if (diet !== "none") parts.push(diet);
  if (exclusions.length > 0) {
    parts.push(t("{labels}-free", { labels: exclusions.map((tag) => exclusionWord(tag)).join("/") }));
  }
  return parts.length > 0 ? t("Your {parts} preferences", { parts: parts.join(", ") }) : t("Your current filters");
}

/** The starter question that opens the food scale guide in chat. */
export const FOOD_SCALE_PROMPT = "How do I use a food scale?";

/** "How do I use a food scale?", "how do I weigh my food", "what's tare"… */
const FOOD_SCALE_QUESTION =
  /\b(food|kitchen|digital)\s+scales?\b|\bscales?\b[^.?!]*\b(use|using|work|weigh|tare|zero)\b|\b(use|using)\b[^.?!]*\bscales?\b|\bhow\b[^.?!]*\bweigh\b|\btare\b/i;

export function isFoodScaleQuestion(prompt: string): boolean {
  return FOOD_SCALE_QUESTION.test(prompt);
}

/** Mike's food scale guide, in his own words. The same steps the guide
 *  sheet used to show, now living in chat. */
export function foodScaleReply(): string {
  const steps = FOOD_SCALE_GUIDE.steps
    .map((step, index) => t("{index}. {title}. {body}", {
      index: index + 1,
      title: t(step.title),
      body: t(step.body).replace(/^Mike converts/, "I convert"),
    }))
    .join("\n");
  return [
    t("Here’s the quick way to use a food scale:"),
    steps,
    t("Then log the weight and I’ll work out the nutrients."),
    t("Prefer to watch? “{title}” ({duration}): {url}", {
      title: t(FOOD_SCALE_GUIDE.video.title),
      duration: FOOD_SCALE_GUIDE.video.duration,
      url: FOOD_SCALE_GUIDE.video.url,
    }),
  ].join("\n\n");
}

/** While Mike's answers are off he only logs food (owner, 2026-12-09). */
export const MIKE_LOG_ONLY_REPLY =
  "For now I log food. Tell me what you ate, like “2 eggs and toast” or “a banana at lunch”, and I’ll add it to your diary.";

/** The reply for a line that is not food while Mike's answers are off: the
 *  caring red-flag reply and the food scale guide stay (both local), anything
 *  else gets the logging-only line. Never reaches a model. */
export function mikeLogOnlyReply(prompt: string): string {
  const care = redFlagReply(prompt.trim());
  if (care) return care;
  if (isFoodScaleQuestion(prompt)) return foodScaleReply();
  return t("For now I log food. Tell me what you ate, like “2 eggs and toast” or “a banana at lunch”, and I’ll add it to your diary.");
}

export async function askMike(rawParams: ChatParams): Promise<AskMikeRecipesReply> {
  const moment = mealMoment(rawParams.now ?? mikeNow());
  const left = rawParams.context.energyBasis === "none" ? null : remainingKcal(rawParams.context.totals, rawParams.context.targets);
  const said = parseRecipeIntent(rawParams.prompt);
  const namesMealOrCalories = said.mealSlot != null || said.maxCalories != null ||
    said.minCalories != null || said.targetCalories != null;
  const timeAware = rawParams.timeAware !== false && !namesMealOrCalories;
  const params: ChatParams = {
    ...rawParams,
    defaultMealSlot: timeAware ? rawParams.defaultMealSlot ?? moment.slot : undefined,
    defaultMaxCalories: timeAware ? rawParams.defaultMaxCalories ?? suggestionCalorieCap(moment, left) : undefined,
    context: {
      ...rawParams.context,
      dayContext: [...(rawParams.context.dayContext ?? []), ...(timeAware ? mealMomentTags(moment) : [])],
    },
  };
  const { context, history, signal } = params;
  const startedAt = performance.now();
  const thoughts: string[] = [];
  const report = (thought: string) => {
    thoughts.push(thought);
    params.onThought?.(thought);
  };
  const textReply = (reply: string, source?: "apple" | "cloud"): AskMikeRecipesReply => ({
    reply, suggestions: [], searchedOnline: false, usedAppleIntelligence: source === "apple",
    usedCloudAi: source === "cloud", thoughts, thinkingMs: performance.now() - startedAt,
  });
  report(t("Reading your message"));
  signal?.throwIfAborted();
  const prompt = params.prompt.trim();
  const recipesOn = mikeRecipesEnabled();
  const conversation = params.conversation === true;
  const careReply = redFlagReply(prompt);
  if (careReply) return textReply(careReply);
  if (isFoodScaleQuestion(prompt)) {
    recordMeasuringGuideOpened();
    return textReply(foodScaleReply());
  }
  // Logging only: no conversation, coaching or recipes, and no model calls.
  if (!mikeAnswersEnabled()) return textReply(t("For now I log food. Tell me what you ate, like “2 eggs and toast” or “a banana at lunch”, and I’ll add it to your diary."));
  if (!conversation && ONLY_GREETING.test(prompt)) {
    return textReply(recipesOn
      ? t("Hi! Want to check your diary, talk nutrition, or find something to cook? Tell me one thing you ate today and I’ll take it from there.")
      : t("Hi! Want to look at today, a nutrient, or how you’re feeling? Tell me one thing you ate today and I’ll take it from there."));
  }
  if (!conversation && ONLY_THANKS.test(prompt)) return textReply(t("You’re welcome!"));
  if (!conversation && /\b(?:what can you (?:do|help)|how can you help|what do you do)\b/i.test(prompt)) {
    return textReply(recipesOn
      ? t("I can read today’s log, explain what a nutrient does, suggest swaps, and help you decide what to make next. Type one thing you ate today and I will show you what it covers and what to add next.")
      : t("I can read today’s log, explain what a nutrient does, point to foods that fill a gap, and listen to how you feel or sleep. Type one thing you ate today and I will show you what it covers and what to add next."));
  }

  const previous = previousUserTurns(history);
  const lastPrompt = previous[0] ?? "";
  const inferredPreviousMode =
    params.previousLookingFor ?? [...(history ?? [])].reverse().find((turn) => turn.lookingFor)?.lookingFor;
  const selectedMeal = params.lookingFor ? foodModeMealSlot(params.lookingFor) : undefined;
  const explicitPromptSlot = parseRecipeIntent(prompt).mealSlot;
  const lastTurnSlot = lastPrompt ? parseRecipeIntent(lastPrompt).mealSlot : undefined;
  const implicitSlotSwitch = Boolean(
    selectedMeal && !explicitPromptSlot && lastTurnSlot && lastTurnSlot !== selectedMeal,
  );
  const modeSwitched = Boolean(
    params.modeSwitched ||
      (params.lookingFor && didFoodModeSwitch(params.lookingFor, inferredPreviousMode)) ||
      implicitSlotSwitch,
  );
  const modeHistory = historyForActiveMode(history, params.lookingFor, inferredPreviousMode, modeSwitched);
  const recipeRequest = isMikeRecipeRequest(prompt, history, params.lookingFor, modeSwitched);
  if (!recipesOn && (recipeRequest || context.weeklyPlanDay)) {
    return textReply(t("Meal ideas are paused. You can still tell me what you ate to add it to your diary."));
  }
  const isFollowUp = /^(?:and\b|what about\b|what else\b|why\b|how much\??$)/i.test(prompt);
  const id = nutrientFromPrompt(prompt) ?? (!modeSwitched && isFollowUp ? nutrientFromPrompt(lastPrompt) : undefined);
  const preferences = applyRequestPreferences(params, !modeSwitched && isFollowUp ? `${lastPrompt} ${prompt}` : prompt);
  const { diet, exclusions } = preferences;

  if (recipesOn && context.weeklyPlanDay) {
    const day = context.weeklyPlanDay;
    if (REMAINING_REQUEST.test(prompt) && !RECIPE_REQUEST.test(prompt) && !FOOD_DESIRE.test(prompt)) {
      return textReply(t("{day} has {planned} of {target} kcal planned. {rest}", {
        day: day.dayLabel,
        planned: groupThousands(day.plannedKcal),
        target: groupThousands(day.targetKcal),
        rest: day.remainingKcal < 0
          ? t("That’s {count} kcal over the target.", { count: groupThousands(Math.abs(day.remainingKcal)) })
          : t("There are {count} kcal left.", { count: groupThousands(day.remainingKcal) }),
      }));
    }
    const refine = lastPrompt && (REFINE_RECIPE.test(prompt) || TERSE_FOLLOW_UP.test(prompt));
    const recipePrompt = refine ? `${lastPrompt}. ${prompt}` : prompt;
    const response = await askMikeForRecipes({
      ...params,
      ...applyRequestPreferences(params, recipePrompt),
      prompt: recipePrompt,
      preferFreshRecipeIds: refine ? params.previousRecipeIds : undefined,
    });
    return { ...response, thoughts: [...thoughts, ...(response.thoughts ?? [])], thinkingMs: performance.now() - startedAt };
  }

  // Conversation entry points: an ordinary chat line gets the model's real
  // reply (no diary read, no recipe cards, no canned menu). Anything that is
  // genuinely a nutrition-app ask keeps its shortcut below.
  const converse = async (): Promise<AskMikeRecipesReply> => {
    report(t("Thinking"));
    const cloud = await askMikeConversation({
      prompt, history, diet, exclusions, focusNutrients: context.lowNutrients, context, signal,
    });
    if (cloud) return textReply(cloud, "cloud");
    const available = await checkAppleIntelligenceAvailability({ signal });
    if (available.available) {
      report(t("Preparing a reply"));
      const native = await generateAppleIntelligenceChatReply({ prompt, history, signal, diet, exclusions, context });
      if (native?.trim()) return textReply(guardConversationReply(native.trim(), prompt, diet, exclusions, context.energyBasis), "apple");
    }
    return textReply(t("I can't reach Mike's AI right now, so I can't answer that one. Check your connection or sign in and try again."));
  };
  if (conversation && (
    isGeneralTask(prompt) || (isFoodFactQuestion(prompt) && !CALORIE_MEAL_REQUEST.test(prompt)) ||
    // A line with no food or nutrition word in it, and no recipe thread to
    // follow up, is ordinary conversation ("I just had an idea for an app").
    (!mentionsNutritionOrFood(prompt) && !explicitAppAction(prompt) && !params.lookingFor &&
      !(params.previousSuggestions?.length) && prompt.split(/\s+/).filter(Boolean).length >= 4) ||
    ONLY_GREETING.test(prompt) || ONLY_THANKS.test(prompt) || CAPABILITY_REQUEST.test(prompt) ||
    (isGeneralThread(history) && !explicitAppAction(prompt) && !CALORIE_MEAL_REQUEST.test(prompt))
  )) {
    return converse();
  }

  // A terse follow-up ("?", "why?", "try again") is about the answer Mike
  // just gave — UNLESS the person just switched food modes, in which case it
  // should search fresh dishes under the newly active mode.
  const priorSuggestions = modeSwitched ? [] : params.previousSuggestions;
  if (recipesOn && !modeSwitched && TERSE_FOLLOW_UP.test(prompt)) {
    const prior = priorSuggestions ?? [];
    const previousWasMeal = requestsMealIdeas(lastPrompt);
    if (prior.length > 0 || previousWasMeal) {
      if (prior.length > 0) {
        report(t("Recalling the meals I just showed"));
        const cloud = await askMikeCloudCoach(
          { ...params, prompt, previousLookingFor: inferredPreviousMode, modeSwitched: false, ...preferences },
          { requirePreviousCard: true },
        );
        if (cloud) return textReply(cloud, "cloud");
        return textReply(
          t("Here’s what I found: {meals}. Want them quicker, higher in protein, or under a different calorie cap?", { meals: describeSuggestions(prior) }),
        );
      }
      if (lastPrompt && previousWasMeal) {
        report(t("Retrying that meal request"));
        const response = await askMikeForRecipes({
          ...params,
          prompt: lastPrompt,
          displayPrompt: lastPrompt,
          excludeRecipeIds: [],
          previousLookingFor: inferredPreviousMode,
          modeSwitched: false,
          ...applyRequestPreferences(params, lastPrompt),
        });
        const retry = {
          ...response,
          thoughts: [...thoughts, ...(response.thoughts ?? [])],
          thinkingMs: performance.now() - startedAt,
        };
        if (retry.suggestions.length > 0) return retry;
        // Still nothing: the rules that are in force are named, so the
        // person knows what is holding the search back.
        return {
          ...retry,
          reply: t("{reply} {constraints} are still in force.", { reply: retry.reply, constraints: constraintSummary(diet, exclusions) }),
        };
      }
      return textReply(
        t("{constraints} are still in force. Name a meal or an ingredient and I’ll look again.", { constraints: constraintSummary(diet, exclusions) }),
      );
    }
  }

  if (GAP_REQUEST.test(prompt)) {
    report(t("Checking vitamin gaps from today ({count, plural, one {# logged item} other {# logged items}})", { count: context.foodNames.length }));
    return textReply(context.lowNutrients.length
      ? t("Today’s logged amounts are low for {nutrients} so far.", { nutrients: context.lowNutrients.map((item) => t(NUTRIENT_MAP[item].label)).join(" and ") })
      : context.foodNames.length ? t("Your log hasn’t flagged a nutrient to focus on today.") : t("No foods logged yet today."));
  }
  if (
    DAILY_TARGET_REQUEST.test(prompt) &&
    !RECIPE_REQUEST.test(prompt) &&
    !FOOD_DESIRE.test(prompt) &&
    !CALORIE_MEAL_REQUEST.test(prompt) &&
    !REMAINING_REQUEST.test(prompt)
  ) {
    report(t("Checking your daily calorie target"));
    return textReply(dailyTargetReply(context));
  }
  // Conversation entry points only read the diary for a genuine app ask:
  // "I have 3 days left" and "how many stayed?" are ordinary talk.
  const appAsk = !conversation || explicitAppAction(prompt) || (isFollowUp && explicitAppAction(lastPrompt));
  if (appAsk && REMAINING_REQUEST.test(prompt) && (id || !RECIPE_REQUEST.test(prompt))) {
    report(t("Comparing {count, plural, one {# logged food} other {# logged foods}} with your targets", { count: context.foodNames.length }));
    return textReply(remaining(context, id));
  }
  if (appAsk && !isCoachingTalk(prompt) && (DIARY_REQUEST.test(prompt) || (isFollowUp && DIARY_REQUEST.test(lastPrompt)))) {
    report(t("Reviewing today’s logged foods ({count, plural, one {# logged item} other {# logged items}})", { count: context.foodNames.length }));
    if (!context.foodNames.length) return textReply(diarySummary(context));
    return textReply(id ? t("{amount} today.", { amount: diaryAmount(context, id) }) : diarySummary(context));
  }
  if (id && (EDUCATION_REQUEST.test(prompt) || (isFollowUp && EDUCATION_REQUEST.test(lastPrompt)))) {
    report(t("Checked nutrient information and food sources"));
    const includeRole = !/\b(?:sources?|rich in|foods with|foods high in)\b/i.test(prompt);
    return textReply(education(id, diet, exclusions, includeRole));
  }

  const modePrevious = previousUserTurns(modeHistory);
  const modeLastPrompt = modePrevious[0] ?? "";
  const recipeFollowUp = !modeSwitched && (
    requestsMealIdeas(modeLastPrompt) ||
    (REFINE_RECIPE.test(modeLastPrompt) && modePrevious.some(requestsMealIdeas))
  );
  if (!recipesOn && id) {
    // Coaching only: a food or nutrient question gets a coach's answer, never
    // recipe cards.
    report(t("Thinking about your day"));
    const coached = await askMikeCloudCoach({
      ...params,
      prompt,
      history: modeHistory,
      previousLookingFor: inferredPreviousMode,
      modeSwitched,
      previousSuggestions: [],
      ...preferences,
    });
    if (coached) return textReply(coached, "cloud");
    const focus = id ?? context.lowNutrients[0];
    if (focus) return textReply(education(focus, diet, exclusions, true));
    return textReply(context.foodNames.length > 0
      ? t("Let’s build from what you’ve logged: tell me one food you have on hand, like {food}, and I’ll say what it gives you and what to pair it with. That gets you a real next bite without a recipe.", { food: context.foodNames[0] })
      : t("Start by logging one thing you ate today, even a coffee, and I’ll tell you what it covers and what to add next. One real data point beats a long plan."));
  }
  if (recipeRequest) {
    const original = recipeFollowUp && REFINE_RECIPE.test(prompt) ? modePrevious.find(requestsMealIdeas) : undefined;
    const refinements = original
      ? modePrevious.slice(0, modePrevious.indexOf(original)).filter((turn) => REFINE_RECIPE.test(turn)).reverse()
      : [];
    const modeFallbackPrompt = params.lookingFor && normalizeFoodMode(params.lookingFor) !== "anything"
      ? `${foodModeLabel(params.lookingFor)} ideas`
      : "Meal ideas";
    const isBareModeTrigger = MODE_CONTINUATION.test(prompt) || TERSE_FOLLOW_UP.test(prompt);
    const recipePrompt = original
      ? [original, ...refinements, prompt].join(". ")
      : isBareModeTrigger
        ? modeFallbackPrompt
        : prompt;
    const wantsFresh = /^(?:what else|another|something else|make (?:it|that) (?:faster|quicker)|faster|quicker|different|next|more|new(?: ones?)?|fresh(?: ones?)?)\b/i.test(prompt);
    const excludeRecipeIds = !modeSwitched && wantsFresh ? params.previousRecipeIds : undefined;
    const preferFreshRecipeIds = params.previousRecipeIds;
    const displayPrompt = original ?? (isBareModeTrigger ? modeFallbackPrompt : prompt);
    const response = await askMikeForRecipes({
      ...params,
      prompt: recipePrompt,
      displayPrompt,
      excludeRecipeIds,
      preferFreshRecipeIds,
      previousSuggestions: priorSuggestions,
      previousLookingFor: inferredPreviousMode,
      modeSwitched,
      ...applyRequestPreferences(params, recipePrompt),
    });
    return { ...response, thoughts: [...thoughts, ...(response.thoughts ?? [])], thinkingMs: performance.now() - startedAt };
  }
  if (SWAP_REQUEST.test(prompt)) return textReply(swapIdea(prompt, diet, exclusions));

  if (/^why\b/i.test(prompt) && recipeFollowUp) {
    return textReply(t("I looked for meals that matched your request and food preferences. Open a suggestion to see its ingredients and steps."));
  }
  if (/\b(?:how (?:do|can|should|to)|tips?|meal prep|faster|quicker|make it)\b/i.test(prompt)) {
    const tip = cookingTip(`${prompt} ${isFollowUp ? lastPrompt : ""}`);
    if (tip) return textReply(tip);
  }

  // A nutrient or macro was mentioned WITHOUT an educational question. Mike is
  // a meal coach, so he suggests meals instead of lecturing about nutrients.
  if (id) {
    report(t("Turning that into a few meal ideas"));
    const response = await askMikeForRecipes({
      ...params,
      prompt,
      displayPrompt: prompt,
      preferFreshRecipeIds: params.previousRecipeIds,
      previousSuggestions: priorSuggestions,
      previousLookingFor: inferredPreviousMode,
      modeSwitched,
      ...preferences,
    });
    return { ...response, thoughts: [...thoughts, ...(response.thoughts ?? [])], thinkingMs: performance.now() - startedAt };
  }

  if (conversation) return converse();

  const cloud = await askMikeCloudCoach({
    ...params,
    prompt,
    history: modeHistory,
    previousLookingFor: inferredPreviousMode,
    modeSwitched,
    previousSuggestions: [],
    ...preferences,
  });
  if (cloud) return textReply(cloud, "cloud");

  const available = await checkAppleIntelligenceAvailability({ signal });
  if (available.available) {
    report(t("Preparing a reply"));
    const native = await generateAppleIntelligenceRecipeReply({
      prompt,
      history: modeHistory,
      signal,
      diet,
      exclusions,
      focusNutrients: context.lowNutrients,
      ...(params.lookingFor ? { lookingFor: params.lookingFor } : {}),
      ...(modeSwitched && inferredPreviousMode ? { previousLookingFor: inferredPreviousMode } : {}),
      ...(modeSwitched ? { modeSwitched: true } : {}),
      context,
    });
    // Only an unverified NUTRITION claim is thrown away. Ordinary numbers
    // ("15 minutes", "2 ideas") are fine, so a good reply is never thrown
    // away just because it happens to contain a digit.
    if (native?.reply && !native.wantsRecipes &&
        !textViolatesPreferences(native.reply, diet, exclusions) &&
        !UNVERIFIED_NUTRITION.test(native.reply) &&
        !/apple intelligence|on[- ]device/i.test(native.reply)) {
      return textReply(native.reply, "apple");
    }
  }
  if (/\b(?:cook|bake|roast|prepare|season|prep|food)\b/i.test(prompt) && !isOffTopicOrVague(prompt)) {
    return textReply(t("Tell me what ingredient you’re working with and I can help with preparation, timing, or a swap."));
  }
  return textReply(buildHelpfulFallbackReply(prompt, context, modeHistory));
}
