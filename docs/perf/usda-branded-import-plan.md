# USDA Branded Foods bulk import into usda_barcode_cache (plan only)

Status: **superseded by what was done on 2026-12-12.** The first hosted import ran with the compact row shape ("shape B") under Fin's approval: 420,575 rows, database 418.3 MB, details in `docs/perf/usda-cache-refresh-plan.md` and `docs/perf/usda-edge-proxy.md`. The text below is the original plan and its estimates, kept for the record.
Data involved: public USDA FoodData Central product data. No health or user data is involved.

## Summary

- Goal: pre-load USDA Branded Foods items that carry a GTIN/UPC into `public.usda_barcode_cache`, so barcode lookups hit the database and skip the FDC API.
- Latest release found: October 2026 (CSV zip 432 MB, 3 GB unzipped; JSON zip 187 MB, 3 GB unzipped). Source: download page, fetched.
- Record count: not verified. The only count found is "over 449,000" from a 2024 USDA one-pager (search snippet). No larger figure was found in any source.
- Estimated table size: about 0.5 to 1.0 GB including the PK index (unverified estimate). Does not fit the Free 500 MB limit. Fits Pro (8 GB included).
- Recommendation: GO for a Pro project, as a one-off local-driven import with a rehearsal on a scratch database first. NO-GO on Free.

## Source facts

| Item | Value | Status |
|---|---|---|
| Latest Branded Foods release | October 2026 (file dated 2026-10-29) | Verified from download page |
| CSV zip / unzipped | 432 MB / 3 GB | Verified from download page |
| JSON zip / unzipped | 187 MB / 3 GB | Verified from download page |
| Update cadence | Files updated only in April and October | Verified (GBFPD documentation page) |
| Branded product count | 449,000+ (2024 one-pager) | Search snippet only, not fetched; may be stale |
| Products with gtin_upc | Not found | Unverified |
| CSV file layout and join keys | Not found on fetched pages | Unverified (see below) |
| License | Public domain, CC0 1.0; credit FDC requested | Verified (API guide page) |
| API key rate limit | 1,000 requests per hour per IP (standard key) | Verified (API guide page) |
| API DEMO_KEY limit | 30 per hour, 50 per day per IP | Verified (API guide page) |
| Supabase Free database | 500 MB per project | Verified (Supabase pricing page) |
| Supabase Pro disk | 8 GB included per project, then $0.125 per GB per month | Verified (pricing and disk-size pages) |
| Supabase io2 disk | Pro includes 0 GB on io2, $0.195 per GB per month | Verified (disk-size page), not used here |

Plan-level status cannot be checked from here. Confirm the project's plan and current disk usage in the Supabase dashboard (Project settings, Usage) before running anything.

## File layout (to verify)

The fetched pages did not list the CSV columns. The layout below is from prior knowledge of the FDC schema and must be checked against the data dictionary inside the downloaded zip.

- `food.csv`: fdc_id, data_type, description, publication_date. Unverified.
- `branded_food.csv`: fdc_id, brand_owner, brand_name, gtin_upc, ingredients, serving_size, serving_size_unit, household_serving_fulltext. Unverified.
- `food_nutrient.csv`: fdc_id, nutrient_id, amount. Unverified. Largest file; expected to dominate the join.
- `nutrient.csv`: id, nutrient_nbr, name, unit_name. Unverified. Maps our FDC_NUTRIENT_NUMBER_MAP keys (for example 203, 208, 301) to nutrient_id.
- `food_portion.csv`: fdc_id, seq_num, amount, gram_weight, portion_description. Unverified. Feeds foodMeasures.

Join path: branded_food (gtin_upc, fdc_id) → food (description, publication_date) → food_nutrient (all label nutrients, keyed by nutrient number) via nutrient → food_portion for measures.

## Table and item shape

Fixed by the lead, not redesigned here:

