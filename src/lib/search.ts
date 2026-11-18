import type { Food } from "../data/foodTypes";

export type FoodSearchTab = "all" | "my";

/** Foods the add-food search offers for a query and a tab.
 *
 *  A blank query lists the tab as it stands; a query matches the food name
 *  case-insensitively on any part of the name. "My foods" holds only the
 *  foods the user entered themselves. */
export function filterFoods(foods: Food[], query: string, tab: FoodSearchTab): Food[] {
  const q = query.trim().toLowerCase();
  const inTab = tab === "my" ? foods.filter((f) => f.custom) : foods;
  if (!q) return inTab;
  return inTab.filter((f) => f.name.toLowerCase().includes(q));
}
