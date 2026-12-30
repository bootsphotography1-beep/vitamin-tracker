import { t } from "../i18n";
import { normalizeFractions, servingQuantity } from "./servingQuantity";

/**
 * The one reader for a printed serving size, whatever a food database made of it: "2 oz (56 g)", "56 g (2 oz)",
 * "0.333 CUP | ABOUT (56 g)", "1 biscuit 12,5 g", "28 g (9 CHIPS | ABOUT)".
 *
 * Open Food Facts stores what a contributor or a text scan typed, so the unit is often damaged ("2 1 (56 g)",
 * "10 z (28 g)", "2 | (56 g)"). The printed weight is the check: 2 of something weighing 56 g is 2 oz. When the weight
 * does not settle it the measure is dropped, never guessed, and the food shows "1 serving".
 */
export interface ServingReading {
  /** The household measure as it is shown: "2 oz", "1/3 cup", "3 biscuits". "" when the label only gives a weight. */
  name: string;
  /** The weight the label prints, else the weight of its measure. `amount` is grams, or millilitres when `volume`. */
  weight: { amount: number; volume: boolean; printed: boolean } | null;
}

const OZ = 28.3495;
const FL_OZ = 29.5735;
/** Millilitres in the kitchen measures. */
const KITCHEN: Readonly<Record<string, number>> = { cup: 236.588, tbsp: 14.7868, tsp: 4.9289 };
/** Grams or millilitres in every household unit. */
const SIZES: Readonly<Record<string, number>> = { ...KITCHEN, oz: OZ, "fl oz": FL_OZ, lb: 453.592, pint: 473.176, quart: 946.353, gallon: 3785.41 };

/** Metric units as they are printed around the world, with the grams or millilitres in one. */
const METRIC: ReadonlyArray<readonly [words: string, factor: number, volume: boolean, symbol: string]> = [
  ["g|gr|grs|grm|gm|gms|grams?|gramm[eio]?|grammes|gramos?|gramas?|gramów|г|гр|грамм|غ|جرام|غرام|克|γρ|גרם", 1, false, "g"],
  ["kg|kgs|kilograms?|kilogrammes?|кг|公斤", 1000, false, "kg"],
  ["mg|milligrams?", 0.001, false, "mg"],
  ["ml|mls|mlt|millil|millilit(?:er|re)s?|mililitros?|мл|مل|毫升", 1, true, "ml"],
  ["cl|centilit(?:er|re)s?", 10, true, "cl"],
  ["dl|decilit(?:er|re)s?", 100, true, "dl"],
  ["l|lt|ltr|lit(?:er|re)s?|litros?|л", 1000, true, "L"],
];

/** Household units with a fixed size, in every spelling the databases use ("OZA" is a US fluid ounce, "ONZ" an ounce). */
const HOUSEHOLD: ReadonlyArray<readonly [words: string, unit: string]> = [
  ["fl\\.?\\s*oz|fl_oz|fluid\\s+ounces?|floz|foz|oza", "fl oz"],
  ["[o0]z|onz|onzas?|ounces?", "oz"],
  ["lbs?|pounds?", "lb"],
  ["cups?|c\\.?$", "cup"],
  ["tbsps?|tbs|tblsp|thsp|tb|tablespoons?", "tbsp"],
  ["tsps?|teaspoons?", "tsp"],
  ["pints?|pt", "pint"],
  ["quarts?|qt", "quart"],
  ["gallons?|gal", "gallon"],
];

