# Build 155: remote steps and their state

Build 155 changes no database, edge function, flag, price or App Store metadata beyond the "What's new" and "What to Test" text.

- Migrations: none new since build 154. Checked: no file under `supabase/` changed between `c40c4ad2` (build 154) and the release tip. `202612060001_food_suggestions.sql` (Blood Buddy) is still **HELD, not applied**. `VITE_BLOOD_BUDDY_SUGGESTIONS` stays unset.
- Edge functions: none changed or deployed by this build.
- Flags: `COACH_ENABLED` and `QUICK_LOG_ENABLED` are false in `src/lib/mikeFeatures.ts`; `MEAL_IDEAS_ENABLED` is false; AI answers stay off.
- Release env: `VITE_FOOD_VERIFY_ENABLED=true`, no Blood Buddy flag. The web bundle takes the `VITE_SUPABASE_*`, `VITE_POSTHOG_*`, `VITE_RECIPE_AI_*` and `VITE_SUPERWALL_*` names from the local env file, as build 154 did; values are never written into the repo.
- Signing: Release archive, Apple Distribution, team `DB7Z964WPV`, exported with the App Store Connect API key (`scripts/ios-release.mjs`).
- Build number: 155 is the next number after the highest build in App Store Connect (154, checked 2026-12-16). Set in all four `CURRENT_PROJECT_VERSION` entries (app and widget, Debug and Release).
- Analytics: no new events. Nothing from Train (workouts, weights, plans, notes) is sent to analytics. Apple Health data is not sent.

## Known issues before this build goes to testers

- **Ask Mike is unreachable from the tab bar.** The Mike tab is now Train, so the chat (`MikeChatPage`) is not mounted on mobile. Help's "Ask Mike" rows and the food-scale sheet's "Ask Mike" both navigate to `recommendations`, which now renders Train, so they land on Train and the chat never opens. The feat branch already had this routing. Decision needed: hide those rows (AI answers are off anyway), or send them to the Coach under-construction screen. Not changed in this build.
- **Mike tab label.** The mobile tab reads "Train" (`src/components/navItems.ts`); the section label still reads "Mike" in `SECTION_MAIN_LABEL` (`src/App.tsx`) and in the desktop section list. Check which one Fin wants.
- **Copy kept from build 154.** Four user-visible strings were still saying "on this device" in build 154 and in the feat branch. This build changes them: "Signed in · Not backed up" (was "Signed in on this device · Not backed up"), "Apple Health isn’t available on iPhone.", "Mike couldn’t update the Apple Health connection. Nothing was changed — try again." and "Mike couldn’t save that setting. Nothing was changed." The copy guardrail test (`tests/copy-no-on-this-device.test.ts`) now passes.