- `gtin text primary key`, 14-digit zero-padded, check `^[0-9]{14}$`
- `foods jsonb` (array of slim items; null when not_found)
- `source text`, `not_found boolean`, `fetched_at timestamptz`, `expires_at timestamptz not null`

Bulk marker: `source = 'usda-bulk'` for imported rows (the lazy path keeps `'usda'`). The migration `202612120001_usda_barcode_cache.sql` already allows both values in its `source` check.

Item shape: the same slim item the function caches (`fdcId`, `description`, `dataType`, `brandName`, `brandOwner`, `ingredients`, `gtinUpc`, `publishedDate`, `servingSize`, `servingSizeUnit`, `householdServingFullText`, `foodNutrients[{nutrientNumber,value,unitName}]`, `foodMeasures[{disseminationText,gramWeight}]`). It keeps every nutrient FDC lists for the product, not only the ~34 the app tracks, so a later app release that tracks one more nutrient needs no re-import. Branded items only carry label nutrients (roughly 10 to 25 per item), so the size estimate below still holds, but it is unverified.

## Size estimate (unverified estimate)

Assumptions: 400k to 450k distinct GTINs (unverified; roughly one row per GTIN after aggregation). Slim item 1.2 to 2 KB per GTIN as stored (jsonb, TOAST-compressed where over about 2 KB). Row overhead plus the four scalar columns about 0.1 KB.

| Scenario | Rows | Heap per row | Heap total | PK index (text 14 chars) | Total |
|---|---|---|---|---|---|
| Low | 400k | 1.2 KB | about 0.48 GB | about 0.02 GB | about 0.5 GB |
| Central | 430k | 1.5 KB | about 0.65 GB | about 0.02 GB | about 0.7 GB |
| High | 450k | 2.0 KB | about 0.9 GB | about 0.03 GB | about 1.0 GB |

Fit:
- Free (500 MB per project, includes all other tables): does not fit in the low case or any other case.
- Pro (8 GB included): fits with plenty of room, including a temporary staging table during load.

Headroom: budget roughly 2x the final size during load if a staging table is used. Pro still fits.

## Load method

Preferred path: build the slim rows locally, then push them.

1. Download the October 2026 CSV zip to a local folder that is not in the repo. Unzip into its own empty directory.
2. Load the CSVs into a scratch local Postgres with COPY (not Supabase). Joins over food_nutrient are too heavy to stream in Node.
3. Build one row per GTIN with SQL: aggregate fdcIds into an array, keep the newest by publication_date, and produce the slim JSON.
4. Export to a local NDJSON or CSV file.
5. Push to Supabase with batched upserts of about 1,000 rows: `INSERT ... ON CONFLICT (gtin) DO UPDATE SET foods=EXCLUDED.foods, source=EXCLUDED.source, fetched_at=EXCLUDED.fetched_at, expires_at=EXCLUDED.expires_at, not_found=false`. Or COPY into a staging table, then one `INSERT ... SELECT ... ON CONFLICT`.

Idempotency: upsert keyed on gtin. Re-running yields the same rows. Same GTIN across several fdcIds becomes one array, newest first.

Expected run time (unverified estimate):
- Local COPY of about 3 GB CSV: 10 to 20 minutes.
- Local join and aggregation: 15 to 40 minutes.
- Remote push of about 450k rows in batches of 1,000 (about 450 batches): 15 to 45 minutes depending on network.
- Total: roughly one to two hours, mostly unattended.

The FDC API is not used. The bulk path does not consume the 1,000 per hour API quota.

## Expiry and refresh

- Set `fetched_at` to the release date (2026-10-29 for the current file) and `expires_at = fetched_at + 365 days`. The lookup must treat expired rows as a miss and fall back to the API. Alternatively use a far-future value, but then nothing triggers a refresh. The one-year choice is a proposal.
- Refresh: USDA updates the bulk files only in April and October. Re-run the same pipeline in each cycle; the upsert replaces rows in place.
- Lazy-cached rows (`source='usda'`) that are also in the bulk set get overwritten. This is intended.

