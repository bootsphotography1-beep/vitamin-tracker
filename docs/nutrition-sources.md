# Nutrition data provenance

The offline catalog uses **USDA FoodData Central**. It has three layers:

| Layer | Records | Release | Where it lives |
| --- | ---: | --- | --- |
| Curated picks | 30 | SR Legacy (28) + Foundation Foods (2) | [src/data/foods.ts](../src/data/foods.ts), [src/data/foundationFoods.ts](../src/data/foundationFoods.ts) |
| Verified branded labels | 2 | Branded (FDC API) | [src/data/brandedFoods.ts](../src/data/brandedFoods.ts) |
| Expanded coverage | 8,187 | SR Legacy (7,765) + Foundation Foods (422) | [src/data/srLegacyCatalog.ts](../src/data/srLegacyCatalog.ts), [src/data/foundationCatalog.ts](../src/data/foundationCatalog.ts) |

The curated picks stay a separate list. The recommendation engine walks
`FOODS` only, so a bigger catalog never changes a recommendation. The
expanded records are joined to the curated ones by
[src/data/catalog.ts](../src/data/catalog.ts), which is also what the food
resolver reads, so a food picked from the expanded coverage still resolves
after it is logged, after a relaunch and when the same meal is logged again.

## Source

- **Download:** `FoodData_Central_sr_legacy_food_csv_2018-04.zip` (6,074,592
  bytes, SHA-256 `b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0`),
  the official SR Legacy CSV release from <https://fdc.nal.usda.gov/download-datasets/>
- **Download:** `FoodData_Central_foundation_food_json_2026-10-29.zip`
  (SHA-256 `dd414cc9f1a1…`), the official Foundation Foods JSON release.
- **API:** `https://api.nal.usda.gov/fdc/v1/food/{id}` with the public
  `DEMO_KEY`, used for the two branded label records.
- **Import:** [scripts/import-offline-food-catalog.mjs](../scripts/import-offline-food-catalog.mjs)
  reads the archives, joins them to the 34-nutrient registry and writes the
  three generated files. It is deterministic: the same archives always produce
  the same output. Run it with `--cache <dir>` to reuse downloads and
  `--offline` to refuse any download that is not already cached.

```sh
node scripts/import-offline-food-catalog.mjs
```

No API key is stored in the repo, no server is deployed, and nothing is
scraped from another food service.

## Nutrient mapping

Per-100 g values are stored in the source unit. Portion scaling is linear,
and an unreported value stays unknown. The [34-field registry](../src/data/nutrients.ts)
lists the complete source row numbers, names and units for macros, vitamins,
minerals and choline. Vitamin A uses RAE, folate uses DFE, and niacin
uses preformed niacin. An explicit source zero remains zero.

The join is exact, one registry nutrient to one USDA nutrient row:

| Registry nutrient | USDA nutrient number | Notes |
| --- | ---: | --- |
| Energy | 208 (SR Legacy) | Foundation records report 208, else 957 (Atwater general) |
| Vitamin A | 320 (RAE) | never the IU row (318) |
| Vitamin D | 328 (D2 + D3, mcg) | never the IU row (324) |
| Folate | 435 (Folate, DFE) | never "Folate, total" (417) |
| Niacin | 406 | preformed niacin, never niacin equivalents |

Two consequences are deliberate and visible in the app:

- **SR Legacy reports no biotin, iodine, chloride, molybdenum or chromium**
  for any food, so those stay unknown for the SR Legacy records. The
  Foundation Foods release reports biotin, iodine and molybdenum, so those
  three are known for the Foundation records.
- **The Foundation Foods release reports "Folate, total" (417), not "Folate,
  DFE" (435).** The registry only carries DFE, so folate stays unknown for
  every Foundation record. No other folate form is substituted.

## Verified branded labels

Both records were read from the official API endpoint on 2026-11-19 and are
kept exactly as it reports them.

