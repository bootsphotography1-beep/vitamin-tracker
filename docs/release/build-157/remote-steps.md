# Build 157: remote steps and their state

Build 157 changes no database, edge function, flag, price or App Store metadata beyond the "What's new" and "What to Test" text.

- Migrations: none. `202612060001_food_suggestions.sql` stays HELD.
- Edge functions: none changed or deployed.
- Flags: unchanged. `COACH_ENABLED`, `QUICK_LOG_ENABLED` and `MEAL_IDEAS_ENABLED` stay false.
- PostHog and Superwall: no change.
- Signing: Release archive, Apple Distribution, team `DB7Z964WPV`, exported with the App Store Connect API key (`scripts/ios-release.mjs`).
- Build number: 157 follows 156. Set in all four `CURRENT_PROJECT_VERSION` entries (app and widget, Debug and Release).
- Product Manager handles App Store Connect after upload (groups, beta review, submission).
