import type { NutrientId } from "./nutrients";

/** Nutrient amounts per 100 g. Missing values are `null` (unknown), never 0. */
export type NutrientRecord = Partial<Record<NutrientId, number>>;

export interface Serving {
  label: string;
  grams: number;
}

export type DietPattern = "none" | "vegetarian" | "vegan";

/** Foods a preference filter can exclude. Only these explicit tags exist.
 *  "meat" is an internal tag (never shown in the UI exclusion chips) used by
 *  the vegetarian/vegan pattern filters. */
export type ExclusionTag = "dairy" | "eggs" | "fish" | "peanuts" | "treeNuts" | "gluten" | "meat";

export interface Food {
  /** Stable id, e.g. "usda-173904" or "custom-<uuid>" */
  id: string;
  name: string;
  /** USDA FoodData Central ID, or undefined for custom foods. */
  fdcId?: number;
  /** Data provenance: "usda" (SR Legacy) or "label" (user-entered). */
  source: "usda" | "label";
  /** Short qualifier shown under the name, e.g. "dry", "plain, low-fat". */
  qualifier?: string;
  /** Nutrient amounts per 100 g. */
  per100g: NutrientRecord;
  /** Defined servings from the source (household measures). */
  servings: Serving[];
  /** Explicit preference tags. Absent = no claim (never guess). */
  tags?: ExclusionTag[];
  /** Is it a user-created custom food? */
  custom?: boolean;
}
