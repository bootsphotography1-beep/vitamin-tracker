import { iconForFood, type FoodIconId } from "./foodIconMap";

/**
 * The v7 food art, keyed by icon id. Files in src/assets/v7/foods are named
 * `food-<category>-<icon id>.svg`; the id is what the mapper returns, so the
 * mapper stays the one source of truth for which food gets which picture.
 */
const FILES = import.meta.glob("../assets/v7/foods/*.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

const CATEGORY_PREFIX = /^food-(?:grains|pasta|sushi|seafood|poultry|red-meat|eggs|dairy|cheese|fruit|vegetables|legumes|nuts|snacks|sweets|drinks|baby|meals|condiments)-/;

/** Icon id -> bundled SVG url, for every icon that has been drawn so far. */
export const FOOD_ART: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FILES).map(([path, url]) => {
    const file = path.split("/").pop() ?? path;
    return [file.replace(/\.svg$/, "").replace(CATEGORY_PREFIX, ""), url];
  }),
);

/** The picture a food shows when its own icon is not drawn yet, and for anything unmatched. */
export const FALLBACK_ICON: FoodIconId = "meal-plate";

export interface FoodIconArt {
  /** The icon the rules chose for this food. */
  icon: FoodIconId;
  /** The icon actually drawn: `icon` when it has art, else the meal plate. */
  shown: FoodIconId;
  src: string;
  /** True when no rule matched the name, or its icon is not drawn yet. */
  fallback: boolean;
}

/** Resolve a food name to its v7 art. Never returns nothing: the meal plate is the floor. */
export function foodIconArt(name: string | null | undefined): FoodIconArt {
  const { icon, fallback } = iconForFood(name);
  const own = FOOD_ART[icon];
  if (own) return { icon, shown: icon, src: own, fallback };
  return { icon, shown: FALLBACK_ICON, src: FOOD_ART[FALLBACK_ICON], fallback: true };
}