const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)`;
const END = String.raw`(?![\p{L}\p{N}\uFFFD])`;
const METRIC_WORDS = METRIC.map(([words]) => words).join("|");
const METRIC_TOKEN = new RegExp(String.raw`(?<![\p{L}\p{N}.,])(?<!\d\s*/\s*)(${NUM})\s*(${METRIC_WORDS})${END}\.?`, "giu");
const METRIC_UNITS = METRIC.map(([words, factor, volume, symbol]) => ({ is: new RegExp(`^(?:${words})$`, "iu"), factor, volume, symbol }));
const HOUSEHOLD_UNITS = HOUSEHOLD.map(([words, unit]) => ({ starts: new RegExp(String.raw`^(?:${words})${END}\.?\s*`, "iu"), unit }));
const MEASURE = new RegExp(String.raw`^(${NUM}(?:\s*(?:-|–|to|à)\s*${NUM})?)(\s*)(.*)$`, "iu");

const ABOUT = String.raw`(?:about|abt|approx\w*|aprox\w*|environ|env|ca|circa|ungefähr|etwa|cerca de|soit)`;
// In both, each character can match only one way: a run of dashes must not make the pattern backtrack.
const LEADING_NOISE = new RegExp(String.raw`^(?:[\s,;:=~≈+*/.–-]|${ABOUT}(?=[\s\d.]))+`, "iu");
const TRAILING_NOISE = new RegExp(String.raw`(?:[\s,;:=~≈+*/–-]|(?<!\p{L})\.|(?<=\s)(?:de|du|of|à|per|par|pour|each|chacune?s?|${ABOUT}\.?))+$`, "iu");
/** "Nutrition values for 1 portion": what follows is the serving. */
const FOR_SERVING = new RegExp(String.raw`^\D*(?<!\p{L})(?:pour|for|für|per|pro|por|une? portion de|soit)\s+(?=\d|une?\s)`, "iu");
/** Text about the package or the recipe, not about the serving. */
const NOT_A_SERVING = /(?<!\p{L})(?:contien(?:t|e)|contains?|makes|prepared from|prépar|valeurs|nutri\w*|containers? per|servings? per|enthält|per container|dilu\w*|eau)(?!\p{L})/iu;
/** "yield from 396 g raw meat": a weight, but not this serving's. */
const OTHER_WEIGHT = /(?<!\p{L})(?:yield|weighing|raw meat|cooked from)/iu;
/** A serving called a serving, with no number: it says no more than the weight does. */
const GENERIC = /^(?:(?:nlea|amount per|per)\s+)?(?:servings?|serve|serv\.?|portion|net (?:wt|weight))(?:\s+size)?\.?$/i;
/** "une tranche", "one bar": a count in words. */
const COUNTED_IN_WORDS = /^(?:une?|deux|trois|one|two|three|eine?|una|uno|dos|tres)\s+(?!portion|serving|porci|media)\p{L}{2,}/iu;
const GENERIC_WORD = /^(?:servings?|serve|portions?|porci[oó]n|portie|porción)$/iu;
/** The longest measure that still reads as a unit in the picker, next to a printed weight and without one. */
const LONGEST = 40;
const LONGEST_ALONE = 90;
/** Real labels stay under 200 characters. Reading more would only cost time. */
const MOST_READ = 400;

const near = (a: number, b: number, share: number) => Math.abs(a - b) <= b * share;
const round = (n: number) => (n >= 1 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100);

interface Metric { amount: number; volume: boolean; symbol: string; quantity: string }

function metricsIn(text: string): Metric[] {
  if (OTHER_WEIGHT.test(text)) return [];
  return [...text.matchAll(METRIC_TOKEN)].flatMap(([, quantity, word]) => {
    const unit = METRIC_UNITS.find(({ is }) => is.test(word!))!;
    const amount = servingQuantity(quantity!) * unit.factor;
    return amount > 0 ? [{ amount, volume: unit.volume, symbol: unit.symbol, quantity: quantity! }] : [];
  });
}

/** "0.333" is 1/3 and "2.25" is 2 1/4, the way a kitchen measure or half a pizza is written. */
function asFraction(quantity: string): string {
  const value = servingQuantity(quantity);
  if (!Number.isFinite(value) || quantity.includes("/")) return quantity;
  const whole = Math.floor(value);
  for (const [top, bottom] of [[1, 8], [1, 4], [1, 3], [1, 2], [2, 3], [3, 4]] as const) {
    if (Math.abs(value - whole - top / bottom) < 0.005) return `${whole ? `${whole} ` : ""}${top}/${bottom}`;
  }
  return plain(quantity);
}

/** "1.0" is 1 and "2,5" is 2.5. A fraction stays one. */
function plain(quantity: string): string {
  const value = servingQuantity(quantity);
  return quantity.includes("/") || !Number.isFinite(value) ? quantity : String(value);
}

/** The measure a damaged unit stood for, when the printed weight settles it. */
function unitFromWeight(quantity: string, weight: Metric | undefined): string {
  const count = servingQuantity(quantity);
  if (!weight || !(count > 0) || near(weight.amount, count, 0.01)) return "";
  const [ounce, unit] = weight.volume ? [FL_OZ, "fl oz"] : [OZ, "oz"];
  if (near(weight.amount, count * ounce, 0.03)) return `${plain(quantity)} ${unit}`;
  // A scanned "1 Oz" that became "10 z" or "10 1".
  if (count >= 10 && count % 10 === 0 && near(weight.amount, (count / 10) * ounce, 0.03)) return `${count / 10} ${unit}`;
  return "";
}

/** Grams in one millilitre if this kitchen measure weighs what the label says. */
const perMl = (quantity: string, unit: string, weight: Metric) => weight.amount / (servingQuantity(quantity) * KITCHEN[unit]!);

const withUnit = (quantity: string, unit: string, rest: string) =>
  `${quantity} ${unit === "cup" && servingQuantity(quantity) > 1 ? "cups" : unit}${rest ? `${/^,/.test(rest) ? "" : " "}${rest}` : ""}`;

/** One "quantity unit" measure, checked against the printed weight; "" when it cannot be read. */
function measure(quantity: string, gap: string, words: string, weight: Metric | undefined): string {
  const rest = words.replace(/^[\s.)-]+(?=\p{L})/u, "").trim();
  const count = servingQuantity(quantity);
  if (rest.includes("\uFFFD")) return unitFromWeight(quantity, weight);
  const known = HOUSEHOLD_UNITS.find(({ starts }) => starts.test(rest));
  if (known && Number.isFinite(count)) {
    // "1 cup/taza" says the unit twice.
    const after = rest.replace(known.starts, "").replace(/^\/\s*\p{L}+/u, "").trim();
    const unit = known.unit === "oz" && weight?.volume ? "fl oz" : known.unit;
    if (unit === "oz" && weight && !near(weight.amount, count * OZ, 0.25)) return unitFromWeight(quantity, weight);
    if (!(unit in KITCHEN)) {
      // Millilitres and pounds must agree with the measure. Grams of a drink may be its powder.
      const size = count * SIZES[unit]!;
      const agrees = !weight || (weight.volume || unit === "lb" ? near(weight.amount, size, 0.25) : weight.amount > size * 0.15 && weight.amount < size * 1.6);
      return agrees ? withUnit(plain(quantity), unit, after) : unitFromWeight(quantity, weight);
    }
    // A fraction that lost its bar: "14 cup (30 g)" is 1/4 cup.
    const split = /^([123])([2348])$/.exec(String(count));
    const fraction = split && split[1]! < split[2]! ? `${split[1]}/${split[2]}` : "";
    if (fraction && weight && perMl(quantity, unit, weight) < 0.1 && perMl(fraction, unit, weight) < 1.6) return withUnit(fraction, unit, after);
    if (weight?.volume && !near(weight.amount, count * KITCHEN[unit]!, 0.35)) return "";
    // From popcorn to syrup, with room for a rounded label.
    return !weight || (perMl(quantity, unit, weight) > 0.012 && perMl(quantity, unit, weight) < 3) ? withUnit(asFraction(quantity), unit, after) : "";
  }
  // "2 T" is tablespoons and "1 t" a teaspoon, unless the weight only fits the other one.
  if (/^t\.?$/i.test(rest)) {
    const unit = (rest.startsWith("T") ? ["tbsp", "tsp"] : ["tsp", "tbsp"]).find((u) => !weight || near(perMl(quantity, u, weight), 1, 0.65));
    return unit ? withUnit(asFraction(quantity), unit, "") : "";
  }
  // No unit left: nothing, a stray digit, one Latin letter, or broken characters.
  if (!/\p{L}/u.test(rest) || /^\p{Script=Latin}\.?$/iu.test(rest)) return unitFromWeight(quantity, weight);
  if (/^,?\s*(?:amount per|serv\.? size|serving size)\b/i.test(rest)) return "";
  const shown = asFraction(quantity);
  return `${shown}${/^[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(rest) ? " " : gap && " "}${shown === "1" ? rest.replace(/^servings\b/i, "serving") : rest}`;
}

/** The measure in one stretch of text without its weights, or "" when it describes something else. */
function nameIn(piece: string, weight: Metric | undefined, first: boolean): string {
  let text = piece.replace(LEADING_NOISE, "").replace(TRAILING_NOISE, "").trim();
  if (!/^\d/.test(text)) text = text.replace(first ? /^(?:pour|for|für|per|pro|por)\s+(?=\d|une?\s)/iu : FOR_SERVING, "");
  const counted = MEASURE.exec(text);
  if (counted) {
    // "1 TEA BAG MAKES 8 fl oz" is one tea bag.
    const aside = counted[3]!.search(NOT_A_SERVING);
    const words = aside < 0 ? counted[3]! : counted[3]!.slice(0, aside).replace(TRAILING_NOISE, "");
    return aside >= 0 && !words || /^[x×]\s*\d/i.test(words) ? "" : measure(counted[1]!, counted[2]!, words, weight);
  }
  // Words without a number only name the serving when the label opens with them ("Un boudin 125 g").
  if (!/\p{L}/u.test(text) || text.includes("\uFFFD") || GENERIC.test(text)) return "";
  return first || (COUNTED_IN_WORDS.test(text) && !NOT_A_SERVING.test(text)) ? text : "";
}

const isGeneric = (name: string) => /^1 /.test(name) && GENERIC_WORD.test(name.slice(2));

/** Undo what a CSV export or a text scan did to the punctuation. */
function tidy(text: string): string {
  const start = text.trim().slice(0, MOST_READ);
  const unquoted = /^".*"$/s.test(start) ? start.slice(1, -1).replace(/""/g, "\"") : start;
  return normalizeFractions(unquoted).replace(/(^|[\s(])[.,](?=\d)/g, "$10.").replace(/[[（]/g, "(").replace(/[\]）]/g, ")").replace(/\s+/g, " ").trim();
}

/** Read a serving size. `grams` is what the serving is known to weigh; without it the label's own weight is the check. */
export function readServing(label: string, grams?: number): ServingReading {
  const key = `${grams ?? ""}|${label}`;
  let reading = readings.get(key);
  if (!reading) {
    if (readings.size >= 500) readings.clear();
    readings.set(key, reading = read(label, grams));
  }
  return reading;
}

/** Lists read the same few labels on every render. */
const readings = new Map<string, ServingReading>();

function read(label: string, grams?: number): ServingReading {
  const text = tidy(label);
  // Brackets are often unbalanced and "|" stands for one, so both only separate the parts.
  const parts = text.split(/[()|]/).map((part) => part.trim());
  const perPart = parts.map(metricsIn);
  const all = perPart.flat();
  const alone = parts.flatMap((part, i) => (perPart[i]!.length === 1 && !/[\p{L}\d]/u.test(part.replace(METRIC_TOKEN, "").replace(LEADING_NOISE, "")) ? perPart[i]! : []));
  const leads = perPart[0]!.length > 0;
  const lead = leads ? perPart[0]![0]! : undefined;
  const last = alone.at(-1);
  // "1 g serving (44 g)" and "276 mg of sodium per (100 ml)": the bracket is the serving.
  const nutrient = lead && last && lead.amount <= 5 && last.amount >= 10;
  // "2 x 30 g (60 g)": the bracket is the total.
  const each = /^(\d+)\s*[x×]\s*\d/i.exec(text);
  const total = each && lead ? alone.find((m) => near(m.amount, Number(each[1]) * lead.amount, 0.02)) : undefined;
  const known = grams ? all.find((m) => near(m.amount, grams, 0.02)) : undefined;
  let weight = known ?? total ?? (nutrient ? last : lead ?? alone[0] ?? all[0]);
  // "1 cup (240 ml) (120 g)": the grams are what it weighs, unless they are the powder in a drink.
  if (!known && weight?.volume) weight = alone.find((m) => !m.volume && m.amount > weight!.amount * 0.15) ?? weight;

  const names: { name: string; part: number }[] = [];
  parts.forEach((part, i) => {
    const pieces = part.replace(METRIC_TOKEN, "\n").split(/\n|[;=]|\s[–/-]\s|,?\s+(?:soit|ou|or|oder)\s+(?=\d|une?\s)|,\s+(?=\d)|(?<=[\p{L}.])\s*\/\s*(?=\d)/iu);
    pieces.forEach((piece, j) => {
      const name = nameIn(piece, weight, i === 0 && j === 0);
      if (name) names.push({ name, part: i });
    });
  });
  const best = names.find(({ name }) => !isGeneric(name)) ?? names[0];
  let name = best?.name ?? "";

  const longest = all.length === 0 && /^\p{L}/u.test(text) ? LONGEST_ALONE : LONGEST;
  if (name && best!.part === 0 && !leads && !text.includes("|")) {
    // Without a printed weight the label is already in one piece ("can (11 oz), undiluted"): only its unit is tidied.
    // With one, a note that belongs to the measure stays with it ("1 package (4 cookies)").
    const whole = all.length === 0 ? nameIn(text.replace(/[()]/g, (c) => (c === "(" ? "\u0001" : "\u0002")), undefined, true).replace(/\u0001/g, "(").replace(/\u0002/g, ")")
      : `${name} (${/^[^()]*\(([^()]+)\)/.exec(text)?.[1]?.trim()})`;
    const note = parts[1] ?? "";
    const keep = all.length === 0 ? whole !== "" : note !== "" && perPart[1]!.length === 0 && !NOT_A_SERVING.test(note) && /^[^()]*\([^()]+\)/.test(text);
    if (keep && whole.length <= longest) name = whole;
  }
  if (name === name.toUpperCase() && !/ L$/.test(name)) name = name.toLowerCase();
  // A weight still inside the measure ("6 x 30g") would be said twice.
  if (name.length > longest || (all.length > 0 && /\d\s*(?:g|ml)(?!\p{L})/iu.test(name))) name = names.find((n) => n.name !== name && n.name.length <= longest && !isGeneric(n.name))?.name ?? "";

  if (weight) {
    // "1 L" and "33 cl" are how a bottle is known; a weight in g or ml says nothing more than the weight does.
    if (!name && /^(?:L|cl|dl|kg)$/.test(weight.symbol)) name = `${plain(weight.quantity)} ${weight.symbol}`;
    return { name, weight: { amount: weight.amount, volume: weight.volume, printed: true } };
  }
  // The measure itself, else the one in its bracket: "1 bottle (12 fl oz)".
  for (const text of [name, ...parts.slice(1).map((part) => nameIn(part, undefined, false))]) {
    const unit = HOUSEHOLD_UNITS.map(({ unit: u }) => u).find((u) => new RegExp(String.raw`^${NUM} ${u}s?${END}`, "u").test(text));
    if (!unit) continue;
    const amount = servingQuantity(MEASURE.exec(text)![1]!) * SIZES[unit]!;
    return { name, weight: { amount, volume: unit !== "oz" && unit !== "lb", printed: false } };
  }
  return { name, weight: null };
}

/** Grams (or millilitres) in one of a unit named on its own, as the databases send it: "GRM", "ml", "OZA", "cups". */
export function unitSize(unit: string | null | undefined): { factor: number; isVolume: boolean } | null {
  const word = unit?.trim() ?? "";
  const metric = METRIC_UNITS.find(({ is }) => is.test(word));
  if (metric) return { factor: metric.factor, isVolume: metric.volume };
  const known = HOUSEHOLD_UNITS.find(({ starts }) => word.length > 1 && word.replace(starts, "") === "");
  return known ? { factor: SIZES[known.unit]!, isVolume: known.unit !== "oz" && known.unit !== "lb" } : null;
}

/** The label as a unit in the diary and the pickers: "2 oz (56 g)", "1 medium", "40 g". */
export function servingDisplayLabel(label: string): string {
  const { name, weight } = readServing(label);
  const amount = weight?.printed && !/ (?:L|cl|dl|kg)$/.test(name) ? `${round(weight.amount)} ${weight.volume ? "ml" : "g"}` : "";
  const text = tidy(label);
  // The food catalogue's own wording is already clean.
  if (/^Serving \(\d+(?:\.\d+)? (?:g|ml)\)$/.test(text)) return text;
  if (!name && !/[\p{L}\d]/u.test(text.replace(METRIC_TOKEN, ""))) return amount;
  return amount ? `${name || t("1 serving")} (${amount})` : name || t("1 serving");
}
