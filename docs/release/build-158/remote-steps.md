# Build 158: remote steps and their state

Build 158 changes no database, edge function, flag, price or App Store metadata beyond the "What's new" and "What to Test" text.

- Migrations: none. `202612060001_food_suggestions.sql` stays HELD.
- Edge functions: none changed or deployed.
- Flags: unchanged. `COACH_ENABLED`, `QUICK_LOG_ENABLED` and `MEAL_IDEAS_ENABLED` stay false.
- Paywall: date gate and Superwall untouched.
- PostHog: no new events and no health or nutrition values in analytics.
- Signing: Release archive, Apple Distribution, team `DB7Z964WPV`, exported with the App Store Connect API key (`scripts/ios-release.mjs`).
- Build number: 158 follows 157. Set in all four `CURRENT_PROJECT_VERSION` entries (app and widget, Debug and Release).
- Test fix: `tests/premium-paywall-flow.test.tsx` test 3 now polls a bounded number of ticks for the paywall after the barcode overlay closes. The paywall behaviour is unchanged.
