/**
 * Generates src/lib/searchLexicon.ts from the bundled food catalogue.
 *
 *   npx vite-node scripts/build-search-lexicon.ts          # write the file
 *   npx vite-node scripts/build-search-lexicon.ts --check  # exit 1 if stale
 *
 * Two word lists come out of the data:
 *
 *  - FLAVOR_WORDS: words that turn a plain food into a flavoured one. The
 *    data shows them in two places: in the slot where a sibling record says
 *    "plain" ("Yogurt, Greek, plain" next to "Yogurt, Greek, strawberry"),
 *    and written as "<word> flavor". A candidate is kept only when it is a
 *    food in its own right (the noun of some record), which drops structural
 *    words such as "reduced" or "instant". A short reviewed seed adds common
 *    flavours the catalogue never shows in those places, and a deny list
 *    removes nouns that are a kind of the food rather than a flavour of it
 *    ("Bread, wheat" is wheat bread, not wheat-flavoured bread).
 *
 *  - COMPLETE_FOOD_WORDS: words that already name a food on their own and
 *    are also the start of a longer catalogue word that is not just their
 *    plural. Typing one of them ("bread", "egg", "milk") means that food,
 *    not the longer one ("breadfruit", "eggplant", "milkfish").
 *
 *  - FOOD_FAMILY_SIZE: how many catalogue records share each food family
 *    (identityNounOf in src/lib/search.ts). The USDA keeps many records for
 *    foods people eat often (chicken, beef, milk) and few for rare ones
 *    (carp, quince), so the count is a commonness prior.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_FOODS } from "../src/data/catalog";
import { identityNounOf, tokenize } from "../src/lib/search";

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, "../src/lib/searchLexicon.ts");

/** Common flavours a person types that the catalogue does not show in a
 *  plain slot or as "<word> flavor" often enough to be derived. */
const FLAVOR_SEED = [
  "apple", "apricot", "banana", "berry", "blackberry", "blueberry", "butterscotch",
  "caramel", "cherry", "chocolate", "cinnamon", "cocoa", "coconut", "coffee",
  "cookie", "cranberry", "fudge", "ginger", "grape", "hazelnut", "honey", "key",
  "lemon", "lime", "mango", "maple", "matcha", "mint", "mocha", "orange", "peach",
  "pear", "pecan", "pineapple", "pistachio", "pomegranate", "pumpkin", "raisin",
  "raspberry", "strawberry", "toffee", "vanilla", "watermelon",
];

/** Derived candidates that name a kind of the food, an ingredient that makes
 *  a different product, or a preparation, not a flavour. */
const FLAVOR_DENY = new Set([
  "bran", "bread", "buckwheat", "buttermilk", "cereal", "corn", "cream", "egg",
  "farina", "flour", "margarine", "multigrain", "oat", "oil", "rye", "salt",
  "sauce", "seed", "sesame", "soybean", "spinach", "spread", "sugar", "tofu",
  "vegetable", "wheat", "yogurt", "fat", "butter", "cheese", "steak", "patty",
  "pizza", "sandwich", "taco", "bar", "stick", "food", "alcohol", "cola", "bacon",
  "beef", "chicken", "ham", "pepper", "nut", "peanut", "almond", "macadamia",
  "juice", "cracker", "chip", "potatoe", "punch", "chicory", "shank", "sour",
]);

const PLAIN = new Set(["plain", "unflavored", "original", "regular"]);
const NOTE = /\([^)]*\)/g;

const foods = [...CATALOG_FOODS];
const segmentsOf = (name: string): string[][] =>
  name
    .replace(/\u00a0/g, " ")
    .replace(NOTE, " ")
    .split(/\s*(?:,|·|\bwith\b|\bwithout\b)\s*/i)
    .map((segment) => tokenize(segment));

/** Food nouns: a record whose first segment is one word ("Strawberries,
 *  raw", "Bread, wheat"), or a USDA category followed by one word ("Nuts,
 *  pecans"), names that food on its own. A noun counts when at least two
 *  records are named by it, so one-off headings never make the list. */
const CATEGORY = new Set([
  "beverage", "fish", "snack", "cereal", "poultry", "meat", "vegetable", "fruit",
  "dairy", "soup", "pasta", "pork", "beef", "chicken", "turkey", "lamb", "veal",
  "game", "crustacean", "mollusk", "shellfish", "legume", "nut", "seed", "grain",
]);
const nounCounts = new Map<string, number>();
for (const food of foods) {
  const segments = segmentsOf(food.name);
  const head = segments[0] ?? [];
  let noun: string | undefined;
  if (head.length === 1 && CATEGORY.has(head[0])) {
    if (segments[1]?.length === 1) noun = segments[1][0];
  } else if (head.length === 1) {
    noun = head[0];
  }
  if (noun) nounCounts.set(noun, (nounCounts.get(noun) ?? 0) + 1);
}
/** Words that head a record but describe it rather than name a food. */
const NOT_A_FOOD = new Set([
  "all", "back", "blend", "class", "cut", "dry", "fresh", "free", "green", "ground",
  "light", "made", "mixed", "part", "regular", "restaurant", "slice", "spot", "white",
  "whole", "industrial", "like", "substitute", "imitation", "formula", "supplement",
  // Brand headings ("Van's", "Mar...") and rare species that would block a
  // real prefix ("ling" for lingonberry, "drum" for drumstick).
  "van", "mar", "bear", "glutino", "ling", "drum", "skin",
]);
const nouns = new Set(
  [...nounCounts.entries()]
    .filter(([word, count]) => count >= 2 && word.length >= 3 && !/^\d/.test(word) && !NOT_A_FOOD.has(word))
    .map(([word]) => word),
);

