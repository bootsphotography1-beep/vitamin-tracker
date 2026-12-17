# Build 153: remote steps and their state

Build 153 changes no database, edge function, flag, price or App Store metadata beyond the "What's new" and "What to Test" text.

- Migrations: none new. `202612060001_food_suggestions.sql` (Blood Buddy) is still **HELD, not applied**. The release env leaves `VITE_BLOOD_BUDDY_SUGGESTIONS` unset.
- Edge functions: none deployed.
- Release env: `VITE_FOOD_VERIFY_ENABLED=true`, no Blood Buddy flag.
- Signing: Release archive, Apple Distribution, team `DB7Z964WPV`, exported with the App Store Connect API key.
- Branch and TestFlight steps are recorded in the release report for build 153.
