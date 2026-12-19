import guacamoleCup from "../assets/food/guacamole-cup.webp";
import greekYogurtKiwi from "../assets/food/greek-yogurt-kiwi.webp";
import pumpkinSeeds from "../assets/food/pumpkin-seeds.webp";
import salmonBowl from "../assets/food/salmon-bowl.webp";
import salmonSpinach from "../assets/food/salmon-spinach.webp";
import yogurtBerriesOats from "../assets/food/yogurt-berries-oats.webp";

/**
 * Food photo lookup. Matches a food id, name, or keyword against specific
 * patterns and returns the bundled photo, or `null` when none exists. Callers
 * fall back to the neutral glyph (`FoodGlyph`), never a coloured dot.
 *
 * Patterns are deliberately narrow: a generic "salmon" or "yogurt" gets no
 * photo rather than the wrong one.
 */
export interface FoodPhotoLookup {
  id?: string;
  name?: string;
  keywords?: readonly string[];
}

interface PhotoRule {
  photo: string;
  pattern: RegExp;
}

// Most specific rules first.
const PHOTO_RULES: readonly PhotoRule[] = [
  { photo: greekYogurtKiwi, pattern: /greek yogurt kiwi|greek.*kiwi|kiwi.*yogurt|yogurt.*kiwi/ },
  { photo: yogurtBerriesOats, pattern: /yogurt.*(berr|oat)|(berr|oat).*yogurt/ },
  { photo: salmonSpinach, pattern: /salmon.*spinach|spinach.*salmon/ },
  { photo: salmonBowl, pattern: /salmon.*(bowl|rice|quinoa)|poke bowl/ },
  { photo: pumpkinSeeds, pattern: /pumpkin ?seed|pepita/ },
  { photo: guacamoleCup, pattern: /guac/ },
];

function normalize(value: string): string {
  return value.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Returns the bundled photo URL for a food, or `null` when no photo exists. */
export function foodPhotoFor(query: string | FoodPhotoLookup | null | undefined): string | null {
  if (!query) return null;
  const haystack = typeof query === "string"
    ? normalize(query)
    : normalize([query.id ?? "", query.name ?? "", ...(query.keywords ?? [])].join(" "));
  if (!haystack) return null;
  return PHOTO_RULES.find((rule) => rule.pattern.test(haystack))?.photo ?? null;
}

/** First photo found across several candidate names, e.g. a recipe title then its ingredients. */
export function firstFoodPhoto(
  candidates: ReadonlyArray<string | FoodPhotoLookup | null | undefined>,
): string | null {
  for (const candidate of candidates) {
    const photo = foodPhotoFor(candidate);
    if (photo) return photo;
  }
  return null;
}
