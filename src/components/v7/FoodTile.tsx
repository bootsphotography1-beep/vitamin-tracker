import "../../styles/v7/v7.css";
import "../../styles/v7/food-tile-rows.css";
import { foodIconArt } from "../../lib/foodIconArt";

/** The v7 art for a food: one picture per food, chosen by the mapper in src/lib/foodIconMap.ts.
 *  Anything unmatched, or not drawn yet, shows the meal plate. */
export function foodArt(name: string): string {
  return foodIconArt(name).src;
}

/** The rounded square a food sits in. The tile carries its own `v7` scope, so it
 *  looks the same on Today, Log food, the Diary rows and Search. Decorative: the
 *  row's own text names the food. */
/** The custom-meal bolt (quick-macro entries). Never name-matched; a custom
 *  meal is a set of numbers, not a food, so it gets no food art. */
const CUSTOM_MEAL_BOLT = "M13.2 3 5.4 13.2h5.52L9.96 21 18 10.8h-5.52z";

export function FoodTile({ name, id, size, radius, fluid = false, className, customMeal = false }: { name: string; id?: string; size: number; radius: number; /** Fill the parent (square) instead of a fixed size. */ fluid?: boolean; className?: string; /** A custom meal: the bolt instead of food art. */ customMeal?: boolean }) {
  const { shown, src } = foodIconArt(name);
  if (customMeal) {
    return (
      <span
        className={`v7 v7-tile is-custom-meal${className ? ` ${className}` : ""}`}
        style={fluid ? { width: "100%", aspectRatio: "1", borderRadius: radius } : { width: size, height: size, borderRadius: radius }}
        data-food-icon="customMeal"
        data-food-id={id}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width="55%" height="55%" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
          <path d={CUSTOM_MEAL_BOLT} />
        </svg>
      </span>
    );
  }
  return (
    <span
      className={`v7 v7-tile${className ? ` ${className}` : ""}`}
      style={fluid ? { width: "100%", aspectRatio: "1", borderRadius: radius } : { width: size, height: size, borderRadius: radius }}
      data-food-icon={shown}
      data-food-id={id}
      aria-hidden="true"
    >
      <img src={src} alt="" loading="lazy" />
    </span>
  );
}
