# USDA cache refresh plan (monthly, in place, never doubling the table)

Status: **plan only.** Nothing here is scheduled, and there is no cron, `pg_cron` or other timer. A person (or an orchestrator run Fin has approved) starts each refresh by hand. The first load already happened on 2026-12-12; see `docs/perf/usda-edge-proxy.md` for the function and `scripts/usda-bulk-import/usda_bulk_import.py` for the loader.

Data involved: public USDA FoodData Central product data keyed by barcode. No user id and no health data.

## Why the Free plan shapes everything

- The Free plan caps the database at 500 MB, and the cap counts the whole database, dead rows included.
- The loaded table (shape B, compact nutrient map) measured **960 bytes per row on the hosted project**: 420,580 rows, heap 378.1 MB, indexes 25.4 MB (primary key 13 MB, `expires_at` 12 MB), **table total 403.8 MB, database 418.3 MB** after the first load on 2026-12-12 (14.4 MB before). Spare room under the 500 MB cap is about 82 MB.
- So a refresh may not build a second copy of the table, and it may not leave a table-sized pile of dead rows behind. Both would put the database over 500 MB.

## What actually changes, and how often

- USDA publishes the Branded Foods files twice a year (April and October releases). The bulk content only changes at a release.
- "Monthly" therefore means: once a month, **check** whether a new release exists, and **load only when it does**. Most months do nothing. The check is one request; no database write.
- Imported rows carry an expiry of 60 to 90 days after the load (spread evenly by a stable function of the GTIN, so they never expire together). An expired row is a cache miss and the function asks USDA live for that one code, then writes a live-shaped row. That lazy path needs no refresh job and costs at most one USDA call per scanned code that has expired.
- Do **not** run a monthly "extend expiry" update across all rows. Updating `expires_at` on every row rewrites every tuple (and both indexes) and leaves about one table of dead rows: exactly the doubling this plan avoids.

## The refresh, step by step (run only when a new release exists)

1. **Check the release.** Read the FoodData Central download page for the Branded Foods JSON release date and compare with `meta.json` of the last load (`release`). If equal, stop.
2. **Download and build locally.** About 196 MB zipped, 3.2 GB unzipped. `build` streams it in about 25 seconds and writes `rows.ndjson` (one row per GTIN-14, sorted). Disk needed: about 3.5 GB in a scratch folder outside the repo. Nothing is sent anywhere.
3. **Load in place with a skip-unchanged test.** Use the same batched upsert as the first load, with this `WHERE` on the conflict update. The loader now has this as `load --refresh` (checkpoint file `checkpoint-refresh.json`, `VACUUM` every 50 batches, hard stop at 440 MB, `--dry-run` for a plan with no remote call). It was tested against a throwaway local Postgres, not against the hosted project. It has not been run on the hosted project.

   ```sql
   on conflict (gtin) do update
     set foods = excluded.foods, source = excluded.source, not_found = false,
         fetched_at = excluded.fetched_at, expires_at = excluded.expires_at
     where c.not_found
        or (c.foods is distinct from excluded.foods and c.fetched_at < excluded.fetched_at)
   ```

   - `c.foods is distinct from excluded.foods` is a plain jsonb comparison. It is the "content hash": an unchanged product is skipped, so it writes nothing and leaves no dead row. No new column or migration is needed. (A stored hash column would save CPU but needs a migration, so it is not proposed.)
   - `c.fetched_at < excluded.fetched_at` keeps a live row that was fetched from the USDA API after the release date (it is at least as fresh). A row is rewritten only when it is a not-found row, or when its content differs and it is older than the release date. A live row fetched after the release date is never replaced by the refresh, even if it differs or has expired; it refreshes itself when a scan finds it expired.
   - A not-found row is always replaced by a real product.
   - There is deliberately no clause that rewrites a row only because its `expires_at` is near. An unchanged row that expires is a plain cache miss and is refetched live for that one code.
   - Rows that are new in the release are inserted; products that left the release stay until they expire. They are not deleted by the refresh.
