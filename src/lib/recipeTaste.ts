/** What the person likes to eat, learned from their feedback on Mike's
 *  recipes ("Like" / "Not for me") and from what they tell Mike in chat
 *  ("I don't like mushrooms"). Stored on the device only.
 *
 *  It steers every live recipe search (Gemini is told the likes and dislikes),
 *  re-ranks the results, hides recipes the person turned down, and keeps
 *  recently shown recipes out so suggestions change each time. */

import { t } from "../i18n";

const STORAGE_KEY = "mike:recipe-taste:v1";
const MAX_WORDS = 40;
const MAX_IDS = 200;
const MAX_RECENT = 60;
/** A recipe shown this recently is held back (unless the person liked it). */
const RECENT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

export type TasteVerdict = "like" | "dislike";

interface WordWeight {
  word: string;
  weight: number;
}

export interface RecipeTaste {
  likeWords: WordWeight[];
  dislikeWords: WordWeight[];
  likedIds: string[];
  dislikedIds: string[];
  likedTitles: string[];
  recent: { id: string; title: string; at: number }[];
}

export interface TasteRecipe {
  id: string;
  title: string;
  ingredients: readonly string[];
}

const EMPTY: RecipeTaste = { likeWords: [], dislikeWords: [], likedIds: [], dislikedIds: [], likedTitles: [], recent: [] };

/** Words that say nothing about taste. */
const STOP = new Set([
  "a", "an", "and", "or", "the", "of", "with", "for", "to", "in", "on", "cup", "cups", "tbsp", "tsp",
  "tablespoon", "tablespoons", "teaspoon", "teaspoons", "oz", "ounce", "ounces", "g", "grams", "lb", "pound",
  "pounds", "pinch", "large", "small", "medium", "fresh", "chopped", "diced", "sliced", "minced", "ground",
  "to", "taste", "salt", "pepper", "water", "oil", "optional", "divided", "plus", "more", "about", "into",
  "cut", "pieces", "piece", "whole", "clove", "cloves", "can", "cans", "package", "easy", "best", "recipe",
  "quick", "simple", "homemade", "style", "my", "our", "your",
]);

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readTaste(): RecipeTaste {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY };
    const parsed = JSON.parse(raw) as Partial<RecipeTaste>;
    return {
      likeWords: Array.isArray(parsed.likeWords) ? parsed.likeWords.filter(validWord) : [],
      dislikeWords: Array.isArray(parsed.dislikeWords) ? parsed.dislikeWords.filter(validWord) : [],
      likedIds: Array.isArray(parsed.likedIds) ? parsed.likedIds.filter(isString) : [],
      dislikedIds: Array.isArray(parsed.dislikedIds) ? parsed.dislikedIds.filter(isString) : [],
      likedTitles: Array.isArray(parsed.likedTitles) ? parsed.likedTitles.filter(isString) : [],
      recent: Array.isArray(parsed.recent)
        ? parsed.recent.filter((r) => r && isString(r.id) && isString(r.title) && typeof r.at === "number")
        : [],
    };
  } catch {
    return { ...EMPTY };
  }
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function validWord(value: unknown): value is WordWeight {
  return Boolean(value) && isString((value as WordWeight).word) && typeof (value as WordWeight).weight === "number";
}

function writeTaste(taste: RecipeTaste): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(taste));
  } catch {
    // Storage full or blocked: taste just isn't remembered this time.
  }
}

/** Food words in a title or ingredient line ("2 cups baby spinach" → spinach, baby). */
export function tasteWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z\s-]/g, " ")
    .split(/[\s-]+/)
    .map((word) => (word.length > 4 && word.endsWith("es") && !word.endsWith("oes") ? word.slice(0, -1) : word))
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word))
    .filter((word) => word.length >= 3 && !STOP.has(word));
}

function bump(list: WordWeight[], words: Iterable<string>, amount: number): WordWeight[] {
  const map = new Map(list.map((entry) => [entry.word, entry.weight]));
  for (const word of words) map.set(word, (map.get(word) ?? 0) + amount);
  return [...map.entries()]
    .map(([word, weight]) => ({ word, weight: Math.round(weight * 100) / 100 }))
    .filter((entry) => entry.weight > 0.05)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_WORDS);
}

