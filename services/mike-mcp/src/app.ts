/**
 * The ONLY file that reaches into the iPhone app's source (`../../../src`).
 *
 * Mike's catalogue, search ranking, nutrient registry, DRI tables, targets maths and sync wire shapes are the app's own
 * modules, bundled into the Worker as they are. Nothing is copied or re-derived, so an agent-logged meal and an
 * app-logged meal can never disagree about a nutrient value, a target or a wire shape.
 *
 * Every module imported here is pure (no React, no DOM at import time). `loadProfile`/`saveProfile` in
 * nutrientReference touch localStorage, but are never called here.
 */
export { NUTRIENTS, NUTRIENT_MAP, type NutrientId, type NutrientDef } from "../../../src/data/nutrients";
export type { Food, Serving } from "../../../src/data/foodTypes";
export { CATALOG_FOODS, CATALOG_MAP } from "../../../src/data/catalog";
// The curated list and the branded records are plain arrays (cheap to import); the two USDA blobs are text that is only
// decoded record by record (src/catalog/decode.ts). The generated index (src/generated/catalog-index.ts) is built from these.
export { FOODS } from "../../../src/data/foods";
export { BRANDED_FOODS } from "../../../src/data/brandedFoods";
export { SR_LEGACY_BLOB } from "../../../src/data/srLegacyCatalog";
export { FOUNDATION_BLOB } from "../../../src/data/foundationCatalog";
export { addToVocabulary, resolveQuery, reachesAny, searchTokens, filterFoods, foodRatio, parseQuery, scoreFood, tokenize, type ParsedQuery } from "../../../src/lib/search";
export { netCarbsOf } from "../../../src/lib/netCarbs";
export { scaleFood, round } from "../../../src/lib/nutrition";
export type { MealSlot } from "../../../src/lib/nutrition";
export { normalizeMealConfig, defaultMealConfig, resolveLogMeal, firstVisibleMealId, type MealConfig, type MealId } from "../../../src/lib/diaryMeals";
export {
  getNutrientReference,
  percentOfDri,
  percentOfFdaDv,
  cleanProfile,
  type NutritionProfile,
} from "../../../src/lib/nutrientReference";
export {
  ageBandForAge,
  resolveEnergyTarget,
  GENERAL_REFERENCE_KCAL,
  type EnergyTargetResolution,
} from "../../../src/lib/nutritionTargets";
export { mealCoverage, LIT_PERCENT } from "../../../src/components/firstmeal/mealCoverage";
export { RING_NUTRIENT_ORDER } from "../../../src/components/micronutrientRingGeometry";
export { mealMoment } from "../../../src/lib/mikeMealMoment";
export {
  packServingsSnapshot,
  CUSTOM_FOOD_COLUMNS,
  type EntryRow,
  type CustomFoodRow,
  type DayRow,
  type CustomNutrientKey,
} from "../../../src/lib/sync/types";
// Workouts: the app's own exercise list, volume and personal-record rules.
export { exercises as TRAIN_EXERCISES } from "../../../src/lib/train/catalog";
export { liveSessions, countedSets, sessionMinutes, sessionPRs, sessionVolume } from "../../../src/lib/train/stats";
export { epleyE1rm, isCompletedWorkingSet, toKg, LB_TO_KG, type LiftRecord } from "../../../src/lib/train/progress";
export { isPlanBody, isSessionBody, type WorkoutItemKind, type WorkoutItemRow } from "../../../src/lib/train/workoutItems";
export type { CustomPlan } from "../../../src/lib/train/plans";
export type { LoggedSet, WorkoutSession } from "../../../src/lib/train/types";