4. **Batch size: 1,000 rows** (about 1 MB of SQL, about 3 to 4 seconds per call through `supabase db query --linked`). Larger batches were not needed. Keep the checkpoint file, so a stopped run resumes at the next batch.
5. **Vacuum between chunks** (below), then **verify**: row count, database size, and one smoke lookup.

## VACUUM and bloat

An updated row leaves its old version behind as a dead tuple (about 0.9 KB) and adds new entries to both indexes (the `expires_at` index is on a changed column, so these updates are never "heap-only").

- **Peak size without vacuum:** table plus one dead version per changed row. If a release changed 30% of rows, that is about +120 MB; if all changed, about +400 MB (over the cap). Never run an uncontrolled refresh.
- **Vacuum plan:** after every 50 batches (50,000 rows touched) run `vacuum public.usda_barcode_cache;` so the next batches reuse the freed space and the file stops growing. Plain `VACUUM` only. **Never `VACUUM FULL`** (it needs room for a second copy and locks the table).
- **Check first that VACUUM can run through the sanctioned path.** Run `supabase db query --linked "vacuum public.usda_barcode_cache"` once on a small day. If the Management API wraps statements in a transaction it will refuse; then rely on autovacuum and use the stop rule below.
- **Autovacuum:** the default triggers at 20% dead rows, which here is about 84,000 rows, too coarse. Proposed (needs a migration, not applied): `alter table public.usda_barcode_cache set (autovacuum_vacuum_scale_factor = 0.02, autovacuum_vacuum_threshold = 5000);`.
- **Index bloat:** if `pg_indexes_size` exceeds about 1.5 times its value after the first load (about 20 MB for the 13 MB primary key), run `reindex index concurrently` on the bloated index. It needs temporary space for one copy of that index only, not the table.
- **Stop rule inside the loader:** `--refresh` vacuums every 50 batches and again when the database passes 440 MB, then stops and reports if it is still past 440 MB. If a release changes more than about half of the rows, do not refresh in place: report that the Free plan cannot take it and choose between shape C (no ingredients or household text, about 40% smaller rows), a smaller product set, or Pro.

## Expected size, time and cost

| Item | Estimate |
|---|---|
| Steady size (table + indexes) | 403.8 MB measured; database 418.3 MB measured |
| Peak size, refresh where 10% of rows changed, vacuum every 50 batches | about 425 MB |
| Peak size, 30% changed, vacuum every 50 batches | about 445 MB |
| Peak size, everything changed | not safe in place; see the stop rule |
| Download and build | about 1 minute plus the download (196 MB) |
| Load, 421 batches at 3 to 4 seconds | about 25 to 30 minutes; the same when most rows are skipped, because each batch is still one call |
| Money | none: the Free plan, the CLI login already in use, no new service |

## What not to do

- No cron, no `pg_cron`, no scheduled function, no automatic run.
- No second copy of the table (no staging table of full size, no `create table ... as select`).
- No update of every row just to move `expires_at`.
- No `VACUUM FULL` and no `TRUNCATE` followed by a reload (the app would see an empty cache for 30 minutes; the live lookups would spend the 1,000-per-hour USDA quota).
- No secret goes into the loader or its logs. It uses the Supabase CLI login already on the machine.

## Rollback

`delete from public.usda_barcode_cache where source = 'usda-bulk';` removes every imported row and leaves live-cached rows. Follow with `vacuum public.usda_barcode_cache;`. The table is only a cache, so the app keeps working (each scan then asks USDA live).

## Checklist before each refresh

1. New release exists and differs from the last `meta.json` release.
2. `select pg_database_size(current_database())` is under 430 MB and `pg_total_relation_size('public.usda_barcode_cache')` is about what the last load left.
3. Fin has approved this run.
4. Scratch folder has about 3.5 GB free.
5. After: row count about the same (plus new products), database size within the table above, a smoke lookup (a known imported code, a live-cached code, an unknown code) returns nutrients.
