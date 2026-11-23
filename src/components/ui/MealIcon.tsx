import type { MealSlot } from "../../lib/nutrition";
import { FieldIcon } from "./FieldIcon";

const icons = { breakfast: "sun", lunch: "leaf", dinner: "moon", snacks: "spark" } as const;

export function MealIcon({ meal }: { meal: MealSlot }) {
  return <span className="meal-icon" data-slot={meal}><FieldIcon name={icons[meal]} /></span>;
}
