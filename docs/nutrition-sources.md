# Nutrition data provenance

The offline catalog uses **USDA FoodData Central**. The 28 original foods use
SR Legacy records. Two additional foods use their own Foundation Foods records.

## Source

- **Download:** `FoodData_Central_sr_legacy_food_csv_2018-04.zip` (12.3 MB),
  the official SR Legacy CSV release from <https://fdc.nal.usda.gov/download-datasets/>
- **Extraction:** filter `food_nutrient.csv` to the bundled FDC IDs and join its
  `nutrient_id` to `nutrient.csv`. Keep the per-100 g amount in the source unit.
  The [original extraction](verification/usda-sr-legacy-extract.json) records
  the ten fields shipped before M1. All 280 original values were rechecked
  against the same release during the expansion.
- **FDC API was rate-capped (HTTP 429) during this session**, so the offline CSV
  was used for every food. Per-food detail pages are linked below.

## Nutrient mapping

Per-100 g values are stored in the source unit. Portion scaling is linear,
and an unreported value stays unknown. The [34-field registry](../src/data/nutrients.ts)
lists the complete source row numbers, names and units for macros, vitamins,
minerals and choline. The 28 original records lack amounts for biotin, iodine,
chloride, molybdenum and chromium. Vitamin A uses RAE, folate uses DFE, and niacin
uses preformed niacin. An explicit source zero remains zero.

Daily Nutrients includes an [education entry](../src/data/micronutrientEducation.ts) for every vitamin, mineral, and choline. Each detail page lists how many logged foods report an amount.

## Foundation Foods additions

The October 29, 2026 Foundation Foods JSON has 424 records and shares no exact FDC IDs with the 28 original foods. The app includes two separate records from that release. Their data adds biotin, iodine, and molybdenum coverage when those foods are logged. The Foundation release has no amounts for chloride or chromium. [USDA Foundation Foods JSON](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip)

| Food | Biotin per 100 g | Iodine per 100 g | Molybdenum per 100 g |
| --- | --- | --- | --- |
| [Soy milk, unsweetened, plain, shelf stable](https://fdc.nal.usda.gov/food-details/1999630/nutrients) | 3.34 mcg | 0 mcg | 58.4 mcg |
| [Cottage cheese, full fat, large or small curd](https://fdc.nal.usda.gov/food-details/2346384/nutrients) | 2.28 mcg | 45.7 mcg | Unreported |

Foundation amounts use the published per-100 g values, including energy from USDA nutrient 957. [Imported records](../src/data/foundationFoods.ts)

## Catalogue (28 foods, exact FDC IDs)

Per-serving amounts come from the source household servings where defined.

| Food (app name) | FDC ID | Serving |
| --- | --- | --- |
| Rolled oats, dry | 173904 | 40 g |
| Oatmeal, cooked with water | 173905 | 234 g |
| Oat bran, raw | 168872 | 31 g |
| Brown rice, cooked | 169704 | 195 g |
| Lentils, cooked | 172421 | 99 g |
| Black beans, cooked | 173735 | — |
| Chickpeas, cooked | 173757 | — |
| Plain yogurt (low-fat) | 170886 | 170 g |
| Milk, low-fat 1% | 170872 | 245 g |
| Cheddar cheese | 173414 | 28 g |
| Egg, hard-boiled | 173424 | 50 g |
| Chicken breast, roasted | 171477 | 85 g |
| Light tuna, canned in water | 171986 | 85 g (vitamin D not reported → unknown) |
| Banana | 173944 | 118 g (1 medium) |
| Apple, with skin | 171688 | 182 g (1 medium) |
| Orange | 169097 | 131 g (1 medium) |
| Strawberries, raw | 167762 | 144 g |
| Broccoli, cooked | 169967 | 91 g |
| Spinach, raw | 168462 | 30 g |
| Carrots, raw | 170393 | 128 g |
| Sweet potato, baked | 168483 | 200 g |
| Potato, baked with skin | 170093 | 173 g |
| Almonds | 170567 | 28 g |
| Peanut butter, smooth | 172470 | 32 g |
| Whole-wheat bread | 172688 | 28 g (1 slice) |
| Tofu, firm (calcium sulfate) | 172475 | 126 g |
| Sunflower seed kernels | 170562 | 28 g |
| Avocado, raw | 171705 | 150 g |

Each USDA food's detail page:
`https://fdc.nal.usda.gov/food-details/{fdcId}/nutrients`
(also generated at runtime in `src/lib/format.ts` as `sourceUrl`).

## Tags (allergen / preference claims)

Tags exist **only** where the food's identity makes the claim unambiguous
(`src/data/foods.ts`): dairy (yogurt/milk/cheddar), eggs (egg), meat (chicken,
internal filter tag, never shown in the UI), fish (tuna), peanuts (peanut
butter), tree nuts (almonds), gluten (whole-wheat bread). Oats carry **no**
gluten tag (no cross-contamination claim); sunflower seeds carry **no**
tree-nut tag. Absent tags never imply a negative claim in the UI.

## Custom foods

User-entered label foods are stored per-serving with blank fields as `null`
(unknown). They are scaled to 100 g-equivalents at runtime
([customToFood](../src/lib/foods.ts)) and are labelled "Nutrition label · entered by you".

## General references

Mike shows [FDA label Daily Values](https://www.ecfr.gov/current/title-21/chapter-I/subchapter-B/part-101/subpart-A/section-101.9) by default. An optional local profile can select an adult Dietary Reference Intake table for ages 19–30, 31–50, 51–70, or 71 and older. The [RDA and AI table](../src/data/driTables.ts) links to Health Canada and NIH sources for each nutrient. Sodium uses the 1,500 mg AI. The same source lists a separate 2,300 mg chronic disease risk reduction level.

The [reference API](../src/lib/nutrientReference.ts) keeps units and applicability explicit. Percentages are unavailable when reported niacin uses a different basis from the niacin equivalent reference, or when total carbohydrates are compared with the RDA for digestible carbohydrates.
