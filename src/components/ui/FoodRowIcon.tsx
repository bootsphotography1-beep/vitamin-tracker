import type { CSSProperties } from "react";
import "../../styles/food-row-icon.css";
import { foodPhotoFor } from "../../lib/foodPhotos";
import { haptic } from "../../lib/haptics";
import { toggleFavourite, useFavouriteFoods } from "../../lib/foodFavourites";
import { useT } from "../../i18n";

/** Mike's own food icons: one outline glyph per food group, drawn for this app
 *  on the same 24-unit stroke grid as FieldIcon. The group is read from the
 *  food's name, so any food (catalogue, online, label, custom) gets an icon,
 *  and an unrecognised one gets the generic bowl rather than a wrong guess. */
export type FoodIconCategory =
  | "fruit"
  | "vegetable"
  | "grain"
  | "dairy"
  | "egg"
  | "meat"
  | "fish"
  | "legume"
  | "drink"
  | "sweet"
  | "oil"
  | "meal"
  | "customMeal";

const GLYPHS: Record<FoodIconCategory, string> = {
  fruit:
    "M12 8.2C10.4 7 7.6 6.9 6.1 8.9c-1.9 2.6-.8 7.4 1.4 9.6 1 1 2.1 1.1 3 .6.5-.3 1-.3 1.5-.3s1 0 1.5.3c.9.5 2 .4 3-.6 2.2-2.2 3.3-7 1.4-9.6-1.5-2-4.3-1.9-5.9-.7z M12 8.2c0-2 1-3.6 2.8-4.4",
  vegetable:
    "M5.2 19.3 12.9 9.2a3.1 3.1 0 0 1 4.3 4.3z M16.2 8.6 18.4 5.4 M14.4 7.4 14.8 3.8 M17.8 10.4 21 9 M10.4 14.4l2 .6 M8.2 17.2l1.6.4",
  grain:
    "M12 21V9 M12 9c-1.4-1.2-1.4-3.4 0-5 1.4 1.6 1.4 3.8 0 5z M12 13.5c-2.4.4-4-.9-4.6-3 2.4-.4 4 .9 4.6 3z M12 13.5c2.4.4 4-.9 4.6-3-2.4-.4-4 .9-4.6 3z M12 18c-2.4.4-4-.9-4.6-3 2.4-.4 4 .9 4.6 3z M12 18c2.4.4 4-.9 4.6-3-2.4-.4-4 .9-4.6 3z",
  dairy: "M7 4.5h10l-1.2 14.2a2 2 0 0 1-2 1.8h-3.6a2 2 0 0 1-2-1.8z M7.5 10h9",
  egg: "M12 3.5c3.4 0 6 5.3 6 9.3a6 6 0 0 1-12 0c0-4 2.6-9.3 6-9.3z",
  meat:
    "M15.4 4.2c3.4-.4 5.8 2.6 5.1 5.8-.6 2.8-3.2 4.3-5.6 4l-1.6 1.6-3-3 1.6-1.6C10.7 8.4 12 4.6 15.4 4.2z M10.3 13.1 5.6 17.8 M3.7 17.2a1.6 1.6 0 0 0 .4 2.6 1.6 1.6 0 0 0 2.6.4",
  fish: "M3 12c2.5-3.9 6.7-5.6 10.6-3.7l.9.5L21 6.2v11.6l-6.5-2.6-.9.5C9.7 17.6 5.5 15.9 3 12z M7.8 11.4h.01",
  legume:
    "M8 4.8c3.6-1.4 8 .7 9.6 4.6 1.5 3.7.2 8.2-3.5 10.1-3.3 1.7-8 .6-9.4-3.1C3.4 12.7 4.5 6.3 8 4.8z M9.6 9.8c1.7.2 3 1.6 3.3 3.3",
  drink: "M5 8.5h11V15a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 15z M16 10.5h1.2a2.3 2.3 0 0 1 0 4.6H16 M8.5 3.8v2 M12.5 3.8v2",
  sweet:
    "M12 3a9 9 0 1 0 9 9 4 4 0 0 1-5-5 4 4 0 0 1-4-4z M8.7 9.4h.01 M12.6 13.8h.01 M8.4 14.6h.01 M15.6 16.8h.01",
  oil: "M12 3.5c3.1 3.9 5.6 6.8 5.6 10.1a5.6 5.6 0 0 1-11.2 0C6.4 10.3 8.9 7.4 12 3.5z M9.3 14a2.9 2.9 0 0 0 2.2 2.7",
  /* The bolt from the approved final design (Figma 06d, node 152:309), its
     22-unit path scaled to this 24 grid. Meals only; never name-matched. */
  customMeal: "M13.2 3 5.4 13.2h5.52L9.96 21 18 10.8h-5.52z",
  meal: "M3.5 11.5h17a8.5 8.5 0 0 1-17 0z M9 8c0-1.3 1.1-1.8 1.1-3.1 M14.2 8c0-1.3 1.1-1.8 1.1-3.1 M8.5 20.5h7",
};

/** Most specific groups first: "peanut butter" is a legume/nut before it is a
 *  fat, "ice cream" a sweet before it is dairy, "orange juice" a drink before
 *  it is a fruit. */