function recipeWords(recipe: TasteRecipe): Set<string> {
  // The title carries the dish; ingredients carry what it is made of.
  return new Set([...tasteWords(recipe.title), ...recipe.ingredients.flatMap(tasteWords)]);
}

/** Record "Like" or "Not for me" on a recipe. Returns the new taste. */
export function recordRecipeFeedback(recipe: TasteRecipe, verdict: TasteVerdict): RecipeTaste {
  const taste = readTaste();
  const words = recipeWords(recipe);
  const next: RecipeTaste = verdict === "like"
    ? {
      ...taste,
      likeWords: bump(taste.likeWords, words, 1),
      // A like softens an earlier dislike of the same words.
      dislikeWords: bump(taste.dislikeWords, words, -0.5),
      likedIds: [recipe.id, ...taste.likedIds.filter((id) => id !== recipe.id)].slice(0, MAX_IDS),
      likedTitles: [recipe.title, ...taste.likedTitles.filter((t) => t !== recipe.title)].slice(0, 20),
      dislikedIds: taste.dislikedIds.filter((id) => id !== recipe.id),
    }
    : {
      ...taste,
      // The title words say most about what was turned down.
      dislikeWords: bump(bump(taste.dislikeWords, tasteWords(recipe.title), 1), words, 0.3),
      dislikedIds: [recipe.id, ...taste.dislikedIds.filter((id) => id !== recipe.id)].slice(0, MAX_IDS),
      likedIds: taste.likedIds.filter((id) => id !== recipe.id),
      likedTitles: taste.likedTitles.filter((t) => t !== recipe.title),
    };
  writeTaste(next);
  return next;
}

export function toggleRecipeLike(recipe: TasteRecipe): boolean {
  const taste = readTaste();
  if (!taste.likedIds.includes(recipe.id)) {
    recordRecipeFeedback(recipe, "like");
    return true;
  }
  writeTaste({
    ...taste,
    likeWords: bump(taste.likeWords, recipeWords(recipe), -1),
    likedIds: taste.likedIds.filter((id) => id !== recipe.id),
    likedTitles: taste.likedTitles.filter((title) => title !== recipe.title),
  });
  return false;
}

export function recipeVerdict(id: string, taste: RecipeTaste = readTaste()): TasteVerdict | null {
  if (taste.likedIds.includes(id)) return "like";
  if (taste.dislikedIds.includes(id)) return "dislike";
  return null;
}

