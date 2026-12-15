# Build 154: remote steps and their state

Build 154 changes no database, edge function, flag, price or App Store metadata beyond the "What's new" and "What to Test" text.

- Migrations: none new. `202612060001_food_suggestions.sql` (Blood Buddy) is still **HELD, not applied**. `VITE_BLOOD_BUDDY_SUGGESTIONS` stays unset.
- Edge functions: none deployed by this build. The app calls `usda-search` and `usda-barcode`; both were ACTIVE on project `lunogrxfxqgvblyarchc` when checked on 2026-12-15 (read-only listing). Their deployed source was not diffed against this tree.
- Release env: `VITE_FOOD_VERIFY_ENABLED=true`, no Blood Buddy flag.
- Signing: Release archive, Apple Distribution, team `DB7Z964WPV`, exported with the App Store Connect API key (`scripts/ios-release.mjs`).
- Analytics: nothing new is sent. Apple Health height is read on device and never sent; the only height signal already in analytics is the existing `has_height` yes/no flag.
