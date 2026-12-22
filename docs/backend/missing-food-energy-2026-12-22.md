# Mike food energy audit · December 22, 2026

## Why Kirkland coconut water showed a dash

The [Open Food Facts product](https://world.openfoodfacts.org/product/0096619053988) for GTIN-14 `00096619053988` reported 5,000 kcal and 66.98 kJ per 100 g. The former exceeds Mike's 1,000 kcal ceiling. The barcode mapper previously selected kcal with `??` before applying that ceiling. A present, invalid kcal field prevented the kJ conversion. The subsequent range check discarded the chosen value. The cache and the 330 g diary snapshot had identical nutrients, including 3.94 g carbs, 0 g protein, 0 g fat, 0 g fibre and no energy or kJ. The bulk importer also admitted supplements with incomplete macros and a positive micronutrient.

On-device barcode resolution and custom food conversion preserved that gap. `scaleFood` left energy null and `computeTotals` returned a null sum when no food supplied energy. This fed the Today row, meal subtotal, header and portion screen. A separate condition in the phone portion screen excluded the entire nutrition section when editing a logged item.

## Calculation and rendering

- Use reported kcal, including zero. Check OFF values before choosing a field. Use usable kJ divided by 4.184, including serving-based energy when there is a known metric size. Reject grossly inconsistent kJ accompanying corrupt kcal.
- When energy is unavailable, use 4 kcal/g for protein and digestible carbohydrate and 9 kcal/g for fat. Mike's total carbohydrate basis includes fibre. Subtract reported fibre and polyols once and clamp available carbs at zero. Keep unknowns for fibre-only or polyol-only products, unresolved sweeteners and inconsistent masses over 110 g per 100 g. A fully reported zero macro panel can give zero. A partly reported panel with positive grams yields an estimate from those grams and can understate the actual total.
- The phone, OFF API, bulk loader, search, verification providers, USDA compact cache and local barcode/custom food paths use these rules. No network call is required to display an older entry. A legacy copy with only the macros yields 15.76 kcal/100 g, or **52 kcal** at 330 g. A fresh lookup or repaired record with the OFF kJ yields 16.008604 kcal/100 g, or **53 kcal** at 330 g. A remote repair does not flush existing local copies.
- Edit entry uses the logging screen's vitamin, mineral, electrolyte and full nutrition sections. The edit disclosures start expanded and remember their state separately. Serving amount, unit, meal, time and Save stay in the footer. Delete follows the facts. All displayed strings already existed in the nine translations.

## Read-only production inventory

Supabase project `lunogrxfxqgvblyarchc`. The production audit used SELECTs only. Counts are a point-in-time snapshot.

| Table | Rows | Missing energy | Positive macros with missing energy |
| --- | ---: | ---: | ---: |
| off_barcode_cache | 561,004 | 484 | 80 |
| diary_entries, active | 115 | 1 | 1 |
| diary_entries, deleted | 39 | 0 | 0 |
| custom_foods, including 6 deleted | 11 | 0 | 0 |
| barcode_label_submissions | 2 | 0 | 0 |
| custom_food_verifications | 3 | 0 | 0 |
| shared_foods and verified_barcode_foods | 0 | 0 | 0 |

Nine custom foods lack the newer JSON map but have legacy column energy. The catalogue, nutrient, import staging and diary totals tables were empty. There was no deployed USDA barcode cache. Of the 484 missing OFF values, 391 have no macros, 13 have only partial zeros and 80 have positive grams. The 80 comprise 79 bulk supplements plus Kirkland. None retained kJ.

## Proposed repairs

[Manual SQL](../../scripts/backfill-missing-food-energy-2026-12-22.sql) pins all 80 GTINs and their macro inputs. The projection was run against production as a SELECT. All 80 public products were checked against the OFF API on December 22 (Open Food Facts, ODbL 1.0). Sixteen had usable kJ. Three other in-range kJ fields contradicted the reported macros. Daily Fiber+ implied 454 kcal with just 6 g carbs and 7.6 g fibre. GTINs `05099811016244` and `09007776001836` implied 85 kcal for 3.64 g carbs and 89 kcal for 83 g protein respectively. The latter two use their macro estimates.

| Basis | Matched | Proposed updates |
| --- | ---: | ---: |
| Verified OFF kJ | 16 | 16 |
| Complete macro estimates | 22 | 22 |
| Partial macro estimates | 37 | 37 |
| Fibre only | 1 | 0 |
| Inconsistent mass | 4 | 0 |
| **OFF total** | **80** | **75** |
| **Separately gated diary snapshot** | **1** | **1** |

| Sample | Before | Projected after |
| --- | --- | --- |
| Kirkland organic coconut water | Missing | 16.008604 kcal/100 g |
| Kirkland diary, 330 g | Missing | 52.83 kcal, displayed as 53 |
| Evaporated milk vitamin D added | Missing | 126.71 kcal/100 g |
| Protein shake, GTIN `00033332022488` | Missing | 151.5 kcal/100 g from reported protein and fat |
| Daily Fiber+ | Missing | Unchanged, review required |

The other four review GTINs are `00000010609255`, `00000059898542`, `04260718290643` and `00860001355901`. The remaining 404 OFF rows without positive macros stay unknown. The script preserves fetched/expiry timestamps, product identity and all unrelated nutrients.

## Explicit zeros and historical data

There are 11,246 explicit OFF zeros. Of those, 1,018 have positive macros and 573 reach 5 kcal/100 g with unadjusted 4/4/9. Among the 573, 147 are fibre-only and 21 fall below 5 kcal using 2 kcal/g of fibre. These groups can overlap. The cache contains no residual kJ or sugar-alcohol fields in this group. Preserve every explicit zero. The query below identifies the 573 for source-label review. It does not establish that any declared zero is wrong. The external product recheck covered the 80 missing-energy records only.

```sql
with zeros as (
  select gtin, product->>'name' as name, product->'per100g' as n
  from public.off_barcode_cache
  where product #> '{per100g,energy}' = '0'::jsonb
)
select gtin, name, n, 'https://world.openfoodfacts.org/product/' || gtin as source
from zeros
where 4 * (coalesce((n->>'protein')::numeric,0) + coalesce((n->>'carbohydrates')::numeric,0))
    + 9 * coalesce((n->>'totalFat')::numeric,0) >= 5
order by gtin;
```

Five active diary entries explicitly report zero and none have positive macros. Four active and one deleted historical coconut water snapshots have 5,000 kcal/100 g with 1–2 g weights. One other active record reports 13,000 kcal/100 g and 1,400 g fat/100 g at 0.5 g. The intended serving sizes cannot be inferred safely. These records are outside the missing-energy SQL.

## Execution and safeguards

1. Run only the marked SELECT and the diary count SELECT for a production preview. Recheck any changed inputs before approval.
2. Both write switches default to false. Only after approval, run the complete script in one owner session with the approved switch set to true. The cache and diary switches are independent. The cache update compares the current nutrient JSON with the preview and excludes every non-null energy value.
3. The optional diary step takes a writer lock, verifies the expected trigger state, temporarily disables only `diary_entries_immutable_snapshot`, checks the 330 g food and nutrient fingerprint, advances the sync version and timestamp, and restores the trigger inside the transaction. The ownership validator stays enabled. More than one match aborts the transaction. Roll back on error.
4. Re-run the SELECTs. Expect only the five review rows and zero eligible diary snapshots if both repairs were approved and applied.

Both switch settings and a second apply were exercised only in local PostgreSQL via PGlite, using the 484 de-identified missing OFF nutrient maps, the matching diary map, additional controls and the repository's trigger definitions. The second apply changed no values or versions. A normal snapshot edit still failed and explicit zero remained zero. No live repair or deployment has occurred.
