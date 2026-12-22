import type { NutrientId } from "./nutrients";
import type { LabelRegion } from "../lib/labelRegion";

/** Nutrient amounts per 100 g. Missing values are `null` (unknown), never 0. */
export type NutrientRecord = Partial<Record<NutrientId, number>> & {
  /** Energy calculation metadata only. Not a tracked nutrient or a daily target. */
  polyols?: number;
};

export interface Serving {
  label: string;
  grams: number;
}

export type DietPattern = "none" | "vegetarian" | "vegan";

/** Which official nutrition dataset a record came from. */
export type FoodDataset = "sr-legacy" | "foundation" | "fndds" | "branded" | "openfoodfacts";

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
  /** Which official USDA release the record came from. Absent = unknown. */
  dataset?: FoodDataset;
  /** Brand on a branded label record, e.g. "Signature Farms". */
  brand?: string;
  /** Company behind a branded label record, e.g. "Safeway, Inc.". */
  brandOwner?: string | null;
  /** The verbatim USDA description, kept next to a readable `name`. */
  description?: string;
  /** Label ingredients, branded records only. */
  ingredients?: string | null;
  /** Barcode on a branded label record. */
  gtinUpc?: string | null;
  /** USDA publication date of the record. */
  publicationDate?: string | null;
  /** Short qualifier shown under the name, e.g. "dry", "plain, low-fat". */
  qualifier?: string;
  /** Nutrient amounts per 100 g. */
  per100g: NutrientRecord;
  /** Regional label format for this record. Absent = use the device locale. */
  labelRegion?: LabelRegion;
  supplement?: boolean;
  /** Per-dose supplement with no metric mass. Requires review before logging. */
  dose?: { label: string; values: NutrientRecord };
  /** Defined servings from the source (household measures). */
  servings: Serving[];
  /** Explicit preference tags. Absent = no claim (never guess). */
  tags?: ExclusionTag[];
  /** Is it a user-created custom food? */
  custom?: boolean;
  /** For custom foods: the serving amount as originally typed (e.g. 1 for "1 tbsp"). Preserved so the portion screen opens in the food's own unit, not grams. */
  customServingAmount?: number;
  /** For custom foods: the unit id the serving was entered in (e.g. "tbsp", "oz", "g"). */
  customServingUnitId?: string;
  /** A custom meal (a quick-macro entry): listed under the Meals filter, never in My foods. */
  customMeal?: boolean;
  /** Set on a shared, verified food (a copy built only from public source data).
   *  Search shows its source line and nothing else: no Verified mark, no chip. */
  sharedSource?: "usda" | "openfoodfacts";
}
