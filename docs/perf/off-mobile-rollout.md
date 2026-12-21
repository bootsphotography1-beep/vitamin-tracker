# Mike mobile product lookup and label rollout

Local verification on 2026-12-21 against origin/main ee15ca7. No production writes.

## What changed

- VisionKit in MikeBarcodePlugin.swift already preserves leading zeros, distinguishes EAN-8 and UPC-E, accepts 12 or 13 digits under EAN-13 and handles ITF-14. It checks GS1 mod 10 before dispatch. BarcodeDetector and ZXing on mobile web now request ITF too, restricted to 14 digits. An ambiguous typed eight-digit input still needs its format. UPC-E is expanded to UPC-A and checked before sending it to the function.
- No Canadian-specific UPC or check-digit error was reproduced. The old mobile path tried USDA through Supabase and OFF directly in parallel. Its hosted cache only held USDA and could negatively cache misses for a day. Direct OFF queried just the scanned spelling for most formats. It required a product name and macros, so a hollow row or vitamin-only panel could yield a miss. The old edge equality helper also accepted malformed 9–11 digit provider strings, which the client would reject. The new OFF path validates both ends at 8, 12, 13 or 14 digits. Canadian NPN licence numbers are not GTINs.
- The live product endpoint returned the same Eat Wholesome beans as 628110454447, 0628110454447 and 00628110454447. President's Choice maple syrup 060383082284 returned 0060383082284. The handler returned Great Value Seafood Sauce for 0627735256627. Five requests through the local handler with a PostgreSQL test cache made three public OFF reads. A separate API check for 0056600611078 returned a Canadian record missing even the product name. No tester-specific barcode or physical iPhone was available.
- Mobile first resolves personal foods and remembered non-USDA products. Verified community submissions retain their priority. Other product scans use POST /functions/v1/off-barcode with a string code and the app's existing publishable key. The edge checks one GTIN-14 key, then tries OFF spellings under a single timeout. Errors follow the existing miss flow. Only successful products are cached, for 30 days. The mobile session can remember a miss for two minutes and Retry bypasses it. The anonymous service never receives a diary or an image. A build without Supabase can still try the public OFF API.
- The desktop app retains the legacy providers. USDA generic text search, historical diary references and independent custom-food verification remain available. Mobile prefers OFF on duplicate packaged search hits. Matching foods are ordered by the active diary's log count before ordinary relevance, including prefixes. No personal ranking data enters the shared product cache.

## Labels and supplements

Mobile Add Food and package review share a **Label standard** picker. A scanned region takes priority, followed by the saved choice on this device, the device locale, then a time-zone estimate. Unrecognized settings fall back to US. **Use device region** clears the override. The same preference provides the OCR fallback when the printed panel is ambiguous. No location permission is requested.

US and Canada start per serving in kcal. UK/EU and Australia/NZ start per 100 g in kJ. Supplements start per serving. The person can change the column and energy unit independently. Changing a serving size while entering per 100 g preserves the printed column and recalculates the serving. If a populated draft lacks a serving weight, the column stays fixed until the weight is entered.

For iPhone QA, enter 1,255.2 kJ, 0.75 g salt, 50 g available carbs and 6 g fibre per 100 g under UK/EU. Set a 50 g serving and switch to Canada. Expect 150 kcal, 150 mg sodium, 28 g total carbs and 25 g net carbs. Reopen Add Food to verify the saved standard. Also check Reduce Motion and the transition from package review to **Edit all fields**.

The gateway label-scan Worker and the mike-chat label_ocr handler ask for printed regional evidence first. FDA and bilingual CFIA panels retain total carbohydrate. Canadian sugars use a 100 g DV. UK/EU and AU/NZ available carbohydrate gains known fibre once for internal storage. The label displays available carbohydrate again. EU salt in grams converts to sodium in mg by multiplying by 400. The app displays dual energy and per-100 g and serving columns for EU and AU/NZ. The app's existing convention approximates liquid millilitres as grams when density is unavailable. Multiple conflicting markets in OFF are left unspecified. These panels help review entries and do not certify regulatory compliance.

