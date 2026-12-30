import type { Food, Serving } from "../data/foodTypes";
import { readServing } from "./servingReader";
import { normalizeFractions, servingQuantity } from "./servingQuantity";

/**
 * The one reader for how much of a food someone says or types: "half a", "two thirds of a", "1½", "0.5", "a couple of".
 *
 * `writeAmounts` first turns every spoken amount in a line into digits ("one and three quarters" is "1 3/4"), so an "and"
 * inside an amount is never taken for the one between two foods. `readAmount` then reads the amount a food opens with. Both
 * use `servingQuantity`, the same number reader as a printed serving size.
 */

/** "A few" has no exact number. Three is the smallest count people use it for, and the person checks it before logging. */
export const A_FEW = 3;

const SMALL_NUMBERS: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
/** Parts of a whole. "Third", "fourth", "fifth" and "eighth" are also places in a row ("my third coffee"). */
const PARTS: Readonly<Record<string, number>> = {
  half: 2, halves: 2, third: 3, thirds: 3, quarter: 4, quarters: 4, fourth: 4, fourths: 4, fifth: 5, fifths: 5, eighth: 8, eighths: 8,
};

const WORDS = Object.keys(SMALL_NUMBERS).join("|");
const DIGIT_WORDS = "one|two|three|four|five|six|seven|eight|nine";
const PART = Object.keys(PARTS).join("|");
const COUNT = String.raw`(?:a|an|\d+|${WORDS})`;
/** Things that hold, cut or measure a food. */
const HOLDER = "cups?|tablespoons?|tbsps?|teaspoons?|tsps?|bowls?|slices?|pieces?|scoops?|servings?|handfuls?|glass(?:es)?|mugs?|cans?|bottles?|bars?|ounces?|oz|pounds?|lbs?|fl oz|grams?|ml";

/** Weights and measures, as they are said after a food: "salmon, 6 ounces". */
export const MEASURE_WORD = String.raw`(?:fl\.?\s*oz|fluid\s+ounces?|ounces?|oz|pounds?|lbs?|kilograms?|kilos?|kg|grams?|g|millilit(?:er|re)s?|ml|lit(?:er|re)s?|cups?|tablespoons?|tbsps?|teaspoons?|tsps?|slices?|pieces?|scoops?)\b`;

const NUMBER_WORD_RUN = new RegExp(
  String.raw`\b(?:(?:a|${DIGIT_WORDS})\s+(?:hundred|thousand)|hundred|${WORDS})\b(?:[\s-]+(?:(?:a|${DIGIT_WORDS})\s+)?(?:hundred|thousand|${WORDS})\b)*`, "gi");

/** Foods named with a number word: it is not how much was eaten. */
const NAMED_WITH_AMOUNT = /\bhalf\s+and\s+half\b|\b(?:half|quarter|third)[\s-]+pounders?\b|\bhalf[\s-]+(?:fat|baked|caff?|sweet)\b/gi;

function numberRunValue(run: string): number | null {
  let total = 0;
  let current = 0;
  let any = false;
  for (const word of run.toLowerCase().split(/[\s-]+/)) {
    if (word === "a") { current = 1; continue; }
    if (word === "hundred") { current = (current || 1) * 100; any = true; continue; }
    if (word === "thousand") { total += (current || 1) * 1000; current = 0; any = true; continue; }
    const value = SMALL_NUMBERS[word];
    // "Two eight ounce steaks": two numbers side by side, not one.
    if (value === undefined || current % (value < 10 ? 10 : 100) !== 0 || (value < 10 && current % 100 === 10)) return null;
    current += value;
    any = true;
  }
  return any ? total + current : null;
}

const countOf = (word: string | undefined) => {
  const lower = word?.toLowerCase() ?? "a";
  return /^\d/.test(lower) ? Number(lower) : SMALL_NUMBERS[lower] ?? 1;
};
const written = (value: number) => String(Math.round(value * 10_000) / 10_000);

