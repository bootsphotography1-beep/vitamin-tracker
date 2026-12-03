import type { MealSlot } from "../../lib/nutrition";
import { Icon } from "./Icon";

/** Meal-specific names route through the shared Mike icon language. */
export function MealIcon({ meal, size = 24 }: { meal: MealSlot; size?: number }) {
  return <span className="meal-icon" data-slot={meal} aria-hidden="true"><Icon name={meal} size={size} /></span>;
}
