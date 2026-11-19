/**
 * GENERATED FILE - do not edit by hand.
 * Regenerate with: node scripts/import-offline-food-catalog.mjs
 *
 * Verified USDA branded records, read from the official FoodData Central
 * API (/fdc/v1/food/{id}, public DEMO_KEY).
 *
 * Only the nutrients the record actually reports are carried over. A nutrient
 * the record does not report stays UNKNOWN (absent) - it is never written as
 * 0 and never substituted from another form or unit. The branded records
 * report vitamin D in IU (nutrient 324), not the registry's mcg row (328),
 * so vitamin D stays unknown here.
 */
import type { Food } from "./foodTypes";

export const BRANDED_FOODS: Food[] = [
  {
    id: "usda-2378255",
    fdcId: 2378255,
    name: "Ground beef · 96% lean / 4% fat",
    source: "usda",
    dataset: "branded",
    brand: "Signature Farms",
    brandOwner: "Safeway, Inc.",
    description: "96% LEAN/4% FAT GROUND BEEF",
    ingredients: "BEEF.",
    gtinUpc: "021130163502",
    publicationDate: "12/7/2022",
    per100g: { energy: 133, protein: 21.24, totalFat: 4.42, carbohydrates: 2.65, fiber: 0, calcium: 0, iron: 2.48, sodium: 62 },
    servings: [{ label: "4 ONZ (113 g)", grams: 113 }],
    tags: ["meat"],
  },
  {
    id: "usda-2618266",
    fdcId: 2618266,
    name: "Ground beef · 96% lean / 4% fat",
    source: "usda",
    dataset: "branded",
    brand: "IBP",
    brandOwner: "Ibp, Inc.",
    description: "96% LEAN/4% FAT GROUND BEEF",
    ingredients: "BEEF AND NATURAL FLAVORING.",
    gtinUpc: "027182558082",
    publicationDate: "8/31/2023",
    per100g: { energy: 125, protein: 21.43, totalFat: 4.02, carbohydrates: 0, fiber: 0, vitaminA: 0, vitaminC: 0, calcium: 0, iron: 2.41, sodium: 67 },
    servings: [{ label: "Serving (112 g)", grams: 112 }],
    tags: ["meat"],
  }
];
