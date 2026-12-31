import { useSyncExternalStore, type ComponentType, type MutableRefObject, type ReactNode } from "react";
import type { Food } from "../../data/foodTypes";
import type { MealId } from "../../lib/diaryMeals";
import type { LoggedAmount } from "../../lib/loggedAmount";
import type { StartingAmount } from "../../lib/startingAmount";
import type { DiaryEntry } from "../../lib/storage";

/* Where a food search variation plugs into SearchScreen (phone Add food sheet only). Nothing is registered in a release
 * build: the variations are imported by src/lib/foodSearchPreview.ts, which main.tsx loads only in development and in
 * `vite build --mode food-search-preview`. With nothing registered SearchScreen draws exactly what it ships. */

export type SearchVariant = "a" | "b" | "c";
export type SearchChip = "all" | "favorites" | "my" | "meals" | "protein";
export type PortionToLog = LoggedAmount & { grams: number };

export interface SearchActions {
  preloadScan: () => void;
  scan: () => void;
  createFood: () => void;
  createMeal: () => void;
}

export interface SearchTopProps {
  chip: SearchChip;
  onChip: (chip: SearchChip) => void;
  hasQuery: boolean;
  /** Close, "Add to Breakfast" and the day. */
  head: ReactNode;
  /** The search field with its clear button. */
  field: ReactNode;
  actions: SearchActions;
}

export interface SearchListProps {
  chip: SearchChip;
  onChip: (chip: SearchChip) => void;
  hasQuery: boolean;
  foods: readonly Food[];
  /** Foods in the diary when the search opened. */
  frequent: ReadonlySet<string>;
  starred: ReadonlySet<string>;
  meal: MealId;
  startingAmount: (food: Food) => StartingAmount;
  exclusions: (food: Food) => string[];
  usual: (food: Food) => string | null;
  restoredId: string | null;
  actions: SearchActions;
  /** Set by the list: opens a tapped food. False when the food is not one it can open. */
  openFood: MutableRefObject<((food: Food) => boolean) | null>;
  /** One tap on +: log this portion to the meal in the header. Returns the entry id, or null when nothing was logged here. */
  onQuickAdd: (food: Food, portion: PortionToLog) => string | null;
  onLogEntry: (food: Food, entry: DiaryEntry) => void;
  /** The row was really written: a failed save never shows as logged. */
  isLogged: (entryId: string) => boolean;
  onToggleStar: (food: Food) => void;
  onDelete: (food: Food, row: HTMLElement | null) => void;
  /** The marker that loads the next page of a submitted search. */
  more: ReactNode;
  /** Searching, nothing found, no favorites: whatever stands in for rows, so it fades with them. */
  status: ReactNode;
}

export interface FoodSearchPreview {
  id: SearchVariant;
  Top: ComponentType<SearchTopProps>;
  List: ComponentType<SearchListProps>;
  /** Under "No favorites yet". */
  noFavorites: string;
  /** Does this food belong under the chip? */
  keeps: (chip: SearchChip, food: Food) => boolean;
}

let current: FoodSearchPreview | null = null;
const listeners = new Set<() => void>();

export function showFoodSearchPreview(next: FoodSearchPreview | null): void {
  current = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useFoodSearchPreview(): FoodSearchPreview | null {
  return useSyncExternalStore(subscribe, () => current);
}
