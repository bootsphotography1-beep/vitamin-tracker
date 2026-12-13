import { useMemo, useSyncExternalStore } from "react";
import {
  archivedMeals,
  getMealConfig,
  mealGroupsForDay,
  mealName,
  mealStatus,
  subscribeMealConfig,
  visibleMeals,
  type DayMealGroup,
  type MealConfig,
  type MealId,
  type MealRecord,
  type MealStatus,
} from "../lib/diaryMeals";

export interface DiaryMeals {
  config: MealConfig;
  /** Visible meals in the person's order: the log targets. */
  visible: MealRecord[];
  archived: MealRecord[];
  nameOf: (id: MealId) => string;
  statusOf: (id: MealId) => MealStatus;
  /** Today's groups for a day: visible meals, archived meals with entries, then "Other meal". */
  groupsFor: (entries: ReadonlyArray<{ id: string; meal: MealId }>) => DayMealGroup[];
}

/** The person's meals, live: re-renders when the config changes in this tab or another. */
export function useDiaryMeals(): DiaryMeals {
  const config = useSyncExternalStore(subscribeMealConfig, getMealConfig, getMealConfig);
  return useMemo(
    () => ({
      config,
      visible: visibleMeals(config),
      archived: archivedMeals(config),
      nameOf: (id: MealId) => mealName(config, id),
      statusOf: (id: MealId) => mealStatus(config, id),
      groupsFor: (entries) => mealGroupsForDay(config, entries),
    }),
    [config],
  );
}