## Rollback

- `DELETE FROM public.usda_barcode_cache WHERE source = 'usda-bulk';` removes all bulk rows only.
- Lazy rows that were overwritten are not restored. They are a cache, so they refill on demand.
- Take a `pg_dump` of the table before the first real run (the table is only a cache, so this is a convenience, not a safeguard).

## RLS and secrets

- The import needs write access. Use the service role key or the direct database connection string, supplied as an environment variable in the shell at run time (never committed, never in the repo, never in a log).
- Keep RLS enabled on the table. The table has a public read-only policy for unexpired rows and no write policies; the import bypasses RLS through the service role or the database owner connection, which is the intended behaviour.
- Do not print the connection string or key in the script output. Redact any error output that echoes it.

## Where to run

- Local machine, using a Node or psql script kept outside the repo (for example in the scratchpad folder). Pass the connection string through an environment variable.
- Not from a CI job unless the secret is stored in the CI secret store.

## Go / no-go

- GO for a Pro project: fits with headroom, one-off load of about 1 to 2 hours, rollback path is clear.
- NO-GO for Free: the table alone will exceed 500 MB.
- NO-GO until the GTIN count and CSV layout are verified against the downloaded files. The plan rests on unverified numbers.
- Smaller alternative if Free must be used: import only GTINs that appear in the app's popularity list, or only the nutrients the app displays, or keep lazy caching. Any of these needs a new size estimate.

## Verify before running

1. Confirm the Supabase plan and current database size in the dashboard (Project settings, Usage).
2. Download the October 2026 CSV zip and read its data dictionary. Confirm the file names and columns listed under File layout.
3. Count distinct gtin_upc values with 14 digits after zero-padding. Replace the 400k to 450k assumption with the real number.
4. Measure the slim item size on a sample of 1,000 GTINs. Replace the 1.2 to 2 KB assumption.
5. Test the whole pipeline on a scratch Supabase branch or a local Postgres with the same schema.
6. Run each `gtin_upc` through the same rules as the function (`normalizeCode` in `supabase/functions/usda-barcode/logic.ts`): digits only, 8/12/13/14 long, valid GS1 check digit, zero padded to 14. Count and skip the rows that fail (some FDC values lose leading zeros or have bad check digits).
7. Confirm the expires_at policy with the lead before the first real run.
8. Take a backup or confirm point-in-time recovery is available.
9. Confirm the lookup path treats expired rows as misses.

## Sources

- FoodData Central download datasets: http://fdc.nal.usda.gov/download-datasets/ (fetched; the https URL redirects here). Current Branded Foods release, sizes.
- FoodData Central GBFPD documentation: http://fdc.nal.usda.gov/GBFPD_Documentation/ (fetched). Update cadence (April and October), CSV and JSON formats.
- FoodData Central API guide: http://fdc.nal.usda.gov/api-guide/ (fetched). Rate limits, CC0 license.
- FoodData Central data documentation: http://fdc.nal.usda.gov/data-documentation/ (fetched; no CSV layout on the page).
- USDA GBFPD one-pager, August 2026: https://fdc.nal.usda.gov/docs/USDA_GBFPD_1-Pager_v6_August2026.pdf (fetched; binary PDF, no readable text).
- USDA GBFPD one-pager, 2024: https://fdc.Nal.Usda.Gov/docs/USDA%20GBFPD%201-Pager%202024.pdf (search snippet only; source of the 449,000 figure).
- JIFSAN webinar deck: https://www.jifsan.umd.edu/files/pdf/USDA%20GBFPD%20JIFSAN%20Webinar.pdf (search snippet only; older figure of 368,000).
- Supabase disk size: https://supabase.com/docs/guides/platform/manage-your-usage/disk-size (fetched).
- Supabase pricing: https://supabase.com/pricing (fetched).
- Repo: src/lib/onlineFoodSearch.ts, FDC_NUTRIENT_NUMBER_MAP (read-only, 34 entries).
