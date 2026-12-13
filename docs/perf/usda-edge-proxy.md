# USDA barcode edge proxy: deploy runbook

This runbook deploys the `usda-barcode` Supabase Edge Function and its cache table, `public.usda_barcode_cache`, to the Bloom project. It covers the order of steps, the checks after each one, and how to roll back.

Project ref: `lunogrxfxqgvblyarchc`. Function name: `usda-barcode`.

## What it does and why

Barcode lookups used to call USDA FoodData Central from the app. The app then needed a USDA key, either bundled in the client or the public `DEMO_KEY`, which allows 30 lookups per hour per IP. A key in the client can be read by anyone who downloads the app, and `DEMO_KEY` runs out almost at once.

The edge proxy moves the lookup server side:

- The USDA key is a function secret, `USDA_FDC_API_KEY`. It never reaches the app.
- Every answer is cached for everyone in `public.usda_barcode_cache`. A code is fetched from USDA at most once per cache lifetime, which is what keeps the USDA quota safe.
- Failures from USDA are passed on as "unavailable" and are never cached, so one bad minute cannot turn into a long "not found".

The function holds no user id, diary entry or health data. Its logs carry no barcode and no key.

## Design summary

| Part | Setting |
|---|---|
| Entry point | `supabase/functions/usda-barcode/index.ts` (Deno) |
| Decision flow | `supabase/functions/usda-barcode/core.ts` (cache, then USDA, then write-back) |
| Pure logic and TTLs | `supabase/functions/usda-barcode/logic.ts` |
| Cache table | `public.usda_barcode_cache`, migration `supabase/migrations/202612120001_usda_barcode_cache.sql` |
| JWT check | Off (`verify_jwt = false`). The function checks the `apikey` header itself |
| Cache writes | Service role, inside the function only. No insert, update or delete policy for anon or authenticated |
| TTL, found | 30 days |
| TTL, not found | 1 day |
| USDA 429, 5xx, timeout, network error | Returned as 503 `unavailable`, never cached |
| Rate limit | 40 cache misses per address per minute, per isolate (in memory) |

## Before you start

1. Log in to the Supabase CLI on the machine you deploy from: `supabase login`.
2. Link the repository to the project: `supabase link --project-ref lunogrxfxqgvblyarchc`.
3. Check which migrations the remote project already has, and which are pending:

   ```
   supabase migration list --linked
   ```

Do not go on until you have read the warning below.

> **Warning: do not run `supabase db push` blind.**
>
> `supabase db push` applies every pending local migration, not only the new one. Two migrations are held and must not go out with this change: `202612040008` and `202612110001`. If `supabase db push` runs while they are pending, it sends them to production.
>
> Run `supabase migration list --linked` first. If the only pending migration is `202612120001`, a normal `supabase db push` is safe. If anything else is pending, do not push. Apply only the new migration with one of these two options:
>
> - **Option 1, Supabase dashboard SQL editor.** Open the SQL editor for the project, paste the full contents of `supabase/migrations/202612120001_usda_barcode_cache.sql` and run it. Then record it in the migration history so the CLI does not try to apply it again. Insert the row into `supabase_migrations.schema_migrations` with version `202612120001`, name `usda_barcode_cache`, and `statements` set to the migration's SQL (or an empty array if the history table does not require it).
> - **Option 2, MCP `apply_migration`.** Call `apply_migration` for the project with name `usda_barcode_cache` and the SQL from the file. This records the migration in the history for you.
>
> After either option, run `supabase migration list --linked` again. `202612120001` should show as applied, and `202612040008` and `202612110001` should still show as pending. Leave those two pending.

The migration creates the table, a check constraint on the code (14 digits), a check constraint on the row shape, an index on `expires_at`, and the read policy. It is idempotent (`create table if not exists`, `drop policy if exists`).

## Deploy the function

Deploy the table first (above), then the function:

```
supabase functions deploy usda-barcode --project-ref lunogrxfxqgvblyarchc
```

JWT verification comes from `[functions.usda-barcode] verify_jwt = false` in `supabase/config.toml`. Passing `--no-verify-jwt` to the deploy command is the command-line equivalent. Use it only if the CLI version in use ignores `config.toml`. Do not deploy with JWT verification on: the app sends a publishable `sb_publishable_` key, which is not a JWT, so the gateway would turn guests away.

