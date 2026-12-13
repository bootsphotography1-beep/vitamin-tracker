# Build 152: steps that need the owner (nothing here has been done)

Everything below is held. This release branch is local only: no push, no deploy, no remote migration, no TestFlight upload.

## Database migrations (not applied anywhere)

Apply in this order, after the owner approves each one:

1. `202612060001_food_suggestions.sql` (Blood Buddy suggested foods). Its version is older than `202612110003`, so a remote apply needs `supabase db push --include-all` or a rename to a later version. Realtime publication stays held in `docs/sync/realtime-publication.held.sql`.
2. `202612120001_usda_barcode_cache.sql` (cache table behind `usda-barcode`).
3. `202612120002_diary_entries_meal_extra_meals.sql` (widens the meal check to accept extra-meal ids). Apply before this build reaches anyone, or inserts into extra meals fail.
4. `202612120003_custom_foods_per_serving.sql` (adds `per_serving jsonb`). The file says the owner must be told before it runs.

`202612040008_account_documents.sql` changed in a comment only (its header now says it was applied on 2026-12-04). Confirm that against production.

## Edge functions (not deployed by this work)

- `usda-search`: new. Per the runbook v1 is already deployed with `verify_jwt` false. This tree's code is the same function.
- `usda-barcode`: new. The deployed version (v3) writes full cache rows; this tree writes compact rows (`de4ee96b`). Deploying changes the cache shape. Confirm first.
- `_shared/edge.ts`: new shared helpers for both.
- `delete-account`: plan now includes `food_suggestions` (skipped if the table is not applied).
- `food-search`: unchanged and still configured, but the app no longer calls it.
- Secret names these functions read (values are never in the repo): `USDA_FDC_API_KEY`, `USDA_FDC_SEARCH_API_KEY` (optional), `SUPABASE_PUBLISHABLE_KEYS`, `SUPABASE_SERVICE_ROLE_KEY`, `USDA_BARCODE_ALLOWED_ORIGINS`, `USDA_SEARCH_ALLOWED_ORIGINS`.

## Apple developer portal and App Store Connect

- Nothing new is required by the merged scope. The widget extension already in the project uses App ID `com.bootsphotography.Mike.widgets` and the App Group `group.com.bootsphotography.Mike`, which must be on both the app and widget provisioning profiles (team `DB7Z964WPV`).
- The BloodBuddy Apple client id was deliberately not added to `supabase/config.toml` (cross-app auth change; owner sign-off needed).
- Home screen widgets v8 (`feat/mike-widgets-v8`) were not merged because that branch had no commits yet. If it adds a new App Group, entitlement or App ID, list the steps here before shipping.
- The release build sets `VITE_FOOD_VERIFY_ENABLED=true` (the default in code stays false).