const WHOLE_AND_PART = new RegExp(String.raw`\b(\d+|${WORDS})\s+and\s+(?:(a|an|one|two|three|\d+)[\s-]+)?(${PART})\b(?:\s+of)?(?:\s+(?:a|an|the)\b)?`, "gi");
const HOLDER_AND_PART = new RegExp(String.raw`\b(${COUNT})\s+(${HOLDER})\s+and\s+a\s+(half|quarter|third)\b`, "gi");
const FOOD_AND_HALF = new RegExp(String.raw`\b(${COUNT})\s+((?:(?!and\b|with\b|plus\b)[a-z'-]+\s+){1,4})and\s+a\s+half(?=\s*(?:$|[,.;!]|(?:and|with|plus|for)\b))`, "gi");
const PART_OF = new RegExp(String.raw`\b(?:(${COUNT})[\s-]+)?(${PART})\b([\s-]+of\b)?(?:\s+(?:a|an|the|my)\b)?(?=[\s-]+(\S+))[\s-]*`, "gi");
const DOZEN = new RegExp(String.raw`\b(?:(\d+\s+\d+/\d+|\d+/\d+|\d+(?:\.\d+)?|a|an|${WORDS})\s+)?dozen(?:\s+of)?\b`, "gi");
const PART_OF_COUNT = new RegExp(String.raw`(?<![\d.]\s?)\b(\d+/\d+)\s+(?:of\s+)?(\d+(?:\.\d+)?|${WORDS})\b(?![/%])(?=\s*((?:(?!(?:and|with|plus|of|for)\b)[a-z'-]+\s*){0,5}))`, "gi");
const HOLDER_FIRST = new RegExp(`^(?:${HOLDER}|g|kg|kilos?|kilograms?|fluid ounces?|dozen)\\b`, "i");
/** "Half of 12 nuggets" is 6 and "half a 14 oz steak" 7 oz, but "half a 12 grain bagel" is half a bagel. */
const isCount = (what: string) => !what.trim() || HOLDER_FIRST.test(what) || /[^sui]s$/i.test(what.trim());
/** "8-ounce" is "8 ounce". */
const JOINED_MEASURE = new RegExp(String.raw`\b(\d+(?:\.\d+)?|${WORDS})-(?=(?:${HOLDER}|g|kg|fl)\b)`, "gi");
const HOLDER_AND_WRITTEN_PART = new RegExp(String.raw`\b(${COUNT})\s+(${HOLDER})\s+and\s+(\d+/\d+)(?=\s+of\s+(?!an?\b))`, "gi");

/** Write every spoken amount in a line as digits: "half a pizza and two thirds of a cup of rice" is "1/2 pizza and 2/3 cup of
 *  rice". Single number words ("two eggs"), "a couple" and "a few" stay, for `readAmount`. */
export function writeAmounts(text: string): string {
  const names: string[] = [];
  let out = text.replace(NAMED_WITH_AMOUNT, (name) => `\u0001${names.push(name) - 1}\u0001`);
  out = normalizeFractions(out)
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/(\d),(?=\d{1,2}(?!\d))/g, "$1.")
    .replace(/\b(\d+(?:\.\d+)?|one|two|three)\s+per\s?cent\b/gi, (_m, n: string) => `${countOf(n)}%`)
    // How wide a pizza is does not say how much was eaten.
    .replace(/\b\d+(?:\.\d+)?[\s-]*(?:inch(?:es)?\b|")\s*/gi, "")
    .replace(JOINED_MEASURE, "$1 ")
    .replace(new RegExp(String.raw`\b(\d+|${WORDS})\s+and\s+(?=\d+/\d+)`, "gi"), (_m, n: string) => `${countOf(n)} `)
    .replace(new RegExp(String.raw`\b(hundred|thousand)\s+and\s+(?=(?:${WORDS})\b)`, "gi"), "$1 ")
    .replace(NUMBER_WORD_RUN, (run) => {
      if (!/[\s-]/.test(run.trim()) && !/hundred|thousand/i.test(run)) return run;
      const value = numberRunValue(run);
      if (value !== null) return String(value);
      return /\b(?:a|hundred|thousand)\b/i.test(run) ? run : run.split(/[\s-]+/).map(countOf).join(" ");
    });
  out = out
    .replace(HOLDER_AND_PART, (_m, n: string, holder: string, part: string) => `${countOf(n)} 1/${PARTS[part.toLowerCase()]} ${holder}`)
    .replace(HOLDER_AND_WRITTEN_PART, (_m, n: string, holder: string, part: string) => `${countOf(n)} ${part} ${holder}`)
    .replace(WHOLE_AND_PART, (_m, n: string, top: string | undefined, part: string) => `${countOf(n)} ${countOf(top)}/${PARTS[part.toLowerCase()]}`)
    .replace(FOOD_AND_HALF, (_m, n: string, food: string) => `${countOf(n)} 1/2 ${food.trim()}`)
    .replace(PART_OF, (all, top: string | undefined, part: string, of: string | undefined, next: string) => {
      const word = part.toLowerCase();
      const place = /^(?:third|fourth|fifth|eighth)$/.test(word);
      if (place && (!top || !/^(?:one|1)$/i.test(top)) && !of && !new RegExp(`^(?:${HOLDER})$`, "i").test(next)) return all;
      if (word.endsWith("s") && !top) return all;
      return `${countOf(top)}/${PARTS[word]} `;
    })
    .replace(DOZEN, (_m, n: string | undefined) => written((n && /^\d/.test(n) ? servingQuantity(n) : countOf(n)) * 12))
    .replace(PART_OF_COUNT, (all, part: string, n: string, what: string) => (isCount(what) ? written(servingQuantity(part) * countOf(n)) : all));
  // eslint-disable-next-line no-control-regex
  return out.replace(/\u0001(\d+)\u0001/g, (_m, i: string) => names[Number(i)]!);
}

export interface SpokenAmount {
  quantity: number;
  /** What follows the amount: "slices of pizza". */
  rest: string;
  /** An amount was said. Without one the food counts once. */
  stated: boolean;
  /** Said loosely ("a few"), so the number is a guess. */
  vague: boolean;
}

const HEDGE = /^(?:about|around|roughly|approximately|almost|nearly|maybe|probably)\s+(?=\S)/i;
const WRITTEN = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|\.\d+)(?![\d/%.])(?:\s*[x×](?=\s))?(?:\s+|(?=[a-z]))/i;
const SPOKEN = new RegExp(String.raw`^(?:(?:a\s+)?(couple)(?:\s+of)?|(?:a\s+|some\s+)?(few)(?:\s+of)?|(several)|(a|an|${WORDS}))\s+`, "i");
/** "1/2 of a pizza", "0.5 of the pizza". */
const OF_THE = /^(?:of\s+)?(?:(?:a|an|the|my)\s+)|^of\s+/i;

