/**
 * The CURATED catalogue: 28 foods from the official USDA FoodData Central
 * "SR Legacy" CSV release (April 2018), downloaded from
 * https://fdc.nal.usda.gov/download-datasets
 * (FoodData_Central_sr_legacy_food_csv_2018-04.zip), plus the two Foundation
 * Foods records in foundationFoods.ts.
 *
 * This list stays curated on purpose. The recommendation engine walks it
 * and nothing else, so the wider USDA coverage added for the food search
 * (src/data/catalog.ts) never changes a recommendation. The full catalogue
 * is the curated list plus the expanded SR Legacy, Foundation Foods and
 * branded records; see docs/nutrition-sources.md.
 *
 * Every value below is the CSV "amount" for that food/nutrient per 100 g,
 * with the food's exact FDC ID recorded. The original extraction and raw
 * JSON are preserved in docs/verification/usda-sr-legacy-extract.json.
 * The 2026-11-18 extended import (total fat + carbohydrates, vitamins,
 * minerals, choline) re-joined the SAME official release and passed a
 * preservation check first: every previously imported value is identical,
 * including reported zeros and the absent (unknown) vitamin D row for
 * light tuna (fdcId 171986).
 *
 * Semantics (unchanged):
 *  - A value present in the source CSV is used as-is (0 = USDA-reported zero).
 *  - A nutrient with NO row for that food is absent = unknown, never 0.
 *  - Folate is USDA "Folate, DFE" (nutrient_nbr 435), mcg DFE as reported.
 *  - Vitamin D is USDA "Vitamin D (D2 + D3)" (nutrient_nbr 328), mcg.
 *  - Vitamin A is USDA "Vitamin A, RAE" (nutrient_nbr 320), mcg RAE.
 *    Vitamin A IU (nutrient_nbr 318) is NEVER used in place of RAE.
 *  - Niacin is USDA "Niacin" (nutrient_nbr 406), unconverted mg — it is
 *    NOT niacin equivalents (NE) and must not be compared against an NE DRI.
 *  - Fluoride is USDA "Fluoride, F" (nutrient_nbr 313), mcg.
 *  - Biotin, iodine, chloride, molybdenum and chromium have NO rows for
 *    these 28 foods in this release, so they stay unknown here.
 *
 * Two additional exact records come from USDA Foundation Foods.
 * See docs/nutrition-sources.md for the full provenance record.
 */
import type { Food } from "./foodTypes";
import { FOUNDATION_FOODS } from "./foundationFoods";

