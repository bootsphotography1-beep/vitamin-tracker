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

- Check that both the app and the widget provisioning profiles still include the App Group `group.com.bootsphotography.Mike`. The widget extension (`com.bootsphotography.Mike.widgets`, team `DB7Z964WPV`) has been in build 151 since Nov 28.
- The Today widget (v8) adds no new App Group, entitlement or App ID. It adds Swift files (`MikeTodayWidget.swift`, `TodayWidgetSnapshot.swift`), a widget asset catalog with the Sprig image, three `project.pbxproj` entries and a `syncTodayWidgetSnapshot` method on the notifications plugin. The widget reads one snapshot key (`mike.widget.today.v1`) from the existing App Group; the snapshot holds micronutrient labels and percentages and macro grams, never food names, and is not sent to analytics.
- The Today widget needs iOS 17 or later (the extension's deployment target is iOS 16, and the widget itself is gated on iOS 17).
- The BloodBuddy Apple client id was deliberately not added to `supabase/config.toml` or to any doc step (cross-app auth change; owner sign-off needed).
- The release build sets `VITE_FOOD_VERIFY_ENABLED=true` (the default in code stays false).