OFF normalized mass fields are in grams. Convert only once to Mike units. Per-serving-only amounts require a known serving size for a 100 g conversion. A count-only supplement with printed amounts opens an editable review and requires a weight to save as a food. No capsule weight is inferred from its count. US Supplement Facts, Canadian medicinal ingredients, UK/EU Food Supplement and AU/NZ panels are recognized. Inactive ingredients are excluded from doses. Vitamin D uses 40 IU per mcg. A/E IU without a reliable form are not converted for regional scans. Do not infer RAE or DFE from ambiguous source values. Mike tracks a fixed nutrient registry, not every possible active ingredient. No existing NIH DSLD provider was found. This release adds no separate supplement log or additional US-only lookup dependency.

## Data and licensing

Contains data from [Open Food Facts](https://world.openfoodfacts.org/data), available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Credit Open Food Facts and link the licence wherever the database is redistributed. Respect share-alike and access obligations for public derivative databases. Individual contents are under the Database Contents License. No product images are imported. Keep the OFF database separate from private diaries and other providers. Review [API identification, registration and quotas](https://openfoodfacts.github.io/openfoodfacts-server/api/) before production use. A per-isolate 15 product reads/minute guard cannot coordinate multiple isolates on one egress IP. Monitor 429s and add shared limiting if needed.

## Worldwide snapshot

The official [December 21 TSV export](https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz) was 1,575,842,367 compressed bytes. The streaming pass read 4,977,497 data lines, skipped 23 malformed lines, kept 3,299,869 eligible rows and merged 28 equivalent GTINs. Require a valid check digit, usable name, credible energy and macros or supplement micronutrients. Sort by quality flags, completeness, brand, serving data and nutrient coverage, then GTIN. Supplement identification uses category tags and product names. Counts are classifications, not verified registrations. Bulk rows omit ingredient text to save space. Live lookup includes it when available.

| Market group | Distinct products | Of which supplements |
| --- | ---: | ---: |
| US | 766,924 | 6,709 |
| Canada | 107,343 | 826 |
| UK and European markets | 2,080,295 | 16,498 |
| Australia and New Zealand | 75,813 | 507 |
| Other, ambiguous or unspecified | 269,466 | 2,106 |
| **Total** | **3,299,841** | **26,646** |

## Storage

The current production project was not linked on this machine. The [last hosted measurement](usda-cache-refresh-plan.md) was 418.3 MB on December 12 including a 403.8 MB USDA table at 420,580 rows. The reported current 417,997 rows alone cannot establish today's size, bloat or remaining quota. Check before scheduling a load.

```sql
select pg_database_size(current_database()) as db_bytes,
       pg_total_relation_size(to_regclass('public.usda_barcode_cache')) as legacy_bytes,
       pg_total_relation_size(to_regclass('public.off_barcode_cache')) as off_bytes;
```

Measured in an isolated PostgreSQL 17.12 database with the new JSONB schema, primary key and ranked insertion order. Sizes include indexes via pg_total_relation_size. The ranked CSV itself was 1,382,971,156 bytes. Hosted overhead, dead tuples, staging, WAL, other tables and future traffic will vary. Use decimal MB/GB for planning.

| Ranked rows | Table and primary key, bytes | Supplements |
| ---: | ---: | ---: |
| 25,000 | 27,246,592 | 103 |
| 50,000 | 50,356,224 | 238 |
| 450,000 | 373,563,392 | 8,915 |
| 500,000 | 407,789,568 | 9,675 |
| 525,000 | 426,385,408 | 9,709 |
| 550,000 | 444,055,552 | 10,046 |
| 600,000 | 486,359,040 | 10,474 |
| 3,299,841 | 1,996,259,328 | 26,646 |

- Free, 500 MB. Before a fresh size check the safe recommendation is zero preloaded rows. At the old 418.3 MB measurement, headroom was 81.7 MB. Up to 25,000 ranked products would leave about 54.5 MB. Use a 460 MB stop budget if current usage is at most 420 MB and legacy clients must keep the cache. Leave room for live writes and monitor growth.
- Free after approved retirement. With the earlier 14.4 MB non-cache baseline, 500,000 products leave about 77.8 MB. Start there only if current non-cache usage is below 30 MB. Do not fill Free to its limit.
- Pro, $25/month with 8 GB included. The full ranked set plus the old 418.3 MB project would use about 2.415 GB, leaving about 5.585 GB. After retirement, the analogous projection is 2.011 GB used and 5.989 GB free. Pro also removes the need to reclaim legacy space before the mobile release.

A local loader test inserted 2,500 rows, updated zero on replay and stopped before inserting anything over the configured budget. Anonymous SELECT and authenticated INSERT privileges were absent. No hosted migration or bulk load ran.

## Runbook

1. After Fin approves, measure the project and take a backup. Apply only the additive migration `supabase/migrations/20261221000100_off_barcode_cache.sql`. RLS is enabled. Only the service role can access rows through the function. No user policies are required.
2. Deploy `supabase functions deploy off-barcode --project-ref <approved-project>` with the repository config. Verify the existing publishable/anon key and service role are present. Configure OFF_BARCODE_ALLOWED_ORIGINS for the production app if needed. The app derives the URL from VITE_SUPABASE_URL, or uses VITE_OFF_BARCODE_URL. Smoke test the three Canadian codes, a US UPC, a supplement and a miss. Check cached=true on a second spelling.
3. Deploy the updated gateway Worker from services/llm-gateway and the Supabase mike-chat function for both OCR paths. Release the mobile bundle through the normal iOS process after physical-device QA. Verify with a bilingual label, a kJ-only panel and a count-only supplement. No generic search deployment is needed.
4. Pause the old USDA bulk refresh. Do not drop a production table during this rollout. After explicit separate approval and checking legacy desktop/older mobile traffic, retire the USDA cache and reclaim its space with a reviewed DROP TABLE public.usda_barcode_cache without CASCADE. Keep the legacy endpoint available to old clients until migrated. Removing the cache while they still depend on it increases USDA latency and quota use. Measure again before importing. Pro can accommodate both tables during transition.
5. Use Node 24+ with the official gzipped TSV. Generate offline first. The default SQLite sorting index is temporary and disk-backed. OFF_IN_MEMORY=1 speeds up large runs if RAM permits. Use a fresh output path. Omit the output path for counts only. The optional final number limits the ranked CSV.

```sh
node scripts/off-bulk.ts products.csv.gz ranked.csv
uv run --python 3.13 scripts/off-load.py ranked.csv --snapshot 2026-12-21 --limit 500000 --budget-mb 450
```

6. The Python command defaults to an offline dry run. Only with separate import approval, set libpq PG connection variables for the intended direct or session connection, use `uv run --python 3.13 --with "psycopg[binary]"` and add `--apply`. Use the actual dump date. For Pro use the full eligible count and a 7,000 MB budget. The loader checks the whole database before each 2,000-row batch and keeps a buffer for growth. This is an operational estimate, not a hard quota. It preserves newer live rows. Repeating an identical snapshot skips existing entries. Bulk entries last 90 days. Rebuild monthly and monitor expiry and database growth.
7. Rollback by restoring the prior mobile and OCR builds while keeping the additive cache isolated. Review legacy cache retirement separately after the rollback window.

## Verification and failure comparison

The web app typecheck and Vite production build passed. The gateway typecheck and all 158 Worker tests passed. A separate TypeScript check covered the OFF, legacy barcode and Gemini label handlers. An iOS build, camera scan and live model photo scan require device or provider validation.

| Root Vitest run | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| origin/main ee15ca7 | 8,098 | 6 | 12 |
| Mobile hotfix (initial run) | 8,164 | 6 | 12 |
| Mobile hotfix with Add Food label selector | 8,179 | 6 | 12 |

The selector follow-up passed all 126 focused tests, including 13 new cases. Clean archive reruns of the four failing files at ee15ca7 and 2ed1ce0 each produced 66 passes and six failures. The full selector run matched both failure sets exactly.

Comparing the test file, full test name and assertion message produced zero added failures and zero removed failures.

| File | Assertions failing on both |
| --- | --- |
| tests/delete-account-plan.test.ts | Missing voice_log_quota.owner_id in the deletion plan |
| tests/delete-account-verify.test.ts | Missing voice_log_quota.owner_id in OWNED_TABLES |
| tests/premium-claim.test.ts | Expected claimed, received closed |
| tests/premium-paywall-flow.test.tsx | Cases 6, 7 and 8 expected non-null elements for the signed-in, guest and offline claim flows |