| Food | FDC ID | Brand | Energy | Source nutrients reported |
| --- | ---: | --- | ---: | --- |
| Ground beef · 96% lean / 4% fat | [2378255](https://fdc.nal.usda.gov/food-details/2378255/nutrients) | Signature Farms (Safeway, Inc.) | 133 kcal / 100 g | energy, protein, total fat, carbohydrate, fibre, calcium, iron, sodium |
| Ground beef · 96% lean / 4% fat | [2618266](https://fdc.nal.usda.gov/food-details/2618266/nutrients) | IBP (Ibp, Inc.) | 125 kcal / 100 g | energy, protein, total fat, carbohydrate, fibre, vitamin A, vitamin C, calcium, iron, sodium |

The two records are separate entries: same product, different label, different
brand, different energy. Everything the record does not report stays unknown.
In particular both records report vitamin D in **IU** (nutrient 324), not in the
registry's **mcg** row (328), so vitamin D stays unknown for them. The
verbatim USDA description (`96% LEAN/4% FAT GROUND BEEF`), the brand owner,
the ingredients and the barcode are kept on the record.

## Catalogue (30 curated foods, exact FDC IDs)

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
| Soy milk, unsweetened, plain, shelf stable | 1999630 | 100 g |
| Cottage cheese, full fat, large or small curd | 2346384 | 110 g |

Each USDA food's detail page:
`https://fdc.nal.usda.gov/food-details/{fdcId}/nutrients`
(also generated at runtime in `src/lib/format.ts` as `sourceUrl`).

Every curated value was re-checked against the same SR Legacy release after
the expansion: the curated amount and the generated amount for the same FDC
id and nutrient are identical, including the reported zeros and the absent
vitamin D row for light tuna. `tests/food-search.test.ts` keeps that check.

## Expanded coverage

The generated files hold one line per food:

```
fdcId|description|tags|portionLabel=grams;...|v1,v2,...,v34
```

The value columns follow the 34-nutrient registry order. An empty cell means
the source has **no row** for that nutrient: unknown, never zero. A cell
reading `0` is an explicit source zero. The name is the verbatim USDA
description, so raw, cooked, canned and branded forms stay distinct records
("Beef, ground, 90% lean meat / 10% fat, raw" and
"Beef, ground, 90% lean meat / 10% fat, patty, cooked, broiled" are two
records with two sets of values). The source household portions are kept as
the servings, with "100 g" added by the app.

SR Legacy has **no** 96% lean ground beef: its ground beef records run at
70, 75, 80, 85, 90, 93, 95 and 97% lean. The two verified branded labels
above are therefore the only exact 96% lean records in the catalogue, and
they are shown as two separate results.

## Search behaviour

[src/lib/search.ts](../src/lib/search.ts) is the one search implementation:

- Case, punctuation and word order do not matter. Every word of the query
  has to be in the food; a longer food word that starts with the searched
  word counts too ("oat" finds "Oatmeal").
- A lean/fat ratio is normalized. `96 lean ground beef`,
  `ground beef 96% lean`, `lean 96` and `96/4 ground beef` all read as the
  same request, and the exact 96% lean records come first, ahead of the 95%
  and 97% records that follow.
- A number that only states the ratio is a hint, not a word the food has to
  repeat, so the nearby ratios are still found, just later.
- The source line under each result names the release and the brand:
  "Signature Farms · USDA branded label", "IBP · USDA branded label",
  "USDA · SR Legacy", "USDA · Foundation Foods", "Your label · per serving".
- The screen renders at most 50 rows and says how many matches it did not
  show. An unsupported search shows the empty state and the way to enter the
  label from a package.

## Tags (allergen / preference claims)

Tags exist **only** where the food's identity makes the claim unambiguous.
In the curated list (`src/data/foods.ts`): dairy (yogurt/milk/cheddar), eggs
(egg), meat (chicken, internal filter tag, never shown in the UI), fish
(tuna), peanuts (peanut butter), tree nuts (almonds), gluten (whole-wheat
bread). Oats carry **no** gluten tag (no cross-contamination claim); sunflower
seeds carry **no** tree-nut tag. Absent tags never imply a negative claim in
the UI.

The import script writes a tag for an expanded record only when the USDA
food category or the description makes the claim unambiguous: the meat
categories (beef, poultry, pork, lamb/veal/game, sausages) carry `meat`,
"Finfish and Shellfish Products" carries `fish`, "Dairy and Egg Products"
carries `dairy` (or `eggs` when the description starts with "Egg"), a
description that names peanuts carries `peanuts`, one that names a tree nut
carries `treeNuts`, and a description that names whole wheat or wheat flour
carries `gluten`. Everything else carries no tag.

## Custom foods

User-entered label foods are stored per-serving with blank fields as `null`
(unknown). They are scaled to 100 g-equivalents at runtime
([customToFood](../src/lib/foods.ts)) and are labelled "Nutrition label · entered by you".

## Cost of the expanded catalog

The full SR Legacy release with all 34 registry nutrients is 8,187 records
and about 1.6 MB of generated source. That lands in the app bundle: the
production build is about 2.0 MB of JavaScript (about 670 kB gzipped). The
data is one generated file per release, so narrowing it later is a change to
the selection rule in the import script and a re-run of it, not a rewrite of
the app.

## General references

Mike shows [FDA label Daily Values](https://www.ecfr.gov/current/title-21/chapter-I/subchapter-B/part-101/subpart-A/section-101.9) by default. An optional local profile can select an adult Dietary Reference Intake table for ages 19–30, 31–50, 51–70, or 71 and older. The [RDA and AI table](../src/data/driTables.ts) links to Health Canada and NIH sources for each nutrient. Sodium uses the 1,500 mg AI. The same source lists a separate 2,300 mg chronic disease risk reduction level.

The [reference API](../src/lib/nutrientReference.ts) keeps units and applicability explicit. Percentages are unavailable when reported niacin uses a different basis from the niacin equivalent reference, or when total carbohydrates are compared with the RDA for digestible carbohydrates.