const RULES: ReadonlyArray<{ category: FoodIconCategory; pattern: RegExp }> = [
  { category: "drink", pattern: /\b(coffee|tea|juice|soda|cola|beer|wine|smoothie|latte|espresso|kombucha|lemonade|broth|water|drink)\b/ },
  { category: "sweet", pattern: /\b(cookies?|cakes?|candy|chocolate|brownies?|ice cream|donuts?|doughnuts?|pies?|chips|crisps|pretzels?|popcorn|sugar|syrup|jam|honey|pudding|dessert|gummy|gummies|bars?)\b/ },
  { category: "legume", pattern: /\b(peanuts?|almonds?|walnuts?|cashews?|pecans?|pistachios?|hazelnuts?|nuts?|seeds?|beans?|lentils?|chickpeas?|hummus|tofu|tempeh|edamame|peas?)\b/ },
  { category: "egg", pattern: /\beggs?\b/ },
  { category: "fish", pattern: /\b(salmon|tuna|cod|fish|shrimps?|prawns?|sardines?|tilapia|trout|crab|lobster|anchov(y|ies)|haddock|mackerel|scallops?|oysters?|seafood)\b/ },
  { category: "meat", pattern: /\b(beef|steak|pork|bacon|ham|sausages?|chicken|turkey|lamb|duck|meat|burgers?|jerky|veal|salami|hot dogs?)\b/ },
  { category: "dairy", pattern: /\b(milk|cheese|yogh?urt|cream|kefir|dairy)\b/ },
  { category: "fruit", pattern: /\b(apples?|bananas?|berry|berries|oranges?|lemons?|limes?|grapes?|melons?|watermelon|peach(es)?|pears?|plums?|cherry|cherries|mango(es)?|kiwi|pineapple|apricots?|figs?|dates?|avocados?|coconut|papaya|pomegranate|grapefruit|tangerines?|raisins?|fruit)\b/ },
  { category: "vegetable", pattern: /\b(spinach|lettuce|kale|broccoli|carrots?|tomato(es)?|potato(es)?|onions?|peppers?|cucumbers?|celery|cabbage|cauliflower|zucchini|squash|pumpkin|mushrooms?|garlic|corn|asparagus|beets?|radish(es)?|vegetables?|salad|greens|eggplant|leeks?|turnips?|brussels)\b/ },
  { category: "grain", pattern: /\b(breads?|rice|oats?|oatmeal|pasta|noodles?|wheat|flour|cereal|toast|bagels?|tortillas?|quinoa|barley|couscous|crackers?|muffins?|pancakes?|waffles?|granola|buns?|rye|bulgur|grains?|spaghetti)\b/ },
  { category: "oil", pattern: /\b(oil|butter|margarine|lard|dressing|mayonnaise|mayo|sauce|ketchup|vinegar|fat)\b/ },
];

export function foodIconCategory(name: string | null | undefined): FoodIconCategory {
  const text = (name ?? "").toLowerCase();
  if (!text) return "meal";
  return RULES.find((rule) => rule.pattern.test(text))?.category ?? "meal";
}

export interface FoodRowIconProps {
  /** The food's name; the group is read from it. */
  name: string;
  /** Lets a bundled photo win for foods that have one. */
  id?: string;
  /** Tile size in px. Defaults to 40. */
  size?: number;
  /** A custom meal (quick-macro entry): the bolt, never a photo or a name-matched glyph. */
  customMeal?: boolean;
  className?: string;
}

/** The leading icon of a food row: a bundled photo when the food has one,
 *  otherwise the glyph for its food group. Decorative; the row's own text
 *  names the food. */
export function FoodRowIcon({ name, id, size = 40, className, customMeal = false }: FoodRowIconProps) {
  const style = { "--food-row-icon-size": `${size}px` } as CSSProperties;
  const photo = customMeal ? null : foodPhotoFor({ id, name });
  const extra = className ? ` ${className}` : "";
  if (photo) {
    return <img className={`food-row-icon has-photo${extra}`} style={style} src={photo} alt="" loading="lazy" data-food-icon="photo" />;
  }
  const category: FoodIconCategory = customMeal ? "customMeal" : foodIconCategory(name);
  return <FoodGroupGlyph category={category} size={size} className={className}/>;
}

export function FoodGroupGlyph({ category, size, className }: {
  category: FoodIconCategory; size: number; className?: string;
}) {
  const style = { "--food-row-icon-size": `${size}px` } as CSSProperties;
  const extra = className ? ` ${className}` : "";
  return (
    <span className={`food-row-icon is-glyph${extra}`} style={style} aria-hidden="true" data-food-icon={category}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
        <path d={GLYPHS[category]} />
      </svg>
    </span>
  );
}

const STAR = "M12 3.6l2.5 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8 6.9 19.6l1-5.8-4.2-4.1 5.8-.8z";

export interface FavouriteStarProps {
  foodId: string;
  name: string;
  qualifier?: string;
  /** Runs just before the food becomes a favourite, e.g. to make sure an
   *  online food's record is kept on this device so it resolves after reload. */
  onWillStar?: () => void;
  className?: string;
}

/** A star that keeps a food in the Favourites list. A real button of its own,
 *  never inside another control, so starring never adds, selects or opens the
 *  row it sits beside. The name stays constant and `aria-pressed` carries the
 *  state. */
export function FavouriteStar({ foodId, name, qualifier, onWillStar, className }: FavouriteStarProps) {
  const t = useT();
  const favourites = useFavouriteFoods();
  const on = favourites.some((fav) => fav.foodId === foodId);
  return (
    <button
      type="button"
      className={`food-star${on ? " is-on" : ""}${className ? ` ${className}` : ""}`}
      data-testid="food-star"
      aria-pressed={on ? "true" : "false"}
      aria-label={t("Favourite {name}", { name })}
      onClick={(event) => {
        event.stopPropagation();
        haptic("light");
        if (!on) onWillStar?.();
        toggleFavourite({ foodId, name, qualifier });
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
        <path d={STAR} />
      </svg>
    </button>
  );
}
