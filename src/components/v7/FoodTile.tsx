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
export function FoodTile({ name, id, size, radius, fluid = false, className }: { name: string; id?: string; size: number; radius: number; /** Fill the parent (square) instead of a fixed size. */ fluid?: boolean; className?: string }) {
  const { shown, src } = foodIconArt(name);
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
