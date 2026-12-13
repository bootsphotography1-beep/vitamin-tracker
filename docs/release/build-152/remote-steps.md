# Build 152: remote steps and their state

Migrations 0002 and 0003 are applied. The edge deploys, the push and the TestFlight upload are recorded below as they happen; anything not marked done is still held.

## Database migrations

State on production (project `lunogrxfxqgvblyarchc`) after the 2026-12-12 release ops:

1. `202612060001_food_suggestions.sql` (Blood Buddy suggested foods): **HELD, not in build 152, not applied.** Its version is older than `202612110003`, so a remote apply needs `supabase db push --include-all` or a rename to a later version. Realtime publication stays held in `docs/sync/realtime-publication.held.sql`. Build 152 keeps the suggestions off with `VITE_BLOOD_BUDDY_SUGGESTIONS` (default false; do not set it in the release env) and `delete-account` skips the missing table. Before turning the flag on: apply this migration, then the realtime publication if wanted, then ship a build with the flag set.
2. `202612120001_usda_barcode_cache.sql` (cache table behind `usda-barcode`): applied before this work.
3. `202612120002_diary_entries_meal_extra_meals.sql` (widens the meal check to accept extra-meal ids): **applied 2026-12-12** with `supabase db push --linked` (Fin approved at ship time).
4. `202612120003_custom_foods_per_serving.sql` (adds `per_serving jsonb`): **applied 2026-12-12** the same way (Fin approved at ship time; Grokius told).

`202612040008_account_documents.sql` changed in a comment only (its header now says it was applied on 2026-12-04). Confirm that against production.

## Edge functions (not deployed by this work)

- `usda-search`: new. Per the runbook v1 is already deployed with `verify_jwt` false. This tree's code is the same function.
- `usda-barcode`: new. The deployed version (v3) writes full cache rows; this tree writes compact rows (`de4ee96b`). Deploying changes the cache shape. Confirm first.
- `_shared/edge.ts`: new shared helpers for both.
- `delete-account`: plan includes `food_suggestions`; a missing table (PGRST205 or 42P01) is skipped, which is the case for build 152 (migration `202612060001` is held). Test: `tests/delete-account-plan.test.ts`.
- `food-search`: unchanged and still configured, but the app no longer calls it.
- Secret names these functions read (values are never in the repo): `USDA_FDC_API_KEY`, `USDA_FDC_SEARCH_API_KEY` (optional), `SUPABASE_PUBLISHABLE_KEYS`, `SUPABASE_SERVICE_ROLE_KEY`, `USDA_BARCODE_ALLOWED_ORIGINS`, `USDA_SEARCH_ALLOWED_ORIGINS`.

## Apple developer portal and App Store Connect

- Check that both the app and the widget provisioning profiles still include the App Group `group.com.bootsphotography.Mike`. The widget extension (`com.bootsphotography.Mike.widgets`, team `DB7Z964WPV`) has been in build 151 since Nov 28.
- The Today widget (v8) adds no new App Group, entitlement or App ID. It adds Swift files (`MikeTodayWidget.swift`, `TodayWidgetSnapshot.swift`), a widget asset catalog with the Sprig image, three `project.pbxproj` entries and a `syncTodayWidgetSnapshot` method on the notifications plugin. The widget reads one snapshot key (`mike.widget.today.v1`) from the existing App Group; the snapshot holds micronutrient labels and percentages and macro grams, never food names, and is not sent to analytics.
- The Today widget needs iOS 17 or later (the extension's deployment target is iOS 16, and the widget itself is gated on iOS 17).
- The BloodBuddy Apple client id was deliberately not added to `supabase/config.toml` or to any doc step (cross-app auth change; owner sign-off needed).
- The release build sets `VITE_FOOD_VERIFY_ENABLED=true` (the default in code stays false).
