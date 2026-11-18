import type { Food } from "./foodTypes";

/**
 * Offline starter catalogue: 28 common foods extracted verbatim from the
 * official USDA FoodData Central "SR Legacy" CSV release (April 2018),
 * downloaded from https://fdc.nal.usda.gov/download-datasets
 * (FoodData_Central_sr_legacy_food_csv_2018-04.zip).
 *
 * Every value below is the CSV "amount" for that food/nutrient per 100 g,
 * with the food's exact FDC ID recorded. The extraction script and raw JSON
 * are preserved in docs/verification/usda-sr-legacy-extract.json.
 *
 * Semantics:
 *  - A value present in the source CSV is used as-is (0 = USDA-reported zero).
 *  - A nutrient with NO row for that food is `null` = unknown, never 0.
 *  - Folate is USDA "Folate, DFE" (nutrient_nbr 435), mcg DFE as reported.
 *  - Vitamin D is USDA "Vitamin D (D2 + D3)" (nutrient_nbr 328), mcg.
 *
 * This is a small verified STARTER catalogue, not a complete database.
 * See docs/nutrition-sources.md for the full provenance record.
 */

export const FOODS: Food[] = [
  {
    id: "usda-173904", name: "Rolled oats, dry", fdcId: 173904, source: "usda", qualifier: "dry",
    per100g: { energy: 379, protein: 13.15, fiber: 10.1, calcium: 52, iron: 4.25, magnesium: 138, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 32 },
    servings: [ { label: "Serving (40 g)", grams: 40 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-173905", name: "Oatmeal, cooked with water", fdcId: 173905, source: "usda", qualifier: "cooked",
    per100g: { energy: 71, protein: 2.54, fiber: 1.7, calcium: 9, iron: 0.9, magnesium: 27, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 6 },
    servings: [ { label: "Serving (234 g)", grams: 234 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-168872", name: "Oat bran, raw", fdcId: 168872, source: "usda", qualifier: "raw",
    per100g: { energy: 246, protein: 17.3, fiber: 15.4, calcium: 58, iron: 5.41, magnesium: 235, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 52 },
    servings: [ { label: "Serving (31 g)", grams: 31 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-169704", name: "Brown rice, cooked", fdcId: 169704, source: "usda", qualifier: "cooked",
    per100g: { energy: 123, protein: 2.74, fiber: 1.6, calcium: 3, iron: 0.56, magnesium: 39, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 9 },
    servings: [ { label: "Serving (195 g)", grams: 195 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-172421", name: "Lentils, cooked", fdcId: 172421, source: "usda", qualifier: "boiled",
    per100g: { energy: 116, protein: 9.02, fiber: 7.9, calcium: 19, iron: 3.33, magnesium: 36, vitaminC: 1.5, vitaminD: 0, vitaminB12: 0, folateDfe: 181 },
    servings: [ { label: "Serving (99 g)", grams: 99 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-173735", name: "Black beans, cooked", fdcId: 173735, source: "usda", qualifier: "boiled",
    per100g: { energy: 132, protein: 8.86, fiber: 8.7, calcium: 27, iron: 2.1, magnesium: 70, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 149 },
    servings: [ { label: "Serving (86 g)", grams: 86 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-173757", name: "Chickpeas, cooked", fdcId: 173757, source: "usda", qualifier: "boiled",
    per100g: { energy: 164, protein: 8.86, fiber: 7.6, calcium: 49, iron: 2.89, magnesium: 48, vitaminC: 1.3, vitaminD: 0, vitaminB12: 0, folateDfe: 172 },
    servings: [ { label: "Serving (82 g)", grams: 82 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170886", name: "Plain yogurt", fdcId: 170886, source: "usda", qualifier: "plain, low-fat",
    per100g: { energy: 63, protein: 5.25, fiber: 0, calcium: 183, iron: 0.08, magnesium: 17, vitaminC: 0.8, vitaminD: 0, vitaminB12: 0.56, folateDfe: 11 },
    servings: [ { label: "Serving (170 g)", grams: 170 }, { label: "100 g", grams: 100 } ],
    tags: ["dairy"],
  },
  {
    id: "usda-170872", name: "Milk, low-fat 1%", fdcId: 170872, source: "usda", qualifier: "fluid",
    per100g: { energy: 42, protein: 3.37, fiber: 0, calcium: 125, iron: 0.03, magnesium: 11, vitaminC: 0, vitaminD: 1.2, vitaminB12: 0.47, folateDfe: 5 },
    servings: [ { label: "Cup (245 g)", grams: 245 }, { label: "100 g", grams: 100 } ],
    tags: ["dairy"],
  },
  {
    id: "usda-173414", name: "Cheddar cheese", fdcId: 173414, source: "usda",
    per100g: { energy: 403, protein: 22.87, fiber: 0, calcium: 710, iron: 0.14, magnesium: 27, vitaminC: 0, vitaminD: 0.6, vitaminB12: 1.1, folateDfe: 27 },
    servings: [ { label: "Slice (28 g)", grams: 28 }, { label: "100 g", grams: 100 } ],
    tags: ["dairy"],
  },
  {
    id: "usda-173424", name: "Egg, hard-boiled", fdcId: 173424, source: "usda",
    per100g: { energy: 155, protein: 12.58, fiber: 0, calcium: 50, iron: 1.19, magnesium: 10, vitaminC: 0, vitaminD: 2.2, vitaminB12: 1.11, folateDfe: 44 },
    servings: [ { label: "1 large (50 g)", grams: 50 }, { label: "100 g", grams: 100 } ],
    tags: ["eggs"],
  },
  {
    id: "usda-171477", name: "Chicken breast, roasted", fdcId: 171477, source: "usda",
    per100g: { energy: 165, protein: 31.02, fiber: 0, calcium: 15, iron: 1.04, magnesium: 29, vitaminC: 0, vitaminD: 0.1, vitaminB12: 0.34, folateDfe: 4 },
    servings: [ { label: "Serving (85 g)", grams: 85 }, { label: "100 g", grams: 100 } ],
    tags: ["meat"],
  },
  {
    id: "usda-171986", name: "Light tuna, canned in water", fdcId: 171986, source: "usda", qualifier: "drained",
    per100g: { energy: 116, protein: 25.51, fiber: 0, calcium: 11, iron: 1.53, magnesium: 27, vitaminC: 0, vitaminB12: 2.99, folateDfe: 4 },
    servings: [ { label: "Serving (85 g)", grams: 85 }, { label: "100 g", grams: 100 } ],
    tags: ["fish"],
  },
  {
    id: "usda-173944", name: "Banana", fdcId: 173944, source: "usda", qualifier: "raw",
    per100g: { energy: 89, protein: 1.09, fiber: 2.6, calcium: 5, iron: 0.26, magnesium: 27, vitaminC: 8.7, vitaminD: 0, vitaminB12: 0, folateDfe: 20 },
    servings: [ { label: "1 medium (118 g)", grams: 118 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-171688", name: "Apple, with skin", fdcId: 171688, source: "usda", qualifier: "raw",
    per100g: { energy: 52, protein: 0.26, fiber: 2.4, calcium: 6, iron: 0.12, magnesium: 5, vitaminC: 4.6, vitaminD: 0, vitaminB12: 0, folateDfe: 3 },
    servings: [ { label: "1 medium (182 g)", grams: 182 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-169097", name: "Orange", fdcId: 169097, source: "usda", qualifier: "raw",
    per100g: { energy: 47, protein: 0.94, fiber: 2.4, calcium: 40, iron: 0.1, magnesium: 10, vitaminC: 53.2, vitaminD: 0, vitaminB12: 0, folateDfe: 30 },
    servings: [ { label: "1 medium (131 g)", grams: 131 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-167762", name: "Strawberries, raw", fdcId: 167762, source: "usda",
    per100g: { energy: 32, protein: 0.67, fiber: 2, calcium: 16, iron: 0.41, magnesium: 13, vitaminC: 58.8, vitaminD: 0, vitaminB12: 0, folateDfe: 24 },
    servings: [ { label: "Serving (144 g)", grams: 144 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-169967", name: "Broccoli, cooked", fdcId: 169967, source: "usda", qualifier: "boiled",
    per100g: { energy: 35, protein: 2.38, fiber: 3.3, calcium: 40, iron: 0.67, magnesium: 21, vitaminC: 64.9, vitaminD: 0, vitaminB12: 0, folateDfe: 108 },
    servings: [ { label: "Serving (91 g)", grams: 91 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-168462", name: "Spinach, raw", fdcId: 168462, source: "usda",
    per100g: { energy: 23, protein: 2.86, fiber: 2.2, calcium: 99, iron: 2.71, magnesium: 79, vitaminC: 28.1, vitaminD: 0, vitaminB12: 0, folateDfe: 194 },
    servings: [ { label: "Cup (30 g)", grams: 30 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170393", name: "Carrots, raw", fdcId: 170393, source: "usda",
    per100g: { energy: 41, protein: 0.93, fiber: 2.8, calcium: 33, iron: 0.3, magnesium: 12, vitaminC: 5.9, vitaminD: 0, vitaminB12: 0, folateDfe: 19 },
    servings: [ { label: "1 medium (61 g)", grams: 61 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-168483", name: "Sweet potato, baked", fdcId: 168483, source: "usda", qualifier: "in skin",
    per100g: { energy: 90, protein: 2.01, fiber: 3.3, calcium: 38, iron: 0.69, magnesium: 27, vitaminC: 19.6, vitaminD: 0, vitaminB12: 0, folateDfe: 6 },
    servings: [ { label: "1 medium (114 g)", grams: 114 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170093", name: "Potato, baked with skin", fdcId: 170093, source: "usda",
    per100g: { energy: 93, protein: 2.5, fiber: 2.2, calcium: 15, iron: 1.08, magnesium: 28, vitaminC: 9.6, vitaminD: 0, vitaminB12: 0, folateDfe: 28 },
    servings: [ { label: "1 medium (173 g)", grams: 173 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170567", name: "Almonds", fdcId: 170567, source: "usda", qualifier: "raw",
    per100g: { energy: 579, protein: 21.15, fiber: 12.5, calcium: 269, iron: 3.71, magnesium: 270, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 44 },
    servings: [ { label: "Handful (28 g)", grams: 28 }, { label: "100 g", grams: 100 } ],
    tags: ["treeNuts"],
  },
  {
    id: "usda-172470", name: "Peanut butter, smooth", fdcId: 172470, source: "usda", qualifier: "without salt",
    per100g: { energy: 598, protein: 22.21, fiber: 5, calcium: 49, iron: 1.74, magnesium: 168, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 87 },
    servings: [ { label: "2 tbsp (32 g)", grams: 32 }, { label: "100 g", grams: 100 } ],
    tags: ["peanuts"],
  },
  {
    id: "usda-172688", name: "Whole-wheat bread", fdcId: 172688, source: "usda", qualifier: "commercially prepared",
    per100g: { energy: 252, protein: 12.45, fiber: 6, calcium: 161, iron: 2.47, magnesium: 75, vitaminC: 0, vitaminD: 0, vitaminB12: 0, folateDfe: 42 },
    servings: [ { label: "1 slice (43 g)", grams: 43 }, { label: "100 g", grams: 100 } ],
    tags: ["gluten"],
  },
  {
    id: "usda-172475", name: "Tofu, firm", fdcId: 172475, source: "usda", qualifier: "calcium sulfate",
    per100g: { energy: 144, protein: 17.27, fiber: 2.3, calcium: 683, iron: 2.66, magnesium: 58, vitaminC: 0.2, vitaminD: 0, vitaminB12: 0, folateDfe: 29 },
    servings: [ { label: "Serving (126 g)", grams: 126 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-170562", name: "Sunflower seed kernels", fdcId: 170562, source: "usda", qualifier: "dried",
    per100g: { energy: 584, protein: 20.78, fiber: 8.6, calcium: 78, iron: 5.25, magnesium: 325, vitaminC: 1.4, vitaminD: 0, vitaminB12: 0, folateDfe: 227 },
    servings: [ { label: "Handful (28 g)", grams: 28 }, { label: "100 g", grams: 100 } ],
  },
  {
    id: "usda-171705", name: "Avocado, raw", fdcId: 171705, source: "usda",
    per100g: { energy: 160, protein: 2, fiber: 6.7, calcium: 12, iron: 0.55, magnesium: 29, vitaminC: 10, vitaminD: 0, vitaminB12: 0, folateDfe: 81 },
    servings: [ { label: "Half (100 g)", grams: 100 }, { label: "100 g", grams: 100 } ],
  },
];

export const FOOD_MAP: Record<string, Food> = Object.fromEntries(FOODS.map((f) => [f.id, f]));
