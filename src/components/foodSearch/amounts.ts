import type { Food } from "../../data/foodTypes";

/** Protein chip: foods that get at least this share of their calories from protein. A filter, not a claim about the food. */
const PROTEIN_SHARE = 0.25;

export function isMostlyProtein(food: Food): boolean {
  const { protein, energy } = food.per100g;
  return typeof protein === "number" && typeof energy === "number" && energy > 0 && (protein * 4) / energy >= PROTEIN_SHARE;
}

/** "105", "5.4", "0": one decimal below 100, as the toast and the rows write it. */
export function macroFigure(n: number): string {
  return String(n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
}