/** The amount at the start of one food, after `writeAmounts`. */
export function readAmount(text: string): SpokenAmount {
  const said = text.trim().replace(HEDGE, "");
  const digits = WRITTEN.exec(said);
  const value = digits ? servingQuantity(digits[1]!) : NaN;
  if (digits && value > 0) return { quantity: value, rest: said.slice(digits[0].length).replace(OF_THE, "").trim(), stated: true, vague: false };
  const words = SPOKEN.exec(said);
  if (!words) return { quantity: 1, rest: said, stated: false, vague: false };
  const vague = Boolean(words[2] || words[3]);
  const quantity = words[1] ? 2 : vague ? A_FEW : countOf(words[4]);
  return { quantity: quantity || 1, rest: said.slice(words[0].length).replace(/^(?:of\s+)?(?:the|my)\s+/i, "").trim(), stated: true, vague };
}

/** "pizzas" is a pizza, "sandwiches" a sandwich and "potatoes" a potato. */
const singular = (word: string) => word.toLowerCase().replace(/(ch|sh|x|ss|o)es$/, "$1").replace(/([^s])s$/, "$1");

const NUMBER = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?`;
/** Said of a part of the food, so not the food itself: "slice pizza", "cup, crumbs". */
const PART_WORDS = "slices?|pieces?|wedges?|cups?|oz|package|can|jar|tbsp|tsp";

export interface NamedServing {
  serving: Serving;
  /** How many of the word one serving holds: 2 for "2 slices (56 g)", 0.5 for "1/2 pizza". */
  count: number;
}

/** The food's serving that is counted in this word: "slice", "pizza". */
export function servingNamed(servings: readonly Serving[], word: string): NamedServing | null {
  const escaped = singular(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(String.raw`^(?:serving\s+)?(?:(${NUMBER})\s+)?(?:(?!(?:${PART_WORDS})\b)[a-z-]+\s+)?${escaped}(?:e?s)?\b`, "i");
  for (const serving of servings) {
    if (!(serving.grams > 0)) continue;
    const name = normalizeFractions((readServing(serving.label, serving.grams).name || serving.label).replace(/\([^)]*\)/g, " ").trim());
    const match = pattern.exec(name);
    const count = match ? servingQuantity(match[1] ?? "1") : NaN;
    if (count > 0) return { serving, count };
  }
  return null;
}

/** One whole piece of a food, as the databases call it. */
const WHOLE = ["medium", "whole", "each", "item", "fruit", "large"];

/** Nobody means a whole turkey by "a turkey". */
const MOST_OF_ONE = 1200;
const PART_OF_ONE = /\b(?:slices?|pieces?|wedges?|strips?|(?:skin|bone|meat) (?:only|removed))\b/i;

/** The food's serving that is one of the food itself: a "pizza" or "pie" for "half a pizza", a "medium" for "a peach". */
export function wholeServing(food: Pick<Food, "servings">, query: string): NamedServing | null {
  const noun = query.trim().split(/\s+/).at(-1) ?? "";
  const names = singular(noun) === "pizza" ? [noun, "pie"] : [noun, ...WHOLE];
  // A "medium slice" is not one turkey, and "a croissant" is not the mini one unless that was said.
  const servings = food.servings.filter(({ label }) => {
    const size = /\b(?:mini|miniature|jumbo|family)\b/i.exec(label)?.[0].toLowerCase();
    return !PART_OF_ONE.test(label.replace(/\([^)]*\)/g, " ")) && (!size || query.toLowerCase().includes(size.slice(0, 4)));
  });
  for (const name of names) {
    const found = name && servingNamed(servings, name);
    // A label that says "1/4 pizza" is sure of its size, however big.
    if (found && (found.count < 1 || found.serving.grams / found.count <= MOST_OF_ONE)) return found;
  }
  return null;
}
