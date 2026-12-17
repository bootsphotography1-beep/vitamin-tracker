# Build 156: remote steps and their state

Build 156 changes no database, edge function, flag, price or App Store metadata beyond the "What's new" and "What to Test" text.

- Migrations: none. No file under `supabase/` changed since build 155. `202612060001_food_suggestions.sql` stays HELD.
- Edge functions: none changed or deployed.
- Flags: unchanged. `COACH_ENABLED`, `QUICK_LOG_ENABLED` and `MEAL_IDEAS_ENABLED` stay false.
- PostHog and Superwall: code-only identity fixes. No dashboard or settings change. Only opaque UUIDs are used, inside the declared `UserID` and `DeviceID` privacy labels.
- Signing: Release archive, Apple Distribution, team `DB7Z964WPV`, exported with the App Store Connect API key (`scripts/ios-release.mjs`).
- Build number: 156 follows 155, the highest build uploaded. Set in all four `CURRENT_PROJECT_VERSION` entries (app and widget, Debug and Release).
- Known issues from build 155 are unchanged: Ask Mike links open Train; the tab reads Train while the section label reads Mike.