## Set the secret

The function reads one secret that you add by hand: `USDA_FDC_API_KEY`. Set it by name only in this runbook. Replace the placeholder with the value from your password manager:

```
supabase secrets set USDA_FDC_API_KEY=<value from your password manager> --project-ref lunogrxfxqgvblyarchc
```

Two cautions. The command line can end up in shell history, so clear it afterwards if your shell keeps history. Do not paste the key into a ticket, a chat or a commit.

The function also reads `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_PUBLISHABLE_KEYS`. Supabase normally provides these to deployed functions, so you should not need to set them.

Check that the secret exists, by name and digest only:

```
supabase secrets list --project-ref lunogrxfxqgvblyarchc
```

The output shows names and digests. It never shows values. `USDA_FDC_API_KEY` must be in the list.

Optional: `USDA_BARCODE_ALLOWED_ORIGINS` (comma-separated origins for CORS). If it is unset, or lists `*`, the response allows any origin. Authentication is the `apikey` header, not a cookie, so this is safe by default.

## Verify

1. Run the smoke script from the repository root. It reads `SUPABASE_URL` and `SUPABASE_ANON_KEY` from the environment (the `VITE_` names are accepted too), so export them from your local `.env` file without printing them:

   ```
   node scripts/smoke-usda-edge.mjs
   ```

   `SMOKE_ROUNDS` sets how many rounds it runs (default 3). It calls a real branded UPC (`SMOKE_KNOWN_UPC`, default Cheerios `016000275287`) and an unknown code (`SMOKE_UNKNOWN_UPC`, default `000000000017`), prints the milliseconds of every call, then median, min and max for the first (cold) call and the later (cached) calls. It exits 0 when the known code matches every time, the unknown code is not-found every time, rounds 2 and later come from the cache, and nothing was unavailable. It never prints a key.

   Add `--app-path` (or `SMOKE_MODE=app`) to also run the app's own lookup (`lookupBarcodeOnline`, the same normalize and exact-GTIN path as the app) against the hosted function: `node scripts/smoke-usda-edge.mjs --app-path`. That runs `tests/usda-edge-live.test.ts`, which is skipped in normal test runs.

2. Check the cache after the smoke run. In the SQL editor:

   ```sql
   select count(*) from public.usda_barcode_cache;

   select count(*) filter (where not_found) as not_found_rows,
          count(*) filter (where not not_found) as found_rows
   from public.usda_barcode_cache;
   ```

   After the first scan of a found code, `found_rows` should be 1 or more. A code USDA does not know should add a `not_found_rows` row, which expires one day later.