export const FOODS: Food[] = [
  {
    id: "usda-173904", name: "Rolled oats, dry", fdcId: 173904, source: "usda", qualifier: "dry",
    per100g: { energy: 379, protein: 13.15, totalFat: 6.52, carbohydrates: 67.7, fiber: 10.1, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 0.42, vitaminK: 2, thiamin: 0.46, riboflavin: 0.155, niacin: 1.125, vitaminB6: 0.1, folateDfe: 32, vitaminB12: 0, pantothenicAcid: 1.12, calcium: 52, phosphorus: 410, magnesium: 138, iron: 4.25, zinc: 3.64, potassium: 362, sodium: 6, copper: 0.391, manganese: 3.63, selenium: 28.9, choline: 40.4 },
    servings: [ { label: "Serving (40 g)", grams: 40 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-173905", name: "Oatmeal, cooked with water", fdcId: 173905, source: "usda", qualifier: "cooked",
    per100g: { energy: 71, protein: 2.54, totalFat: 1.52, carbohydrates: 12, fiber: 1.7, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 0.08, vitaminK: 0.3, thiamin: 0.076, riboflavin: 0.016, niacin: 0.225, vitaminB6: 0.005, folateDfe: 6, vitaminB12: 0, pantothenicAcid: 0.311, calcium: 9, phosphorus: 77, magnesium: 27, iron: 0.9, zinc: 1, potassium: 70, sodium: 4, copper: 0.074, manganese: 0.58, selenium: 5.4, fluoride: 71.6, choline: 7.4 },
    servings: [ { label: "Serving (234 g)", grams: 234 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-168872", name: "Oat bran, raw", fdcId: 168872, source: "usda", qualifier: "raw",
    per100g: { energy: 246, protein: 17.3, totalFat: 7.03, carbohydrates: 66.22, fiber: 15.4, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 1.01, vitaminK: 3.2, thiamin: 1.17, riboflavin: 0.22, niacin: 0.934, vitaminB6: 0.165, folateDfe: 52, vitaminB12: 0, pantothenicAcid: 1.494, calcium: 58, phosphorus: 734, magnesium: 235, iron: 5.41, zinc: 3.11, potassium: 566, sodium: 4, copper: 0.403, manganese: 5.63, selenium: 45.2, choline: 32.2 },
    servings: [ { label: "Serving (31 g)", grams: 31 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-169704", name: "Brown rice, cooked", fdcId: 169704, source: "usda", qualifier: "cooked",
    per100g: { energy: 123, protein: 2.74, totalFat: 0.97, carbohydrates: 25.58, fiber: 1.6, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 0.17, vitaminK: 0.2, thiamin: 0.178, riboflavin: 0.069, niacin: 2.561, vitaminB6: 0.123, folateDfe: 9, vitaminB12: 0, pantothenicAcid: 0.38, calcium: 3, phosphorus: 103, magnesium: 39, iron: 0.56, zinc: 0.71, potassium: 86, sodium: 4, copper: 0.106, manganese: 0.974, selenium: 5.8, choline: 9.2 },
    servings: [ { label: "Serving (195 g)", grams: 195 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-172421", name: "Lentils, cooked", fdcId: 172421, source: "usda", qualifier: "boiled",
    per100g: { energy: 116, protein: 9.02, totalFat: 0.38, carbohydrates: 20.13, fiber: 7.9, vitaminA: 0, vitaminC: 1.5, vitaminD: 0, vitaminE: 0.11, vitaminK: 1.7, thiamin: 0.169, riboflavin: 0.073, niacin: 1.06, vitaminB6: 0.178, folateDfe: 181, vitaminB12: 0, pantothenicAcid: 0.638, calcium: 19, phosphorus: 180, magnesium: 36, iron: 3.33, zinc: 1.27, potassium: 369, sodium: 2, copper: 0.251, manganese: 0.494, selenium: 2.8, choline: 32.7 },
    servings: [ { label: "Serving (99 g)", grams: 99 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-173735", name: "Black beans, cooked", fdcId: 173735, source: "usda", qualifier: "boiled",
    per100g: { energy: 132, protein: 8.86, totalFat: 0.54, carbohydrates: 23.71, fiber: 8.7, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 0.87, vitaminK: 3.3, thiamin: 0.244, riboflavin: 0.059, niacin: 0.505, vitaminB6: 0.069, folateDfe: 149, vitaminB12: 0, pantothenicAcid: 0.242, calcium: 27, phosphorus: 140, magnesium: 70, iron: 2.1, zinc: 1.12, potassium: 355, sodium: 1, copper: 0.209, manganese: 0.444, selenium: 1.2, choline: 32.6 },
    servings: [ { label: "Serving (86 g)", grams: 86 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-173757", name: "Chickpeas, cooked", fdcId: 173757, source: "usda", qualifier: "boiled",
    per100g: { energy: 164, protein: 8.86, totalFat: 2.59, carbohydrates: 27.42, fiber: 7.6, vitaminA: 1, vitaminC: 1.3, vitaminD: 0, vitaminE: 0.35, vitaminK: 4, thiamin: 0.116, riboflavin: 0.063, niacin: 0.526, vitaminB6: 0.139, folateDfe: 172, vitaminB12: 0, pantothenicAcid: 0.286, calcium: 49, phosphorus: 168, magnesium: 48, iron: 2.89, zinc: 1.53, potassium: 291, sodium: 7, copper: 0.352, manganese: 1.03, selenium: 3.7, choline: 42.8 },
    servings: [ { label: "Serving (82 g)", grams: 82 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170886", name: "Plain yogurt", fdcId: 170886, source: "usda", qualifier: "plain, low-fat",
    per100g: { energy: 63, protein: 5.25, totalFat: 1.55, carbohydrates: 7.04, fiber: 0, vitaminA: 14, vitaminC: 0.8, vitaminD: 0, vitaminE: 0.03, vitaminK: 0.2, thiamin: 0.044, riboflavin: 0.214, niacin: 0.114, vitaminB6: 0.049, folateDfe: 11, vitaminB12: 0.56, pantothenicAcid: 0.591, calcium: 183, phosphorus: 144, magnesium: 17, iron: 0.08, zinc: 0.89, potassium: 234, sodium: 70, copper: 0.013, manganese: 0.004, selenium: 3.3, fluoride: 12, choline: 15.2 },
    servings: [ { label: "Serving (170 g)", grams: 170 }, { label: "100 g", grams: 100 } ],
    tags: ["dairy"],
  },
  {
    id: "usda-170872", name: "Milk, low-fat 1%", fdcId: 170872, source: "usda", qualifier: "fluid",
    per100g: { energy: 42, protein: 3.37, totalFat: 0.97, carbohydrates: 4.99, fiber: 0, vitaminA: 58, vitaminC: 0, vitaminD: 1.2, vitaminE: 0.01, vitaminK: 0.1, thiamin: 0.02, riboflavin: 0.185, niacin: 0.093, vitaminB6: 0.037, folateDfe: 5, vitaminB12: 0.47, pantothenicAcid: 0.361, calcium: 125, phosphorus: 95, magnesium: 11, iron: 0.03, zinc: 0.42, potassium: 150, sodium: 44, copper: 0.01, manganese: 0.003, selenium: 3.3, fluoride: 2.6, choline: 17.7 },
    servings: [ { label: "Cup (245 g)", grams: 245 }, { label: "100 g", grams: 100 } ],
    tags: ["dairy"],
  },
  {
    id: "usda-173414", name: "Cheddar cheese", fdcId: 173414, source: "usda",
    per100g: { energy: 403, protein: 22.87, totalFat: 33.31, carbohydrates: 3.37, fiber: 0, vitaminA: 337, vitaminC: 0, vitaminD: 0.6, vitaminE: 0.71, vitaminK: 2.4, thiamin: 0.029, riboflavin: 0.428, niacin: 0.059, vitaminB6: 0.066, folateDfe: 27, vitaminB12: 1.1, pantothenicAcid: 0.41, calcium: 710, phosphorus: 455, magnesium: 27, iron: 0.14, zinc: 3.64, potassium: 76, sodium: 653, copper: 0.03, manganese: 0.027, selenium: 28.5, choline: 16.5 },
    servings: [ { label: "Slice (28 g)", grams: 28 }, { label: "100 g", grams: 100 } ],
    tags: ["dairy"],
  },
  {
    id: "usda-173424", name: "Egg, hard-boiled", fdcId: 173424, source: "usda",
    per100g: { energy: 155, protein: 12.58, totalFat: 10.61, carbohydrates: 1.12, fiber: 0, vitaminA: 149, vitaminC: 0, vitaminD: 2.2, vitaminE: 1.03, vitaminK: 0.3, thiamin: 0.066, riboflavin: 0.513, niacin: 0.064, vitaminB6: 0.121, folateDfe: 44, vitaminB12: 1.11, pantothenicAcid: 1.398, calcium: 50, phosphorus: 172, magnesium: 10, iron: 1.19, zinc: 1.05, potassium: 126, sodium: 124, copper: 0.013, manganese: 0.026, selenium: 30.8, fluoride: 4.8, choline: 293.8 },
    servings: [ { label: "1 large (50 g)", grams: 50 }, { label: "100 g", grams: 100 } ],
    tags: ["eggs"],
  },
  {
    id: "usda-171477", name: "Chicken breast, roasted", fdcId: 171477, source: "usda",
    per100g: { energy: 165, protein: 31.02, totalFat: 3.57, carbohydrates: 0, fiber: 0, vitaminA: 6, vitaminC: 0, vitaminD: 0.1, vitaminE: 0.27, vitaminK: 0.3, thiamin: 0.07, riboflavin: 0.114, niacin: 13.712, vitaminB6: 0.6, folateDfe: 4, vitaminB12: 0.34, pantothenicAcid: 0.965, calcium: 15, phosphorus: 228, magnesium: 29, iron: 1.04, zinc: 1, potassium: 256, sodium: 74, copper: 0.049, manganese: 0.017, selenium: 27.6, choline: 85.3 },
    servings: [ { label: "Serving (85 g)", grams: 85 }, { label: "100 g", grams: 100 } ],
    tags: ["meat"],
  },
  {
    id: "usda-171986", name: "Light tuna, canned in water", fdcId: 171986, source: "usda", qualifier: "drained",
    per100g: { energy: 116, protein: 25.51, totalFat: 0.82, carbohydrates: 0, fiber: 0, vitaminC: 0, thiamin: 0.032, riboflavin: 0.074, niacin: 13.28, vitaminB6: 0.35, folateDfe: 4, vitaminB12: 2.99, pantothenicAcid: 0.214, calcium: 11, phosphorus: 163, magnesium: 27, iron: 1.53, zinc: 0.77, potassium: 237, sodium: 50, copper: 0.051, manganese: 0.011, selenium: 80.4, fluoride: 18.6 },
    servings: [ { label: "Serving (85 g)", grams: 85 }, { label: "100 g", grams: 100 } ],
    tags: ["fish"],
  },
  {
    id: "usda-173944", name: "Banana", fdcId: 173944, source: "usda", qualifier: "raw",
    per100g: { energy: 89, protein: 1.09, totalFat: 0.33, carbohydrates: 22.84, fiber: 2.6, vitaminA: 3, vitaminC: 8.7, vitaminD: 0, vitaminE: 0.1, vitaminK: 0.5, thiamin: 0.031, riboflavin: 0.073, niacin: 0.665, vitaminB6: 0.367, folateDfe: 20, vitaminB12: 0, pantothenicAcid: 0.334, calcium: 5, phosphorus: 22, magnesium: 27, iron: 0.26, zinc: 0.15, potassium: 358, sodium: 1, copper: 0.078, manganese: 0.27, selenium: 1, fluoride: 2.2, choline: 9.8 },
    servings: [ { label: "1 medium (118 g)", grams: 118 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-171688", name: "Apple, with skin", fdcId: 171688, source: "usda", qualifier: "raw",
    per100g: { energy: 52, protein: 0.26, totalFat: 0.17, carbohydrates: 13.81, fiber: 2.4, vitaminA: 3, vitaminC: 4.6, vitaminD: 0, vitaminE: 0.18, vitaminK: 2.2, thiamin: 0.017, riboflavin: 0.026, niacin: 0.091, vitaminB6: 0.041, folateDfe: 3, vitaminB12: 0, pantothenicAcid: 0.061, calcium: 6, phosphorus: 11, magnesium: 5, iron: 0.12, zinc: 0.04, potassium: 107, sodium: 1, copper: 0.027, manganese: 0.035, selenium: 0, fluoride: 3.3, choline: 3.4 },
    servings: [ { label: "1 medium (182 g)", grams: 182 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-169097", name: "Orange", fdcId: 169097, source: "usda", qualifier: "raw",
    per100g: { energy: 47, protein: 0.94, totalFat: 0.12, carbohydrates: 11.75, fiber: 2.4, vitaminA: 11, vitaminC: 53.2, vitaminD: 0, vitaminE: 0.18, vitaminK: 0, thiamin: 0.087, riboflavin: 0.04, niacin: 0.282, vitaminB6: 0.06, folateDfe: 30, vitaminB12: 0, pantothenicAcid: 0.25, calcium: 40, phosphorus: 14, magnesium: 10, iron: 0.1, zinc: 0.07, potassium: 181, sodium: 0, copper: 0.045, manganese: 0.025, selenium: 0.5, choline: 8.4 },
    servings: [ { label: "1 medium (131 g)", grams: 131 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-167762", name: "Strawberries, raw", fdcId: 167762, source: "usda",
    per100g: { energy: 32, protein: 0.67, totalFat: 0.3, carbohydrates: 7.68, fiber: 2, vitaminA: 1, vitaminC: 58.8, vitaminD: 0, vitaminE: 0.29, vitaminK: 2.2, thiamin: 0.024, riboflavin: 0.022, niacin: 0.386, vitaminB6: 0.047, folateDfe: 24, vitaminB12: 0, pantothenicAcid: 0.125, calcium: 16, phosphorus: 24, magnesium: 13, iron: 0.41, zinc: 0.14, potassium: 153, sodium: 1, copper: 0.048, manganese: 0.386, selenium: 0.4, fluoride: 4.4, choline: 5.7 },
    servings: [ { label: "Serving (144 g)", grams: 144 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-169967", name: "Broccoli, cooked", fdcId: 169967, source: "usda", qualifier: "boiled",
    per100g: { energy: 35, protein: 2.38, totalFat: 0.41, carbohydrates: 7.18, fiber: 3.3, vitaminA: 77, vitaminC: 64.9, vitaminD: 0, vitaminE: 1.45, vitaminK: 141.1, thiamin: 0.063, riboflavin: 0.123, niacin: 0.553, vitaminB6: 0.2, folateDfe: 108, vitaminB12: 0, pantothenicAcid: 0.616, calcium: 40, phosphorus: 67, magnesium: 21, iron: 0.67, zinc: 0.45, potassium: 293, sodium: 41, copper: 0.061, manganese: 0.194, selenium: 1.6, fluoride: 4, choline: 40.1 },
    servings: [ { label: "Serving (91 g)", grams: 91 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-168462", name: "Spinach, raw", fdcId: 168462, source: "usda",
    per100g: { energy: 23, protein: 2.86, totalFat: 0.39, carbohydrates: 3.63, fiber: 2.2, vitaminA: 469, vitaminC: 28.1, vitaminD: 0, vitaminE: 2.03, vitaminK: 482.9, thiamin: 0.078, riboflavin: 0.189, niacin: 0.724, vitaminB6: 0.195, folateDfe: 194, vitaminB12: 0, pantothenicAcid: 0.065, calcium: 99, phosphorus: 49, magnesium: 79, iron: 2.71, zinc: 0.53, potassium: 558, sodium: 79, copper: 0.13, manganese: 0.897, selenium: 1, choline: 19.3 },
    servings: [ { label: "Cup (30 g)", grams: 30 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170393", name: "Carrots, raw", fdcId: 170393, source: "usda",
    per100g: { energy: 41, protein: 0.93, totalFat: 0.24, carbohydrates: 9.58, fiber: 2.8, vitaminA: 835, vitaminC: 5.9, vitaminD: 0, vitaminE: 0.66, vitaminK: 13.2, thiamin: 0.066, riboflavin: 0.058, niacin: 0.983, vitaminB6: 0.138, folateDfe: 19, vitaminB12: 0, pantothenicAcid: 0.273, calcium: 33, phosphorus: 35, magnesium: 12, iron: 0.3, zinc: 0.24, potassium: 320, sodium: 69, copper: 0.045, manganese: 0.143, selenium: 0.1, fluoride: 3.2, choline: 8.8 },
    servings: [ { label: "1 medium (61 g)", grams: 61 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-168483", name: "Sweet potato, baked", fdcId: 168483, source: "usda", qualifier: "in skin",
    per100g: { energy: 90, protein: 2.01, totalFat: 0.15, carbohydrates: 20.71, fiber: 3.3, vitaminA: 961, vitaminC: 19.6, vitaminD: 0, vitaminE: 0.71, vitaminK: 2.3, thiamin: 0.107, riboflavin: 0.106, niacin: 1.487, vitaminB6: 0.286, folateDfe: 6, vitaminB12: 0, pantothenicAcid: 0.884, calcium: 38, phosphorus: 54, magnesium: 27, iron: 0.69, zinc: 0.32, potassium: 475, sodium: 36, copper: 0.161, manganese: 0.497, selenium: 0.2, choline: 13.1 },
    servings: [ { label: "1 medium (114 g)", grams: 114 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170093", name: "Potato, baked with skin", fdcId: 170093, source: "usda",
    per100g: { energy: 93, protein: 2.5, totalFat: 0.13, carbohydrates: 21.15, fiber: 2.2, vitaminA: 1, vitaminC: 9.6, vitaminD: 0, vitaminE: 0.04, vitaminK: 2, thiamin: 0.064, riboflavin: 0.048, niacin: 1.41, vitaminB6: 0.311, folateDfe: 28, vitaminB12: 0, pantothenicAcid: 0.376, calcium: 15, phosphorus: 70, magnesium: 28, iron: 1.08, zinc: 0.36, potassium: 535, sodium: 10, copper: 0.118, manganese: 0.219, selenium: 0.4, choline: 14.8 },
    servings: [ { label: "1 medium (173 g)", grams: 173 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170567", name: "Almonds", fdcId: 170567, source: "usda", qualifier: "raw",
    per100g: { energy: 579, protein: 21.15, totalFat: 49.93, carbohydrates: 21.55, fiber: 12.5, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 25.63, vitaminK: 0, thiamin: 0.205, riboflavin: 1.138, niacin: 3.618, vitaminB6: 0.137, folateDfe: 44, vitaminB12: 0, pantothenicAcid: 0.471, calcium: 269, phosphorus: 481, magnesium: 270, iron: 3.71, zinc: 3.12, potassium: 733, sodium: 1, copper: 1.031, manganese: 2.179, selenium: 4.1, choline: 52.1 },
    servings: [ { label: "Handful (28 g)", grams: 28 }, { label: "100 g", grams: 100 } ],
    tags: ["treeNuts"],
  },
  {
    id: "usda-172470", name: "Peanut butter, smooth", fdcId: 172470, source: "usda", qualifier: "without salt",
    per100g: { energy: 598, protein: 22.21, totalFat: 51.36, carbohydrates: 22.31, fiber: 5, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 9.1, vitaminK: 0.3, thiamin: 0.15, riboflavin: 0.192, niacin: 13.112, vitaminB6: 0.441, folateDfe: 87, vitaminB12: 0, pantothenicAcid: 1.137, calcium: 49, phosphorus: 335, magnesium: 168, iron: 1.74, zinc: 2.51, potassium: 558, sodium: 17, copper: 0.422, manganese: 1.665, selenium: 4.1, choline: 63 },
    servings: [ { label: "2 tbsp (32 g)", grams: 32 }, { label: "100 g", grams: 100 } ],
    tags: ["peanuts"],
  },
  {
    id: "usda-172688", name: "Whole-wheat bread", fdcId: 172688, source: "usda", qualifier: "commercially prepared",
    per100g: { energy: 252, protein: 12.45, totalFat: 3.5, carbohydrates: 42.71, fiber: 6, vitaminA: 0, vitaminC: 0, vitaminD: 0, vitaminE: 2.66, vitaminK: 7.8, thiamin: 0.394, riboflavin: 0.167, niacin: 4.438, vitaminB6: 0.215, folateDfe: 42, vitaminB12: 0, pantothenicAcid: 0.646, calcium: 161, phosphorus: 212, magnesium: 75, iron: 2.47, zinc: 1.77, potassium: 254, sodium: 455, copper: 0.227, manganese: 2.174, selenium: 25.7, choline: 27.2 },
    servings: [ { label: "1 slice (43 g)", grams: 43 }, { label: "100 g", grams: 100 } ],
    tags: ["gluten"],
  },
  {
    id: "usda-172475", name: "Tofu, firm", fdcId: 172475, source: "usda", qualifier: "calcium sulfate",
    per100g: { energy: 144, protein: 17.27, totalFat: 8.72, carbohydrates: 2.78, fiber: 2.3, vitaminC: 0.2, vitaminD: 0, thiamin: 0.158, riboflavin: 0.102, niacin: 0.381, vitaminB6: 0.092, folateDfe: 29, vitaminB12: 0, pantothenicAcid: 0.133, calcium: 683, phosphorus: 190, magnesium: 58, iron: 2.66, zinc: 1.57, potassium: 237, sodium: 14, copper: 0.378, manganese: 1.181, selenium: 17.4 },
    servings: [ { label: "Serving (126 g)", grams: 126 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170562", name: "Sunflower seed kernels", fdcId: 170562, source: "usda", qualifier: "dried",
    per100g: { energy: 584, protein: 20.78, totalFat: 51.46, carbohydrates: 20, fiber: 8.6, vitaminA: 3, vitaminC: 1.4, vitaminD: 0, vitaminE: 35.17, vitaminK: 0, thiamin: 1.48, riboflavin: 0.355, niacin: 8.335, vitaminB6: 1.345, folateDfe: 227, vitaminB12: 0, pantothenicAcid: 1.13, calcium: 78, phosphorus: 660, magnesium: 325, iron: 5.25, zinc: 5, potassium: 645, sodium: 9, copper: 1.8, manganese: 1.95, selenium: 53, choline: 55.1 },
    servings: [ { label: "Handful (28 g)", grams: 28 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-171705", name: "Avocado, raw", fdcId: 171705, source: "usda",
    per100g: { energy: 160, protein: 2, totalFat: 14.66, carbohydrates: 8.53, fiber: 6.7, vitaminA: 7, vitaminC: 10, vitaminD: 0, vitaminE: 2.07, vitaminK: 21, thiamin: 0.067, riboflavin: 0.13, niacin: 1.738, vitaminB6: 0.257, folateDfe: 81, vitaminB12: 0, pantothenicAcid: 1.389, calcium: 12, phosphorus: 52, magnesium: 29, iron: 0.55, zinc: 0.64, potassium: 485, sodium: 7, copper: 0.19, manganese: 0.142, selenium: 0.4, fluoride: 7, choline: 14.2 },
    servings: [ { label: "Half (100 g)", grams: 100 }, { label: "100 g", grams: 100 } ],
  },
  ...FOUNDATION_FOODS,
];

export const FOOD_MAP: Record<string, Food> = Object.fromEntries(FOODS.map((f) => [f.id, f]));
