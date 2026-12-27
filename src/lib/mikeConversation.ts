/**
 * Mike as an ordinary conversation partner.
 *
 * Mike is a nutrition coach, but at the normal chat entry points he must also
 * talk like a general assistant: write or revise a short email or poem, work a
 * word problem, explain some code, switch topics, take a correction. These
 * helpers decide WHICH lines are such conversation (never a diary read, a
 * recipe request or a food log), keep the thread role-correct and unmangled,
 * and make the one cloud request that carries the real model reply to the
 * screen.
 *
 * Pure helpers plus one request function. This module imports nothing from
 * mikeChat / mikeNotes so both of them can depend on it.
 */
import { t } from "../i18n";
import type { DietPattern, ExclusionTag } from "../data/foodTypes";
import type { NutrientId } from "../data/nutrients";
import type { MikeChatContext } from "./mikeChat";
import { mealMoment, remainingKcal } from "./mikeMealMoment";
import { consentedAiRoute, fetchJson, textViolatesPreferences } from "./mikeRecipeAssistant";

/** Plain, honest text for when no model can answer. No diary CTA. */
export const MIKE_UNAVAILABLE_REPLY =
  "I can't reach Mike's AI right now, so I can't answer that one. Check your connection or sign in and try again.";

/** The note shown instead of a reply that broke the person's food rules. */
export const MIKE_PREFERENCE_HOLD_REPLY =
  "I held that reply back because it conflicted with your food preferences. Ask me again and I'll keep it within them.";

const MAX_TURNS = 16;
const MAX_TURN_CHARS = 4000;
const MAX_REPLY_CHARS = 8000;
const CONVERSE_TIMEOUT_MS = 25_000;

/* ---------------------------------------------------------------- patterns */

/** Words that mean the line is about food, eating or the person's nutrition. */
const NUTRITION_OR_FOOD =
  /\b(?:calor\w*|kcals?|cals?|protein|carbs?|carbohydrates?|fats?|fib(?:er|re)|sugars?|sodium|salt|vitamins?|minerals?|nutri\w*|macros?|iron|zinc|calcium|magnesium|potassium|folate|omega|cholesterol|antioxidants?|diet\w*|fasting|hungry|hunger|eat|eating|eaten|ate|food|foods|meals?|breakfast|brunch|lunch|dinner|supper|snacks?|recipes?|cook\w*|bake|baking|ingredients?|vegan|vegetarian|gluten|dairy|diary|logged?|serving|portion|eggs?|toast|bread|rice|chicken|fruits?|vegetables?|veg|milk|cheese|pasta|banana|apple)\b/i;

/** Whether a line mentions food, eating or nutrition at all. */
export function mentionsNutritionOrFood(line: string): boolean {
  return NUTRITION_OR_FOOD.test(line);
}

/** Nutrients and macros (for the narrow nutrient-question rule). */
const NUTRIENT_WORD =
  /\b(?:protein|carbs?|carbohydrates?|fats?|fib(?:er|re)|sugars?|sodium|vitamins?|iron|zinc|calcium|magnesium|potassium|folate|folic|omega|selenium|iodine|biotin|b12|b6|niacin|riboflavin|thiamin|calories?|kcals?|cholesterol|antioxidants?|minerals?|nutrients?|macros?)\b/i;

const MEAL_WORD = "breakfast|brunch|lunch|dinner|supper|snacks?|meals?|dish(?:es)?";