// Flavour candidates: the plain slot, and "<word> flavor(ed)".
const plainSlots = new Map<string, number>();
for (const food of foods) {
  const segments = segmentsOf(food.name);
  segments.forEach((segment, i) => {
    if (i >= 1 && segment.length === 1 && PLAIN.has(segment[0])) {
      plainSlots.set(segments.slice(0, i).map((s) => s.join(" ")).join("|"), i);
    }
  });
}
const flavourEvidence = new Map<string, number>();
const note = (word: string) => flavourEvidence.set(word, (flavourEvidence.get(word) ?? 0) + 1);
for (const food of foods) {
  const segments = segmentsOf(food.name);
  for (let i = 1; i < segments.length; i += 1) {
    if (plainSlots.get(segments.slice(0, i).map((s) => s.join(" ")).join("|")) !== i) continue;
    for (const word of segments[i]) if (!PLAIN.has(word)) note(word);
  }
  const words = tokenize(food.name);
  words.forEach((word, i) => {
    if ((word === "flavor" || word === "flavored") && i > 0) note(words[i - 1]);
  });
}
const derived = [...flavourEvidence.keys()].filter(
  (word) => nouns.has(word) && !FLAVOR_DENY.has(word) && word.length >= 3 && !/^\d/.test(word),
);
const flavours = [...new Set([...FLAVOR_SEED, ...derived])].sort();

// Complete food words: a noun that starts a longer word which is not its plural.
const vocabulary = new Set<string>();
for (const food of foods) for (const word of tokenize(food.name)) vocabulary.add(word);
const sortedVocabulary = [...vocabulary].sort();
const isInflection = (word: string, longer: string) =>
  longer === `${word}s` || longer === `${word}es` || longer === `${word}e` || longer === `${word}ed` ||
  (word.endsWith("y") && longer === `${word.slice(0, -1)}ies`);
const complete = [...nouns]
  .filter((noun) => noun.length >= 3 && !/^\d/.test(noun))
  .filter((noun) => sortedVocabulary.some((word) => word.length > noun.length && word.startsWith(noun) && !isInflection(noun, word)))
  .sort();

// Food families: records per identity noun, as the search reads names.
const familyCounts = new Map<string, number>();
for (const food of foods) {
  const noun = identityNounOf(food.name);
  if (noun) familyCounts.set(noun, (familyCounts.get(noun) ?? 0) + 1);
}
const families = [...familyCounts.entries()]
  .filter(([noun, count]) => count >= 2 && !/^\d/.test(noun))
  .sort((a, b) => (a[0] < b[0] ? -1 : 1));

const list = (words: string[]) => {
  const lines: string[] = [];
  let line = " ";
  for (const word of words) {
    const item = ` "${word}",`;
    if (line.length + item.length > 80) {
      lines.push(line);
      line = " ";
    }
    line += item;
  }
  if (line.trim()) lines.push(line);
  return lines.join("\n");
};

const source = `/**
 * GENERATED FILE - do not edit by hand.
 * Regenerate with: npx vite-node scripts/build-search-lexicon.ts
 *
 * Word lists the food search reads, derived from the bundled catalogue
 * (${foods.length} records). See docs/search/ranking-design.md.
 */

/** Words that turn a plain food into a flavoured one (${flavours.length}: ${FLAVOR_SEED.length} seed, ${derived.length} derived from the catalogue). */
export const FLAVOR_WORDS: ReadonlySet<string> = new Set([
${list(flavours)}
]);

/** Food nouns that also start a longer catalogue word (${complete.length}). Typed in full,
 *  they mean the food itself, not the longer word. */
export const COMPLETE_FOOD_WORDS: ReadonlySet<string> = new Set([
${list(complete)}
]);

/** Catalogue records per food family (${families.length} families with 2 or more records). */
export const FOOD_FAMILY_SIZE: ReadonlyMap<string, number> = new Map(
  Object.entries({
${list(families.map(([noun, count]) => `${noun}:${count}`)).replace(/"([a-z0-9]+):(\d+)",/g, "$1: $2,")}
  }),
);
`;

if (process.argv.includes("--check")) {
  const current = readFileSync(OUT, "utf8").replace(/\r\n/g, "\n");
  if (current !== source) {
    console.error("src/lib/searchLexicon.ts is stale. Run: npx vite-node scripts/build-search-lexicon.ts");
    process.exit(1);
  }
  console.log("searchLexicon.ts is current");
} else {
  writeFileSync(OUT, source);
  console.log(`flavours ${flavours.length} (derived ${derived.length}: ${derived.sort().join(" ")})`);
  console.log(`complete food words ${complete.length}`);
  console.log(`families ${families.length}; largest ${[...families].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([n, c]) => `${n}:${c}`).join(" ")}`);
}