/** "I don't like mushrooms", "I love salmon", "no more oats" → words. */
export function parseTasteStatement(prompt: string): { likes: string[]; dislikes: string[] } {
  const text = prompt.toLowerCase();
  const grab = (pattern: RegExp) => {
    const out: string[] = [];
    for (const match of text.matchAll(pattern)) {
      out.push(...tasteWords(match[1]!.split(/\b(?:but|and then|because|so)\b/)[0]!));
    }
    return out;
  };
  const dislikes = grab(/\b(?:i\s+(?:don'?t|do not|really don'?t)\s+(?:like|love|enjoy|want)|i\s+(?:hate|dislike|can'?t stand)|not a fan of|no more|tired of|sick of)\s+([a-z ,'-]{2,60})/g);
  const likes = grab(/\bi\s+(?:really\s+)?(?:love|like|enjoy|adore)\s+([a-z ,'-]{2,60})/g)
    .filter((word) => !dislikes.includes(word));
  return { likes: [...new Set(likes)], dislikes: [...new Set(dislikes)] };
}

/** Remember what the person said they like or don't. True when anything was learned. */
export function learnFromStatement(prompt: string): boolean {
  const { likes, dislikes } = parseTasteStatement(prompt);
  if (!likes.length && !dislikes.length) return false;
  const taste = readTaste();
  writeTaste({
    ...taste,
    likeWords: bump(bump(taste.likeWords, likes, 2), dislikes, -2),
    dislikeWords: bump(bump(taste.dislikeWords, dislikes, 2), likes, -2),
  });
  return true;
}

/** Recipes shown now, so the next search reaches for different ones. */
export function recordShownRecipes(recipes: readonly { id: string; title: string }[], now = Date.now()): void {
  if (!recipes.length) return;
  const taste = readTaste();
  const ids = new Set(recipes.map((r) => r.id));
  writeTaste({
    ...taste,
    recent: [
      ...recipes.map((r) => ({ id: r.id, title: r.title, at: now })),
      ...taste.recent.filter((r) => !ids.has(r.id) && now - r.at < RECENT_WINDOW_MS),
    ].slice(0, MAX_RECENT),
  });
}

/** What to send with a recipe search. */
export function tasteForSearch(taste: RecipeTaste = readTaste(), now = Date.now()) {
  return {
    likes: taste.likeWords.slice(0, 8).map((entry) => entry.word),
    dislikes: taste.dislikeWords.filter((entry) => entry.weight >= 0.9).slice(0, 8).map((entry) => entry.word),
    avoidTitles: taste.recent.filter((r) => now - r.at < RECENT_WINDOW_MS).slice(0, 12).map((r) => r.title),
  };
}

/** Higher is a better fit for this person. */
export function tasteScore(recipe: TasteRecipe, taste: RecipeTaste): number {
  const words = recipeWords(recipe);
  let score = 0;
  for (const { word, weight } of taste.likeWords) if (words.has(word)) score += weight;
  for (const { word, weight } of taste.dislikeWords) if (words.has(word)) score -= weight * 1.5;
  if (taste.likedIds.includes(recipe.id)) score += 1;
  return score;
}

/** The rotation source `applyTaste` uses when no `rng` is passed. Production
 *  leaves it at Math.random; tests install a seeded or fixed one. */
let tasteRng: () => number = Math.random;

/** Test seam: replace the default rotation source, or pass `null` to restore Math.random. */
export function setTasteRng(rng: (() => number) | null): void {
  tasteRng = rng ?? Math.random;
}

/** Drop turned-down and recently shown recipes (liked ones may return), then
 *  order by taste with a little shuffle so equal fits rotate. `rng` supplies
 *  the shuffle (defaults to the module rotation source, Math.random in production). */
export function applyTaste<T extends TasteRecipe>(
  recipes: readonly T[],
  taste: RecipeTaste = readTaste(),
  now = Date.now(),
  rng: () => number = tasteRng,
): T[] {
  const recent = new Set(taste.recent.filter((r) => now - r.at < RECENT_WINDOW_MS).map((r) => r.id));
  const kept = recipes.filter((recipe) =>
    !taste.dislikedIds.includes(recipe.id) && (!recent.has(recipe.id) || taste.likedIds.includes(recipe.id)));
  // When everything is recent, show the fresh-enough ones rather than nothing.
  const pool = kept.length > 0 ? kept : recipes.filter((recipe) => !taste.dislikedIds.includes(recipe.id));
  return pool
    .map((recipe) => ({ recipe, score: tasteScore(recipe, taste) + rng() * 0.5 }))
    .sort((a, b) => b.score - a.score)
    .map(({ recipe }) => recipe);
}

export interface TasteChip {
  kind: "liked" | "disliked" | "held";
  /** Ready-to-show pill text: "Liked miso salmon", "No mushrooms", "Not shown this week". */
  text: string;
}

/** Up to three read-only "what Mike remembers" pills for the chat, built only
 *  from stored taste: the latest recipe liked, the strongest dislike word, and
 *  whether recipes shown earlier are being held out (`shownIds` are the cards
 *  on screen now, which never count as held out). Nothing for a new person. */
export function tasteChips(
  taste: RecipeTaste = readTaste(),
  shownIds: readonly string[] = [],
  now = Date.now(),
): TasteChip[] {
  const chips: TasteChip[] = [];
  const liked = taste.likedTitles[0];
  if (liked) chips.push({ kind: "liked", text: t("Liked {title}", { title: t(liked) }) });
  // Ties (every word of one title) go to the longer word: "mushroom" over "creamy".
  const dislike = [...taste.dislikeWords]
    .sort((a, b) => b.weight - a.weight || b.word.length - a.word.length)
    .find((entry) => entry.weight >= 0.9);
  if (dislike) chips.push({ kind: "disliked", text: t("No {word}", { word: dislike.word }) });
  const held = taste.recent.some((r) => now - r.at < RECENT_WINDOW_MS && !shownIds.includes(r.id));
  if (held) chips.push({ kind: "held", text: t("Not shown this week") });
  return chips;
}
