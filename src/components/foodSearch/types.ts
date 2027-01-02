import type { LoggedAmount } from "../../lib/loggedAmount";

export type SearchChip = "all" | "favorites" | "my" | "meals" | "protein";
export type PortionToLog = LoggedAmount & { grams: number };

export interface SearchActions {
  createFood: () => void;
  createMeal: () => void;
}