Response shapes (the function's own contract, for checking the smoke output):

| HTTP status | Body | When |
|---|---|---|
| 200 | `{ status: "match", source: "cache" \| "usda", gtin, foods: [...] }` | Found |
| 200 | `{ status: "not-found", source: "cache" \| "usda", gtin }` | Clean "nothing there" from USDA, or a fresh not-found row |
| 400 | `{ status: "invalid", reason }` | Bad JSON, body over 1 KB, or a code that is not 8, 12, 13 or 14 digits with a valid check digit |
| 401 | `{ status: "error", reason: "unauthorized" }` | The `apikey` header is missing or not a public key of this project |
| 405 | `{ status: "error", reason: "method_not_allowed" }` | Anything but POST (and OPTIONS for CORS) |
| 429 | `{ status: "unavailable", reason: "rate_limited" }` | This address has used its cache-miss allowance for the minute |
| 503 | `{ status: "unavailable", reason }` | USDA 429, 5xx, timeout or network error. Retry later, `retry-after: 30` |

Status 503 is never cached, and neither is a 429. The next scan of the same code asks USDA again.

## Food-name search: the `usda-search` function (deployed 2026-12-12)

Status: **deployed** on 2026-12-12 with Fin's OK (`usda-search` ACTIVE, version 1, `verify_jwt` false). No migration and no new secret were involved; it reuses `USDA_FDC_API_KEY`. `usda-barcode` was not redeployed for this: `usda-search` only imports `../usda-barcode/logic.ts` (unchanged) and `../_shared/edge.ts`, and the function bundles its own copy.

Smoke test on the hosted function: "cheerios" 1436 ms cold and 81 ms repeat, "greek yogurt" 1057 ms cold and 79 ms repeat, a nonsense query 271 ms with an empty list, a request with no `apikey` gets 401, and OPTIONS gets 204. The repeat calls are the 10-minute in-memory cache.

Why a sibling function and not a `mode` on `usda-barcode`: `usda-barcode` is already deployed and approved, so a separate function leaves it untouched. It needs no database and no service role key (a name search stores nothing), so it holds less power than the barcode function. It can be deployed, rolled back and rate-limited on its own. Shared code lives in `supabase/functions/_shared/edge.ts`.

What it does: `POST { "query": "beef bacon" }` (2 to 100 characters) calls USDA `foods/search` with the server-side key and fixed settings (Foundation, Survey (FNDDS), SR Legacy and Branded, 25 results, all words required when the text has a space). It returns `200 { status: "ok", foods: [...] }`, or `503 { status: "unavailable", reason }` for a USDA 429, 5xx or timeout. It uses the same `apikey` check as `usda-barcode` and allows 30 searches per address per minute.

Privacy: no user id is sent or read. The search text is not logged and not saved in any table. The only copy is a 10-minute in-memory cache inside the function instance, for clean answers only, which is lost when the instance restarts. No new migration is needed.

Deploy (done; use it again to redeploy):

```
supabase functions deploy usda-search --project-ref lunogrxfxqgvblyarchc
```

`verify_jwt = false` comes from `[functions.usda-search]` in `supabase/config.toml`. No new secret is required: it reads `USDA_FDC_API_KEY`. Optional: set `USDA_FDC_SEARCH_API_KEY` to give name searches their own USDA hourly quota (`supabase secrets set USDA_FDC_SEARCH_API_KEY=<value from your password manager> --project-ref lunogrxfxqgvblyarchc`).

Quota warning: USDA allows 1,000 requests per hour per key, and by default searches share the key with barcode lookups. Barcode answers are cached for everyone; name searches are only cached briefly in memory, so a busy hour of searching can use up the quota and make barcode lookups return "unavailable". If search volume matters, set `USDA_FDC_SEARCH_API_KEY` (a second USDA key) before shipping the app build that uses it.

Check after deploying: `node scripts/smoke-usda-edge.mjs` still covers the barcode function. For search, POST `{ "query": "banana" }` to `<SUPABASE_URL>/functions/v1/usda-search` with the `apikey` header and expect `status: "ok"` with a non-empty `foods` list.

Rollback: `supabase functions delete usda-search --project-ref lunogrxfxqgvblyarchc`. The app then falls back to Open Food Facts only for name search.

## Bulk import of the Branded Foods dataset (done 2026-12-12)

Why: the Free plan has 500 MB, and the function's own row shape (about 1.5 KB per product) would not fit 420,000 products. The import uses a compact row ("shape B") that is about 960 bytes per product and still carries ingredients and household serving text.

- **Row shape.** `foods` is an array of items with `n`, a map from USDA nutrient number to value, instead of `foodNutrients`. Values are already in the app's units (kcal, vitamin D in mcg), which is what the dataset carries. The function expands `n` into `foodNutrients` before answering, so the app sees one shape. Legacy array rows (written by the function for live lookups) keep working.
- **No empty hits.** An item with no energy, protein, fat or carbohydrate is unreadable: a cached row made only of such items is a miss and USDA is asked again. The function no longer writes such an item either.
- **Data.** `FoodData_Central_branded_food_json_2026-10-29`: 434,001 records. 11,919 were left out because the code is not a valid 8, 12, 13 or 14 digit GTIN (this includes the all-zero placeholder code), and 1,503 had no usable nutrient. Result: 420,579 GTINs, one row each, newest record first.
- **Loader.** `scripts/usda-bulk-import/usda_bulk_import.py` (`build`, then `load`). It sends batches of 1,000 rows as `insert ... on conflict (gtin) do update` through `supabase db query --linked`, so no database password is needed. It keeps a checkpoint file, retries a transport error, and stops if the database passes 450 MB (or is projected past 470 MB).
- **Which rows win.** Imported rows have `source = 'usda-bulk'` and `fetched_at` set to the dataset release date (2026-10-29). An existing row is replaced only when it is a "not found" or older than that. A live row fetched from the USDA API after the release date is newer, so it is kept (4 of the 5 live rows were kept).
- **Expiry.** `expires_at` is 60 to 90 days after the load, spread evenly by a stable function of the GTIN, so rows never expire together and a refetch storm cannot happen. An expired row is a normal cache miss: the function asks USDA for that one code.
- **Result.** 420,575 rows inserted, 0 updated, 4 kept as fresher live rows; table now 420,580 rows. Database 14.4 MB to 418.3 MB (table 403.8 MB, indexes 25.4 MB). Monthly refresh plan: `docs/perf/usda-cache-refresh-plan.md`.

## Compact live writes (committed locally, redeploy pending Fin's OK)

Live lookups used to cache every nutrient USDA returns (84 for Cheerios, about 5 KB as JSON, 1,451 bytes stored). The code now writes the same compact row shape as the bulk import: only the 36 nutrients the app maps, in `n`, with ingredients and household serving text kept (about 850 bytes for Cheerios, about 650 on average). The caller's answer for that request is unchanged; a later read of the compact row gives the same app result. Legacy full rows still read fine. `foodMeasures` are not kept in the cache (the bulk import has none either).

**Not deployed.** The live function (v3) still writes full rows. To ship it:

```
supabase functions deploy usda-barcode --project-ref lunogrxfxqgvblyarchc
```

Then smoke test: `SMOKE_ROUNDS=3 node scripts/smoke-usda-edge.mjs --app-path` (known code, unknown code, app path), plus a code that is not cached yet (for example `SMOKE_KNOWN_UPC=<a real UPC not in the table>`), then read back with `select pg_column_size(foods), foods->0 ? 'n' as compact from public.usda_barcode_cache where gtin = '<that gtin 14>'` (expect `compact = true`).

## Operating notes

- **Purge old rows.** Expired rows are ignored on read, but they stay in the table. Purge rows that expired more than a week ago:

  ```sql
  delete from public.usda_barcode_cache where expires_at < now() - interval '7 days';
  ```

- **Force a refresh of one code.** Delete its row. The next scan asks USDA again and writes a new row. Use the 14-digit GTIN-14 form, zero padded:

  ```sql
  delete from public.usda_barcode_cache where gtin = '<14-digit gtin>';
  ```

- **Logs.** Open the Supabase dashboard, then Edge Functions, then `usda-barcode`. Logs record outcomes and reasons. They carry no barcode and no key.
- **USDA quota.** USDA allows 1,000 requests per hour per key. The cache is what protects that quota: each code is fetched once per cache lifetime, and unavailable answers are not cached so they are retried on the next scan.

## Rollback

There is no simple switch back to the old app behaviour. The old app called USDA directly with a key in the client, and the key is exactly what this change removes. Rolling back the app therefore means a decision about that key, not just a config change.

1. **Point the app back.** Not possible without a key in the client. The real option is to redeploy the previous app build. Do that only as a deliberate decision, because that build ships the client-side key and `DEMO_KEY` limits.
2. **Remove the function.** This stops the proxy, and the app's barcode lookups for USDA will fail until the app is changed:

   ```
   supabase functions delete usda-barcode --project-ref lunogrxfxqgvblyarchc
   ```

3. **Drop the cache table.** Safe, because it holds only a cache of public product data:

   ```sql
   drop table if exists public.usda_barcode_cache;
   ```

4. **Unset the secret.** This removes the USDA key from the function's environment:

   ```
   supabase secrets unset USDA_FDC_API_KEY --project-ref lunogrxfxqgvblyarchc
   ```

## Known limits

- The app's USDA name search goes through the separate `usda-search` function (see its section above). If that function is deleted or down, name search shows Open Food Facts results only.
- The rate limit is in memory and per isolate. Each isolate counts on its own, so the limit only blunts a burst from one address. The cache is the real protection for the quota.
- `DEMO_KEY` is not used anywhere in the app or the function.

## Client settings

- `VITE_USDA_BARCODE_URL` (optional) is an explicit function URL. If it is not set, the app uses `VITE_SUPABASE_URL` with `/functions/v1/usda-barcode` appended.
- The app sends `VITE_SUPABASE_ANON_KEY`, or `VITE_SUPABASE_PUBLISHABLE_KEY` if the first is not set, in the `apikey` header.
- `VITE_USDA_FDC_API_KEY` is no longer read. Remove it from any local env files and build settings. It must not be set in a production build.