/** The person's own diary, calories left, target or nutrient gaps. */
const DIARY_ACTION = new RegExp(
  [
    String.raw`\bmy\s+(?:diary|food\s+log|log|intake|nutrition|macros|progress)\b`,
    String.raw`\btoday['’]?s\s+(?:diary|progress|log|intake|nutrition|macros)\b`,
    String.raw`\bhow\s+(?:am|did)\s+i\s+(?:doing|do)\b`,
    String.raw`\bdid\s+i\s+(?:eat|log|have|get)\b`,
    String.raw`\bwhat\s+(?:have|did)\s+i\s+(?:eat(?:en)?|log(?:ged)?|have|had|get)\b`,
    String.raw`\bhow\s+(?:much|many)\s+(?:calories?|kcals?|cals?|protein|carbs?|carbohydrates?|fats?|fib(?:er|re)|sugars?|sodium|vitamin\s*\w*|iron|zinc|calcium|magnesium|potassium|folate)\b[^.?!]*\b(?:have\s+i|did\s+i|am\s+i|i['’]?ve|i\s+(?:have|had|ate|eaten|got)|so\s+far|today|tonight|this\s+(?:morning|afternoon|evening)|logged|my\s+(?:diary|log|day))\b`,
    String.raw`\bcalories?\s+(?:today|eaten)\b`,
  ].join("|"),
  "i",
);
const GAP_ACTION = /\b(?:what\s+am\s+i\s+(?:low\s+(?:on|in)|missing)|(?:nutrient|vitamin|mineral)\s+gaps?|low\s+(?:nutrients?|vitamins?|minerals?))\b/i;
const TARGET_ACTION =
  /\b(?:what(?:['’]?s|\s+is)\s+(?:my\s+)?(?:(?:daily|a)\s+)?(?:calorie\s+|calories\s+|energy\s+)?(?:target|goal)\b|(?:(?:my\s+)?daily\s+)?calorie\s+(?:target|goal)\b|how\s+many\s+calories\s+should\s+i\s+(?:be\s+)?(?:eat|eating|consume|consuming|have|aim\s+for)\b)/i;
const REMAINING_ACTION = new RegExp(
  [
    String.raw`\b(?:calories?|kcals?|cals?|protein|carbs?|carbohydrates?|fats?|fib(?:er|re)|macros?|sugar|sodium)\b[^.?!]{0,30}\b(?:left|remaining|to\s+go)\b`,
    String.raw`\b(?:left|remaining)\b[^.?!]{0,20}\b(?:calories?|kcals?|protein|carbs?|fats?|fib(?:er|re)|macros?)\b`,
    String.raw`\bwhat(?:['’]?s|\s+is)\s+(?:still\s+)?(?:left|remaining)\b`,
    String.raw`\bhow\s+(?:much|many)\b[^.?!]*\b(?:left|remaining)\b[^.?!]*\b(?:today|for\s+the\s+day|tonight|to\s+eat|do\s+i\s+have)\b`,
    String.raw`\bhow\s+(?:much|many)\s+(?:do\s+i\s+have|can\s+i\s+(?:still\s+)?(?:eat|have))\b[^.?!]*\b(?:left|remaining|today)\b`,
    String.raw`\b(?:left|remaining)\s+(?:for\s+)?(?:today|the\s+day|tonight)\b`,
  ].join("|"),
  "i",
);
/** A question or request about a nutrient (what it does, where to get it). */
const NUTRIENT_QUESTION = new RegExp(
  String.raw`^(?:wh\w+|how|tell|explain|describe|is|are|does|do|can|should|which)\b[^.!]*${NUTRIENT_WORD.source}|${NUTRIENT_WORD.source}[^.!?]{0,30}\b(?:do|does|good\s+for|benefits?|sources?|rich\s+in)\b|\b(?:need|want|more|higher|high|low|lower|boost)\b[^.!?]{0,20}${NUTRIENT_WORD.source}`,
  "i",
);
const RECIPE_ACTION = new RegExp(
  [
    String.raw`\brecipes?\b`,
    String.raw`\b(?:${MEAL_WORD})\s+(?:ideas?|suggestions?|options?|recommendations?)\b`,
    String.raw`\b(?:ideas?|suggestions?|options?)\s+for\s+(?:${MEAL_WORD}|something\s+to\s+eat)\b`,
    String.raw`\bwhat\s+(?:should|could|can|shall|do)\s+(?:i|we)\s+(?:eat|cook|make|have)\b`,
    String.raw`\bwhat\s+to\s+(?:eat|cook|make)\b`,
    String.raw`\b(?:cook|make|bake|fix)\s+(?:me|us)\s+(?:something|dinner|lunch|breakfast|a\s+(?:meal|snack|dish))\b|\b(?:cook|make)\s+something\s+(?:with|for|quick|easy|healthy)\b`,
    String.raw`\bwhat(?:['’]?s|\s+is)\s+(?:a|an|the)\s+(?:good|great|nice|quick|easy|healthy|light)\s+(?:dinner|lunch|breakfast|snack|meal|dish)\b`,
    String.raw`\bideas?\s+for\s+what\s+to\s+(?:bring|make|cook|eat|serve|pack)\b`,
    String.raw`\bsomething\s+(?:to\s+(?:eat|cook)|quick|easy|healthy|light|filling)\b`,
    String.raw`\b(?:quick|easy|healthy|simple|light|cozy|high[- ]protein|low[- ]carb|vegan|vegetarian)\s+(?:${MEAL_WORD})\b`,
    String.raw`\b(?:suggest|recommend|give\s+me|plan|find\s+me|show\s+me)\b[^.?!]{0,40}\b(?:${MEAL_WORD})\b`,
    String.raw`\b(?:looking\s+for|craving|in\s+the\s+mood\s+for|need|want)\b[^.?!]{0,30}\b(?:${MEAL_WORD})\b`,
    String.raw`\b\d{2,4}\s*(?:kcals?|calories|cals?)\b[^.?!]{0,30}\b(?:${MEAL_WORD})\b`,
    String.raw`^(?:(?:i\s*['’]?\s*m|i\s+am|so|really|very)\s+)*(?:hungry|starving|famished|peckish)\b`,
  ].join("|"),
  "i",
);
const SWAP_OR_TIP_ACTION =
  /\b(?:swap|substitut\w*|replacement\s+for|instead\s+of)\b[^.?!]{0,40}\b(?:dairy|milk|cream|butter|cheese|eggs?|meat|chicken|fish|tuna|beef|bread|pasta|wheat|gluten|rice|sugar|flour|oil)\b|\bhow\s+(?:do|can|should|to)\s+(?:i\s+)?(?:cook|bake|roast|prep|season|steam|fry|boil|grill)\b|\bmeal\s+prep\b|\bprep\s+ahead\b|\bcooking\s+tips?\b/i;

/** Work, money, games and errands: "left", "target" and "how am I doing" mean something else here. */
const NON_NUTRITION_CONTEXT =
  /\b(?:meetings?|to-?do|tasks?|chores?|homework|deadlines?|projects?|emails?|tax(?:es)?|chess|quarter|quarterly|work|job|career|boss|class|exams?|bills?|budget|dollars?|rent|salary|invoice|game|match|score|level|rank|season|trip|vacation|flights?|queue|page|pages|chapters?|inbox|sprint|ticket)\b/i;

/**
 * A question about a food or nutrient in general ("how many calories are in 2
 * eggs", "how much protein in chicken", "what is a calorie"), not about the
 * person's own day. The model answers it; the diary does not.
 */
export function isFoodFactQuestion(line: string): boolean {
  const text = line.trim();
  if (!text || isFoodPathLine(text)) return false;
  if (/\b(?:my|i['’]?ve|have\s+i|did\s+i|am\s+i|so\s+far|today|tonight|left|remaining|logged|diary|log|that|this|it|those|these|them)\b/i.test(text)) return false;
  return /^(?:how\s+(?:many|much)\s+(?:calories?|kcals?|cals?|protein|carbs?|carbohydrates?|fats?|fib(?:er|re)|sugars?|sodium|grams?|mg|vitamin\s*\w*|iron|zinc|calcium|magnesium|potassium|folate)\b[^.?!]*\b(?:in|does|do|has|have|is|are|per|should\s+i|need|a\s+day)\b|what(?:['’]?s|\s+is)\s+(?:a|an|the)\s+(?:calorie|kcal|macro|macronutrient|vitamin|carb|carbohydrate|gram)\b|how\s+many\s+calories\s+(?:are|is)\s+in\b)/i.test(text) ||
    /^how\s+(?:many|much)\s+(?:calories?|kcals?|protein|carbs?|fats?|fib(?:er|re)|sugars?|water)\b[^.?!]*\bshould\s+(?:an?|the)\s+(?:\w+\s+){1,3}(?:eat|consume|have|get|drink)\b/i.test(text);
}

/**
 * A line that is genuinely a nutrition-app ask: diary, calories left, the
 * calorie target, nutrient gaps, a nutrient question, meal ideas, a swap or a
 * cooking tip. Deliberately narrow: "write a note saying I have 3 days left"
 * and "If 12 people left a room of 40, how many stayed?" are NOT app actions.
 */
export function explicitAppAction(prompt: string): boolean {
  const text = prompt.trim();
  if (!text) return false;
  // "3 meetings left today", "how am I doing on my taxes", "my target for the
  // quarter": diary words in a line that is about work, money or a game.
  if (NON_NUTRITION_CONTEXT.test(text) && !NUTRIENT_WORD.test(text) && !/\b(?:diary|food\s+log|logged|eaten|ate|eat|meals?)\b/i.test(text)) {
    return false;
  }
  return DIARY_ACTION.test(text) || GAP_ACTION.test(text) || TARGET_ACTION.test(text) ||
    REMAINING_ACTION.test(text) || NUTRIENT_QUESTION.test(text) || RECIPE_ACTION.test(text) ||
    SWAP_OR_TIP_ACTION.test(text);
}

/** An explicit log command or a plain meal report: the food path owns the line. */
const LOG_COMMAND = /^(?:(?:please|pls)\s+)?(?:(?:can|could)\s+you\s+)?(?:log|record|add|track)\b|^(?:(?:ok(?:ay)?|hey|so|now)[, ]+)?(?:let['’]?s|i['’]?ll|i\s+(?:want|need|would\s+like|['’]d\s+like)\s+to|i['’]?m\s+going\s+to|going\s+to|i\s+(?:am\s+)?gonna|i\s+wanna)\s+(?:log|record|add|track)\b/i;
const MEAL_REPORT =
  /^(?:(?:i|we)\s+(?:just\s+)?|just\s+)?(?:had(?!\s+to\b)|ate|drank|eaten)\b|\b(?:i|we)\s+(?:just\s+|also\s+)?(?:had(?!\s+to\b)|ate|drank|eaten)\b/i;
/** "add 5 and 7" is arithmetic, not a log. */
const ARITHMETIC_ADD = /^add\s+[\d.,]+\s*(?:and|to|plus|\+)\s*[\d.,]+/i;

function isFoodPathLine(text: string): boolean {
  if (ARITHMETIC_ADD.test(text)) return false;
  return LOG_COMMAND.test(text) || MEAL_REPORT.test(text);
}

/** Politeness, "unrelated:" and "can you" prefixes before the real request. */
const LEAD_FILLER =
  /^(?:(?:hey|hi|ok(?:ay)?|so|now|and|also|then|please|pls|mike|unrelated|totally\s+unrelated|different\s+question|new\s+question|quick\s+question|random(?:\s+question)?|btw|by\s+the\s+way|one\s+more)\b[\s,:;.\-–—]*)+/i;
const LEAD_ASK =
  /^(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:need|want)\s+you\s+to\s+|i\s+(?:need|want|would\s+like|['’]d\s+like)\s+(?:you\s+to\s+|to\s+)?|help\s+me\s+(?:to\s+)?|let['’]?s\s+|let\s+me\s+)/i;

function requestBody(line: string): string {
  let text = line.trim().replace(LEAD_FILLER, "");
  text = text.replace(LEAD_ASK, "");
  return text.replace(LEAD_FILLER, "").trim();
}

const WRITING_VERB =
  /^(?:write|draft|compose|rewrite|re-write|revise|edit|proofread|shorten|summari[sz]e|paraphrase|rephrase|translate|brainstorm|polish|reword|outline|come\s+up\s+with|generate)\b/i;
const WRITING_VERB_ANYWHERE = /\b(?:write|draft|compose|rewrite|re-write|translate|summari[sz]e|proofread|paraphrase|rephrase)\b/i;
const WRITING_NOUN =
  /\b(?:poems?|haiku|limericks?|sonnets?|lyrics|songs?|stor(?:y|ies)|essays?|e-?mails?|letters?|speech|cover\s+letter|resume|caption|tweets?|bio|slogans?|taglines?|jokes?|riddles?|puns?|paragraphs?|blog\s+post|toasts?\s+speech|message|text\s+message|note|post|review|apology|yelp|toast)\b/i;
const WRITING_ASK = /\b(?:write|draft|compose|make|create|generate|give\s+me|tell\s+me|need|want|help|can\s+you|could\s+you)\b/i;
const BRAINSTORM = /\b(?:brainstorm|come\s+up\s+with|think\s+of|suggest|give\s+me|list)\b[^.?!]{0,40}\b(?:names?|ideas?|titles?|gifts?|slogans?|ways|reasons|options)\b|\bbrainstorm\b/i;
const STRONG_CODE =
  /```|\b(?:python|javascript|typescript|node\.?js|c\+\+|c#|rust|golang|php|ruby|sql|html|css|regex|regexp|regular\s+expression|bash|shell\s+script|stack\s+trace|syntax\s+error|unit\s+test|code\s+snippet|source\s+code|git\s+(?:commit|rebase|merge|branch))\b|\bdebug(?:ging)?\b/i;
const CODE_TASK =
  /\b(?:fix|debug|refactor|optimi[sz]e|implement|convert|explain|why\s+does|what\s+does)\b[^.?!]{0,40}\b(?:code|function|script|bug|query|class|component|test|loop|error)\b|\b(?:write|make|create)\b[^.?!]{0,30}\b(?:function|script|program|class|component|algorithm)\b/i;
const JOKE_OR_FACT = /\btell\s+me\s+(?:a|an|some)\s+(?:joke|story|fun\s+fact|riddle|poem|pun)\b|\bfun\s+fact\b/i;
const TRANSLATE_ASK = /\bhow\s+(?:do|would)\s+(?:you|i)\s+say\b|\btranslate\b|\bin\s+(?:french|spanish|german|italian|japanese|chinese|portuguese|latin|korean|russian)\b/i;
const NUMBER_WORD = String.raw`(?:\d[\d.,]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|hundred|thousand)`;

/** A line made only of numbers and operators ("17*23", "(4+5)*2 ="). */
function isBareExpression(text: string): boolean {
  const stripped = text
    .replace(/^(?:what(?:['’]?s|\s+is)|calculate|compute|solve|evaluate|equals?|=)\s*/i, "")
    .replace(/\s*[=?]*\s*$/, "");
  return /^[\d.,\s()+\-*/x×÷^%]+$/i.test(stripped) &&
    (stripped.match(/\d/g)?.length ?? 0) >= 2 &&
    /\d\s*[*/x×÷^+\-]\s*[(\d]/.test(stripped);
}

const ARITHMETIC_WORDS = new RegExp(
  [
    String.raw`\b\d[\d.,]*\s*%\s*of\s*\d`,
    String.raw`\b(?:square|cube)\s+root\b|\bsqrt\b|\bfactorial\b|\bderivative\b|\bintegral\b|\bequation\b|\balgebra\b|\bgeometry\b|\bprobabilit(?:y|ies)\b|\bprime\s+numbers?\b`,
    String.raw`\b${NUMBER_WORD}\s+(?:plus|minus|times|multiplied\s+by|divided\s+by|to\s+the\s+power(?:\s+of)?|squared|cubed)\b`,
    String.raw`\b(?:calculate|compute|solve|evaluate)\b[^.?!]*\d`,
    String.raw`\bconvert\b[^.?!]*\d[^.?!]*\b(?:to|into)\b`,
    String.raw`\bwhat(?:['’]?s|\s+is)\s+\d[\d.,]*\s*[*/x×÷^+\-]\s*\d`,
    String.raw`^add\s+[\d.,]+\s*(?:and|to|plus|\+)\s*[\d.,]+`,
  ].join("|"),
  "i",
);

const PROBLEM_NUMBER = new RegExp(String.raw`\b${NUMBER_WORD}\b`, "i");
const PROBLEM_OUTCOME = /\b(?:stayed|remain\w*|are\s+left|is\s+left|were\s+left|altogether|in\s+total|total|cost|more\s+than|fewer|each|apart|per\s+(?:hour|day|week|minute))\b/i;

// Within one question, the earliest number can match every "how" that
// any later number can. Avoid retrying the whole suffix for every quantity.
function isWordProblem(body: string): boolean {
  if (!/\bhow\b/i.test(body)) return false;
  for (const clause of body.split("?")) {
    const number = clause.search(PROBLEM_NUMBER);
    if (number < 0) continue;
    const fromNumber = clause.slice(number);
    if (/\bhow\s+(?:far|fast|long|old|tall)\b/i.test(fromNumber)) return true;
    const condition = clause.search(/\bif\b/i);
    if (condition >= 0) {
      const conditional = clause.slice(condition);
      const quantity = conditional.search(PROBLEM_NUMBER);
      if (quantity >= 0 && /\bhow\s+(?:many|much|long|far|fast|old|tall|heavy|often)\b/i.test(conditional.slice(quantity))) return true;
    }
    const how = fromNumber.search(/\bhow\s+(?:many|much|far|fast|long|old)\b/i);
    if (how >= 0 && PROBLEM_OUTCOME.test(fromNumber.slice(how))) return true;
  }
  return false;
}

const SOCIAL_ADVICE_AFTER_MEAL = /\b(?:with|at|for)\s+(?:my|our)\s+(?:boss|manager|coworkers?|colleagues?|mom|dad|mother|father|parents|in-?laws|friends?|date|ex|partner|team|client)\b[^?]*,\s*(?:what|how)\s+(?:do|should|can|would)\s+i\s+(?:say|tell|respond|reply|ask|handle|deal|answer|bring\s+up)\b/i;
const UNIT_CONVERSION =
  /\bconvert\b[^.?!]*\d[^.?!]*\b(?:to|into)\b|\b\d[\d.]*\s*°?\s*(?:f|c|fahrenheit|celsius)\s+(?:to|in)\b|\b(?:recipe|calls?\s+for)\b[^.?!]*\bhow\s+(?:many|much)\b[^.?!]*\b(?:double|triple|half|twice|scale|serves?|servings?|people)\b|\b(?:recipe|calls?\s+for|instructions?|package)\b[^.?!]*\b\d[\d./]*\s*(?:cups?|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|lbs?|pounds?|ml|grams?|kg)\b[^?]*\bhow\s+many\s+(?:grams?|ounces?|oz|ml|cups?|tablespoons?|tbsp|teaspoons?|tsp|pounds?|lbs?|kg)\b/i;
const NON_FOOD_RECORD_OR_ADD =
  /^(?:record\s+(?:a\s+|an\s+|my\s+)?(?:voice|video|audio|call|meeting|podcast|song|memo|screen|lecture)|add\s+(?:a\s+|an\s+|some\s+)?(?:ps|p\.s\.|comments?|functions?|buttons?|tests?|paragraphs?|sections?))\b/i;
const REPLY_TASK = /\b(?:reply|respond|answer)\s+(?:to|for)\b[^.?!]{0,40}\b(?:text|message|email|dm|invite|invitation|comment|review)\b|\bhelp\s+me\s+(?:reply|respond)\b/i;
const CODE_SYMBOLS = /[{}();]|=>|\bdef\b|\bfunction\b|\bconst\b|\breturn\b|^\s{2,}\S/m;
const RECOMMEND_NONFOOD =
  /\b(?:recommend|suggest)\b[^.?!]{0,40}\b(?:books?|movies?|films?|shows?|series|podcasts?|songs?|albums?|games?|apps?|gifts?|names?|titles?|topics?|laptops?|phones?|courses?|tools?|destinations?|hotels?|hobbies|hobby|documentar\w+|youtubers?|channels?)\b/i;
const CARD_OR_CRAFT =
  /\b(?:birthday|greeting|christmas|valentine['’]?s?|thank[- ]you)\s+cards?\b|\b(?:costume|craft|diy)\b/i;
const APP_OR_PROJECT_IDEA = /\bidea\s+for\s+(?:an?\s+|my\s+)?(?:app|business|startup|story|project|game|website|book|video|podcast|talk|presentation|song)\b|\btalk\s+topics?\b/i;
/** Quantities that are plainly not food: money, distance, time, people. */
const NON_FOOD_QUANTITY =
  /\b\d[\d,.]*\s*(?:dollars?|bucks|euros?|pounds?|usd|miles?|km|kilomet(?:er|re)s?|mph|kph|met(?:er|re)s?|hours?|people|students|cars|books|pages|passengers|workers|friends)\b|[$€£]\s*\d|\b\d[\d,.]*\s*(?:am|pm)\b/i;
const MEASURE_QUESTION = /\bhow\s+(?:many|much|far|fast|long|old|tall|heavy|often|big)\b|\bwhat(?:['’]?s|\s+is)\s+(?:its|the|their|his|her)\s+(?:speed|average|total|area|volume|rate|distance|cost|price|sum|product|difference)\b|\bhow\s+(?:do|should|can)\s+i\s+split\b/i;
const KNOWLEDGE_START = /^(?:what|who|whom|whose|when|where|which|why|how)\b/i;
const PERSONAL_OR_APP = /\b(?:i|i['’]m|i['’]ve|i['’]d|me|my|mine|we|our|app|diary|today|tonight|tomorrow|this\s+week|mike)\b/i;
const KNOWLEDGE_FOLLOW_UP = /^(?:what|how)\s+about\b|^what\s+else\b|^(?:why|how\s+much|how\s+many|what|how)\??$/i;

/**
 * Whether a line is a clear general task rather than a nutrition-app ask:
 * writing/drafting/rewriting/translating/summarizing/brainstorming, code,
 * arithmetic, word problems, or general knowledge unrelated to the person's
 * diary. False for food logs, meal reports ("I had two eggs", including the
 * mixed "I had two eggs, how much protein is that?"), calories left, the
 * calorie target, recipe asks and nutrient questions. A meal report or log
 * command always wins over a task word.
 */
/** A line that OPENS with a drafting/editing/translating verb is a task, even when the text it is about says "I had". */
const LEADING_TASK_VERB =
  /^(?:write|draft|compose|rewrite|re-write|revise|edit|proofread|shorten|summari[sz]e|paraphrase|rephrase|translate|reword|polish)\b/i;
const WRITE_TO_DIARY = /^write\s+(?:this\s+|that\s+|it\s+)?(?:down|in|into)\b|\bwrite\s+(?:this|that|it)\s+down\b|\b(?:in|to|into)\s+my\s+(?:diary|food\s+log|log|journal)\b/i;

/** Whether the line opens with a task verb ("write a toast, we had the best pasta"). */
export function leadsWithTaskVerb(line: string): boolean {
  const body = requestBody(line.trim());
  return LEADING_TASK_VERB.test(body) && !WRITE_TO_DIARY.test(body);
}

export function isGeneralTask(line: string): boolean {
  const text = line.trim();
  if (!text) return false;
  if (leadsWithTaskVerb(text)) return true;
  // "ate lunch with my boss, it was awkward, what do I say": the meal is only
  // the backdrop for a social question.
  if (SOCIAL_ADVICE_AFTER_MEAL.test(text)) return true;
  // Unit conversions and "reply to this text" are tasks, whatever food they mention.
  if (UNIT_CONVERSION.test(text) || NON_FOOD_RECORD_OR_ADD.test(requestBody(text)) || REPLY_TASK.test(text) || /\b(?:interview|trivia|quiz)\s+questions?\b/i.test(text)) return true;
  if (isFoodPathLine(text)) return false;
  const body = requestBody(text);
  if (!body) return false;

  // A pasted list or text followed by an instruction on the last line ("summarize these").
  const lastLine = text.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";
  if (/\n/.test(text) && WRITING_VERB.test(requestBody(lastLine)) && !/\b(?:meal\s+plan|recipes?|menu)\b/i.test(lastLine)) return true;
  // Code pasted over several lines, a generic "list N <things>", recommendations
  // that are not food, and "write it" style asks.
  if (/\n/.test(text) && CODE_SYMBOLS.test(text)) return true;
  if (RECOMMEND_NONFOOD.test(body) || CARD_OR_CRAFT.test(body) || APP_OR_PROJECT_IDEA.test(body)) return true;
  if (/^(?:list|name)\s+\d+\s+[a-z]+/i.test(body) && !NUTRITION_OR_FOOD.test(body)) return true;
  if (/(?:^|[,.;]\s*)(?:explain|elaborate)(?:\s+(?:it|that|this|please|more))?\s*[.!]?$/i.test(body) && !NUTRITION_OR_FOOD.test(body)) return true;
  if (WRITING_VERB_ANYWHERE.test(body) && /\b(?:agenda|entry|invitation|invite|itinerary|schedule|bio|summary|reminder)\b/i.test(body) &&
      !/\b(?:meal\s+plan|recipes?|menu)\b/i.test(body)) return true;
  // Strong, unambiguous tasks win over app-ish nouns ("write a poem about
  // dinner ideas", "write a note saying I have 3 days left").
  if (WRITING_VERB.test(body) && !/^brainstorm\b|^come\s+up\s+with\b|^generate\b/i.test(body) && !WRITE_TO_DIARY.test(body)) return true;
  if (STRONG_CODE.test(text) || CODE_TASK.test(body)) return true;
  if (WRITING_VERB_ANYWHERE.test(body) && WRITING_NOUN.test(body) && WRITING_ASK.test(body)) return true;
  if (JOKE_OR_FACT.test(body)) return true;
  if (WRITING_NOUN.test(body) && /\b(?:poems?|haiku|limericks?|sonnets?|lyrics|e-?mails?|cover\s+letter|speech|essays?)\b/i.test(body) &&
      WRITING_ASK.test(body)) return true;

  // The rest must not be about the person's nutrition.
  if (explicitAppAction(text)) return false;
  if (WRITING_VERB.test(body)) {
    // brainstorm / come up with / generate: a food ask stays a recipe ask.
    return !NUTRITION_OR_FOOD.test(body) || BRAINSTORM.test(body) && !RECIPE_ACTION.test(body);
  }
  if (BRAINSTORM.test(body) && !NUTRITION_OR_FOOD.test(body)) return true;
  if (TRANSLATE_ASK.test(body) && !NUTRITION_OR_FOOD.test(body)) return true;

  if (NUTRITION_OR_FOOD.test(body)) return false;
  if (isBareExpression(body) || ARITHMETIC_WORDS.test(body)) return true;
  if (isWordProblem(body)) return true;
  if (NON_FOOD_QUANTITY.test(body) && MEASURE_QUESTION.test(body)) return true;
  if (KNOWLEDGE_START.test(body) && !KNOWLEDGE_FOLLOW_UP.test(body) && !PERSONAL_OR_APP.test(body) &&
      body.split(/\s+/).filter(Boolean).length >= 3) {
    return true;
  }
  if (/^explain\b/i.test(body) || /^(?:define|translate)\b/i.test(body)) return true;
  return false;
}

/** Turn roles Mike's code uses: the chat page calls the assistant "mike". */
export interface ConversationTurn {
  role: "user" | "mike" | "assistant";
  text: string;
}

/** Whether a recent turn clearly belonged to the nutrition app (diary, recipe, log). */
function isAppTurn(text: string): boolean {
  return explicitAppAction(text) || isFoodPathLine(text) || /^\s*\d/.test(text);
}

/**
 * Whether the live thread is a general conversation: the most recent turn that
 * says what the thread is about was a general task, and no recipe/diary/food
 * turn came after it. Terse follow-ups ("make it shorter", "thanks", "now in
 * French", "ok and 5 more") carry no topic of their own and stay general.
 */
export function isGeneralThread(history: readonly ConversationTurn[] | undefined): boolean {
  const userTurns = (history ?? []).filter((turn) => turn.role === "user").map((turn) => turn.text);
  for (let index = userTurns.length - 1, seen = 0; index >= 0 && seen < 6; index -= 1, seen += 1) {
    const text = userTurns[index] ?? "";
    if (isGeneralTask(text)) return true;
    if (isAppTurn(text)) return false;
  }
  return false;
}

/**
 * The provider-facing thread: roles are 'user' or 'assistant' ("mike" is the
 * assistant), the last 16 turns, each at most 4,000 characters, with newlines
 * and indentation exactly as written.
 */
export function conversationHistory(
  history: readonly ConversationTurn[] | undefined,
): Array<{ role: "user" | "assistant"; text: string }> {
  return (history ?? [])
    .filter((turn) => typeof turn?.text === "string" && turn.text.trim().length > 0)
    .map((turn) => ({
      role: turn.role === "user" ? ("user" as const) : ("assistant" as const),
      text: turn.text.replace(/\r\n?/g, "\n").slice(0, MAX_TURN_CHARS),
    }))
    .slice(-MAX_TURNS);
}

/**
 * The line asks Mike to RECOMMEND something to eat or cook (meal ideas, "what
 * should I make", a meal plan, a recipe), so a diet breach in the reply is a
 * real problem. A bare food word is not enough: a writing or code task that
 * merely mentions food ("write an email declining a chicken dinner
 * invitation") must come through untouched, even for a vegetarian.
 */
const MEAL_ADVICE_ASK = new RegExp(
  [
    String.raw`\bwhat\s+(?:should|can|could|shall|do)\s+(?:i|we)\s+(?:eat|cook|make|have|order|pack|bring)\b`,
    String.raw`\bwhat\s+to\s+(?:eat|cook|make|order|have|pack)\b`,
    String.raw`\b(?:suggest|recommend|plan|find\s+me)\b[^.?!]{0,40}\b(?:meals?|dinners?|lunch(?:es)?|breakfasts?|snacks?|dish(?:es)?|recipes?|something\s+to\s+eat)\b`,
    String.raw`\b(?:meals?|dinner|lunch|breakfast|snack|dish|recipe)\s+(?:ideas?|suggestions?|options?|plan)\b`,
    String.raw`\bideas?\s+for\s+(?:meals?|dinner|lunch|breakfast|snacks?|something\s+to\s+(?:eat|cook))\b`,
    String.raw`\b(?:meal\s+(?:plan|prep)|menu|recipes?)\b`,
    String.raw`\bsomething\s+(?:to\s+(?:eat|cook|make)|quick\s+to\s+(?:eat|cook|make))\b`,
    String.raw`\b(?:cook|make|bake)\s+(?:me|us)\b`,
    String.raw`\b(?:good|great|nice|quick|easy|healthy|light)\s+(?:dinner|lunch|breakfast|snack|meal|dish)\b`,
    String.raw`\bideas?\s+for\s+what\s+to\s+(?:bring|make|cook|eat|serve|pack|order)\b|\bwhat\s+to\s+(?:bring|serve)\b`,
    String.raw`\bideas?\s+for\s+(?:an?\s+|my\s+|a\s+)?(?:[\w-]+\s+){0,2}(?:snacks?|meals?|dinners?|lunch(?:es)?|breakfasts?|desserts?|treats?)\b`,
    String.raw`\bgive\s+me\b[^.?!]{0,40}\b(?:shake|smoothie|snack|dessert|drink|meal|dish|breakfast|lunch|dinner|treat)\b`,
    String.raw`\b(?:shake|smoothie|dessert|treat|snack|drink)\s+(?:idea|recipe|suggestion)s?\b`,
    String.raw`\bwhat\s+goes\s+(?:well\s+)?with\b|\bpairs?\s+(?:well\s+)?with\b|\bside\s+(?:dish|for)\b`,
    String.raw`\banything\s+\w+\s+(?:i|we)\s+can\s+(?:have|eat|snack\s+on|try)\b|\bwhat\s+(?:can|could|should)\s+i\s+(?:have|eat|snack|add|pair|put)\b`,
    String.raw`^(?:(?:i\s*['’]?\s*m|i\s+am|so|really|very)\s+)*(?:hungry|starving|famished|peckish)\b`,
  ].join("|"),
  "i",
);
/** A writing or code task: food in it is subject matter, not advice. */
const NOT_MEAL_ADVICE_TASK =
  /\b(?:e-?mails?|letters?|messages?|texts?|notes?|poems?|haiku|limericks?|songs?|lyrics|stor(?:y|ies)|essays?|speech|toasts?|invitations?|invites?|replies|reply|captions?|tweets?|jokes?|translate|python|javascript|typescript|sql|regex|function|script)\b|```/i;

/** Whether a reply that breaks the person's diet should be held back. */
export function isMealAdviceAsk(prompt: string): boolean {
  if (!MEAL_ADVICE_ASK.test(prompt)) return false;
  // "write a meal plan" / "give me a recipe email" is still meal advice.
  if (NOT_MEAL_ADVICE_TASK.test(prompt) && !/\b(?:meal\s+(?:plan|prep|ideas?)|menu|recipes?|what\s+(?:should|can)\s+i\s+(?:eat|cook|make))\b/i.test(prompt)) {
    return false;
  }
  return true;
}

/**
 * The only protection kept on a conversation reply: a reply that breaks the
 * person's diet or exclusions while they asked for food to eat or cook is held
 * back. Everything else (numbers, lists, code) reaches the screen untouched.
 */
export function guardConversationReply(
  reply: string,
  prompt: string,
  diet: DietPattern,
  exclusions: readonly ExclusionTag[],
  energyBasis?: MikeChatContext["energyBasis"],
): string {
  let out = reply;
  // Track-only people have no calorie target: a reply that states one is wrong
  // however it was asked for (the cloud edge applies the same rule).
  if (energyBasis === "none") out = dropTrackOnlyTargetSentences(out);
  if (isMealAdviceAsk(prompt) && textViolatesPreferences(out, diet, exclusions)) {
    return t("I held that reply back because it conflicted with your food preferences. Ask me again and I'll keep it within them.");
  }
  return out;
}

const TRACK_ONLY_TARGET_PATTERNS: RegExp[] = [
  /\b(?:your|their)\s+(?:\w+\s+){0,2}?(?:calorie|kcal|energy)\s+(?:target|goal|budget|allowance|limit)\b/i,
  /\b(?:calories?|kcal)\s+(?:you\s+have\s+)?(?:left|remaining)\b/i,
  /\b(?:left|remaining)\s+(?:calories|kcal)\b/i,
  /\bhow\s+many\s+(?:calories|kcal)\s+(?:you\s+)?(?:have|has)\s+left\b/i,
  /\byou\s+(?:should\s+|could\s+|might\s+|can\s+)?aim\s+for\b[^.!?\n]*\d[\d,]*\s*(?:calories|kcal)\b/i,
  /\byou\s+(?:should|ought\s+to|need\s+to)\s+(?:eat|have|consume)\b[^.!?\n]*\d[\d,]*\s*(?:calories|kcal)\b/i,
];

/** Drops sentences (outside fenced code) that state a calorie target or calories left. */
function dropTrackOnlyTargetSentences(reply: string): string {
  const segments = reply.split(/(```[\s\S]*?(?:```|$))/);
  let dropped = false;
  const rebuilt = segments.map((segment, index) => {
    if (index % 2 === 1) return segment;
    return segment.split("\n").map((line) => {
      if (!line.trim()) return line;
      const indent = /^\s*/.exec(line)?.[0] ?? "";
      const sentences = line.trim().split(/(?<=[.!?])\s+/);
      const kept = sentences.filter((sentence) => !(/[=×*]|\d\s*[+\-]\s*\d/.test(sentence) && !/\byour\b/i.test(sentence)) && !TRACK_ONLY_TARGET_PATTERNS.some((p) => p.test(sentence)) || (/[=×*]|\d\s*[+\-]\s*\d/.test(sentence) && !/\byour\b/i.test(sentence)));
      if (kept.length !== sentences.length) dropped = true;
      return kept.length === sentences.length ? line : kept.length > 0 ? indent + kept.join(" ") : null;
    }).filter((line): line is string => line !== null).join("\n");
  });
  if (!dropped) return reply;
  const result = rebuilt.join("").replace(/\n{3,}/g, "\n\n").trim();
  return result.length > 0 ? result : t("I can't confirm numbers for your day from here.");
}

export interface AskMikeConversationParams {
  prompt: string;
  history?: readonly ConversationTurn[];
  diet: DietPattern;
  exclusions: readonly ExclusionTag[];
  focusNutrients?: readonly NutrientId[];
  context?: MikeChatContext;
  signal?: AbortSignal;
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: string }).name === "AbortError";
}

/**
 * The cloud converse request. Same route, headers and gates as the coach; the
 * body carries `mode: "converse"` and no candidate recipes. Returns the model's
 * reply (newlines kept, at most 8,000 characters) or null when the route or
 * the model is unavailable. An abort is rethrown as an AbortError.
 */
export async function askMikeConversation(params: AskMikeConversationParams): Promise<string | null> {
  const route = await consentedAiRoute();
  if (!route) return null;
  const { prompt, diet, exclusions, signal, context } = params;
  const moment = mealMoment();
  try {
    const result = await fetchJson<unknown>(route.url, {
      method: "POST",
      body: {
        mode: "converse",
        prompt,
        history: conversationHistory(params.history),
        diet,
        exclusions,
        focusNutrients: params.focusNutrients ?? [],
        context: {
          foodNames: [...new Set(context?.foodNames ?? [])].slice(0, 12),
          totals: Object.fromEntries(
            (["energy", "protein", "carbohydrates", "totalFat"] as const)
              .map((id) => [id, context?.totals?.[id]] as const)
              .filter(([, total]) => total?.sum != null),
          ),
          targets: context?.targets ?? null,
          lowNutrients: context?.lowNutrients ?? [],
          ...(context?.dayContext?.length ? { dayContext: [...context.dayContext] } : {}),
          ...(context?.energyBasis ? { energyBasis: context.energyBasis } : {}),
          remainingKcal: context?.energyBasis === "none" ? null : remainingKcal(context?.totals, context?.targets),
          localTime: moment.clock,
          mealNow: moment.label,
        },
      },
      headers: route.headers,
      redirect: route.headers ? "manual" : undefined,
      signal,
      timeoutMs: CONVERSE_TIMEOUT_MS,
    });
    signal?.throwIfAborted();
    if (!result || typeof result !== "object" || Array.isArray(result)) return null;
    const data = result as { reply?: unknown };
    if (typeof data.reply !== "string") return null;
    const reply = data.reply.replace(/\r\n?/g, "\n").trim().slice(0, MAX_REPLY_CHARS);
    if (!reply) return null;
    return guardConversationReply(reply, prompt, diet, exclusions, context?.energyBasis);
  } catch (error) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (isAbortError(error)) throw error;
    return null;
  }
}
