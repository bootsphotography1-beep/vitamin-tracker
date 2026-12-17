# Changelog

Mike iOS app. Newest build first. User-facing notes are in `docs/release/build-<n>/whats-new.md`.

## Build 158 (marketing version 1.0), 2026-12-16

Local release branch `release/mike-158-testflight`, cut from `feat/mike-today-widgets` at `79f0f00a`. Ships everything since build 157: barcode and search, Profile, animations and lifting pass 1, the customizable Today widget grid (pass 2), and the Today polish commits. No database, edge function or flag changes.

### What's new for people using Mike

- Faster food search and a smarter barcode scanner.
- A refreshed lifting screen with a new rest timer and swipe-to-delete sets.
- A customizable Today screen with widgets.

Full list: `docs/release/build-158/whats-new.md`.

### Internal

- Build number 157 to 158 (`CURRENT_PROJECT_VERSION`, app and widget, Debug and Release). Marketing version stays 1.0.
- Barcode not found and custom food, torch, Type barcode, custom food delete with Undo, minimal Profile (`7b222028`).
- Animations and lifting pass 1 (`dd841659`). Today widget grid pass 2 (`ea5e3af9`), then polish (`80679e89`, `73f4c3f2`, `79f0f00a`).
- `tests/premium-paywall-flow.test.tsx` test 3 polls a bounded number of ticks for the paywall to appear after the barcode overlay closes. The old single flush was one macrotask short after the new async work, so the test was flaky (2 of 6 runs failed on the release tip, 0 of 6 on build 157). Paywall behaviour unchanged.
- `FoodTile`, `iconForFood` and the paywall date gate untouched.

## Build 157 (marketing version 1.0), 2026-12-16

Local release branch `release/mike-157-testflight`, from the build 156 tip `release/mike-156-testflight` (`98d78e28`). Merged locally with `--no-ff`: `fix/mike-156-glitches` (`90a6477d`). The source branch is unchanged. No database, edge function or flag changes.

### What's new for people using Mike

- Smoother splash.
- Blank workouts open blank, every time.
- Fewer glitches on Today and when moving between screens.
- Faster app.

Full list: `docs/release/build-157/whats-new.md`.

### Internal

- Build number 156 to 157 (`CURRENT_PROJECT_VERSION`, app and widget, Debug and Release). Marketing version stays 1.0.
- The meal photo scan code removed by `fix/mike-156-glitches` stays deleted (Fin's decision).
- `FoodTile`, `iconForFood` and the paywall date gate untouched.

## Build 156 (marketing version 1.0), 2026-12-16

Local release branch `release/mike-156-testflight`, from the build 155 tip `release/mike-train-155-testflight` (`3f4c8599`, Sprig-only splash). Merged locally with `--no-ff`: `fix/mike-posthog-identity` (`1de9467e`, includes the blank workout commits `803e5538` and `49ffe4c7` from `feat/mike-coach-mode`) and `fix/mike-sign-in-google-apple` (`dba1cc5f`). Source branches are unchanged. No database, edge function or flag changes.

### What's new for people using Mike

- Sign in with Google and Sign in with Apple work again. Google now lets you pick which account to use after you sign out.
- Start workout opens a blank workout. Add exercises as you go. Today's plan starts from the Start button on the Plans & programs card.
- Steadier usage counts, so you are no longer counted twice after a reinstall.

Full list: `docs/release/build-156/whats-new.md`.

### Merge notes

- `fix/mike-posthog-identity` merged cleanly onto 155.
- `fix/mike-sign-in-google-apple` had three conflicts. `MikeAuthPlugin.swift`: kept `PluginCallResultData` for the diagnostics type (Capacitor 8 reject needs it). `AuthContext.tsx` `signOut`: kept both the `appleSuppressed` reset and the PostHog reset changes. `AuthContext.tsx` `signInWithOAuth`: kept both `verifiedCallbackToken` and `syncAnalyticsIdentity`.

### Internal

- Build number 155 to 156 (`CURRENT_PROJECT_VERSION`, app and widget, Debug and Release). Marketing version stays 1.0.
- Analytics: identity and event dedupe fixes only, using opaque UUIDs already declared in `PrivacyInfo.xcprivacy`. No health, nutrition, weight, workout or GLP-1 values are sent.
- `FoodTile`, `iconForFood` and the paywall date gate (`src/lib/paywallDateGate.ts`) untouched.

## Build 155 (marketing version 1.0), 2026-12-16

Local release branch `release/mike-train-155-testflight`, from the build 154 tip `release/mike-inspicado-testflight` (`c40c4ad2`). Merged locally with `--no-ff`: `fix/mike-menu-animation-color` (`781ab95b`) and `feat/mike-coach-mode` (`893524d2`). Source branches are unchanged. No database, edge function or flag changes: no migration under `supabase/` changed since 154, the Blood Buddy migration `202612060001` stays held and `VITE_BLOOD_BUDDY_SUGGESTIONS` stays unset. Coach and Quick Log stay off behind `COACH_ENABLED` and `QUICK_LOG_ENABLED`.

### What's new for people using Mike

- Train is a new tab, in place of Mike.
- Start a workout from a free program or from your own plan.
- Log each set as you go. The rest timer counts to a set end time, so it stays right when you switch apps.
- Minimise a workout to a bubble. Discard it with the X on the bubble; Undo brings it back.
- See your personal records, weekly stats and past lifts. Copy or delete a past lift, with Undo.
- Exercise pages show the steps and a short animation. Acknowledgements in Train settings credits the Open Exercises Dataset (CC BY 4.0).
- Edit a workout in progress, add an exercise mid-workout, and make custom exercises with muscle and equipment menus.
- Pick pounds or kilograms for lifts.
- Menus and popups animate in and out, and keep their colours in light and dark mode.
- The launch screen shows Sprig, animated.

Full list: `docs/release/build-155/whats-new.md`.

### Merge notes

- `fix/mike-menu-animation-color` merged cleanly onto 154.
- `feat/mike-coach-mode` does not contain build 154: 154 has 20 commits that feat lacks, and feat has 14 that 154 lacks. The merge had one conflict, `src/components/AccountScreen.tsx`. Resolved to the 154 More/You account screen (it has the in-app account deletion flow), with the guest copy now "Everything already saves privately" (feat's wording) instead of "on this device".

### Internal

- Build number 154 to 155 (`CURRENT_PROJECT_VERSION` in `native/ios/App/App.xcodeproj/project.pbxproj`, app and widget, Debug and Release). Marketing version stays 1.0. 155 is the next number after the highest in App Store Connect (154).
- Copy: the four user-visible "on this device" strings left in 154 are changed (`src/components/more/accountModel.ts`, `src/components/more/AppleHealthSettings.tsx`, `src/lib/appleHealth.ts` x2). Their tests are updated (`tests/more-you-model.test.ts`, `tests/mike-153-r2-quiet-sync.test.tsx`, `tests/r35-onboarding-and-nutrients-tutorial.test.tsx`). `tests/copy-no-on-this-device.test.ts` passes.
- Known issues, not changed in this build: Ask Mike links (Help, and the food-scale sheet) now open Train, because the Mike tab is gone; the mobile tab reads Train while the section label reads Mike. See `docs/release/build-155/remote-steps.md`.
- `FoodTile` and `iconForFood` untouched. Paywall date gate (`src/lib/paywallDateGate.ts`) untouched. Logged-unit rules and the Today order are unchanged.

## Build 154 (marketing version 1.0), 2026-12-15

Local release branch `release/mike-inspicado-testflight`, from the Inspicado branch `feat/mike-inspicado-screens` (`22153947`). Merged locally: `fix/mike-153-r2-apple-health` (`c8bfd88a`), `feat/search-learned-boost` (`7698e14d`) and `fix/oo13-serving-calories-usda-edge` (`fc270818`). `fix/mike-153-bug-batch` (`5dc2c219`) and `fix/oo13-label-ocr-serving` (`f0b48ad8`) were already in the tip. No database, edge function or flag changes: the Blood Buddy migration `202612060001` stays held and `VITE_BLOOD_BUDDY_SUGGESTIONS` stays unset.

### What's new for people using Mike

- Today has a calmer summary: calories left, micronutrients in the middle, score on the right. Tapping the Today card opens every micronutrient in Trends.
- More and You have a new look, with a You page for your details, stats and export.
- Height can come from Apple Health when you have not typed one.
- Connecting Apple Health refreshes Trends straight away.
- Food search learns your picks on this device: a food picked often for the same search is marked "Your usual" and leads next time.
- Food search and food details have a new layout. Enter an amount and pick its unit; the logged unit is kept.
- Label photos keep the printed amount and unit together; impossible calorie values are blocked, and online records with impossible energy are dropped.
- Water barcodes no longer show impossible calories.
- Swipe back from a food opened in search returns to the search.
- Protein, carbs and fat keep the same colours on every screen; Trends no longer clips its top ring.
- Home screen widgets update more reliably; custom foods stuck on "checking" are resolved.
- Onboarding and the paywall have a refreshed layout.

Full list: `docs/release/build-154/whats-new.md`.

### Internal

- Build number 153 to 154 (`CURRENT_PROJECT_VERSION` in `native/ios/App/App.xcodeproj/project.pbxproj`, app and widget, Debug and Release). Marketing version stays 1.0.
- Serving fix: the tip's `f0b48ad8` version is kept. `fc270818`'s `labelOcr.ts` change was not taken because it removed the AI consent check (`consentedAiRoute`); its `CustomFoodScreen.tsx` change was not taken because it would remove the food verification discard dialog and share opt-out.
- `FoodTile` and `iconForFood` untouched. Paywall date gate (`src/lib/paywallDateGate.ts`) untouched.

## Build 153 (marketing version 1.0), 2026-12-13

Branch `fix/mike-v9-1-ui-restore`, built on build 152 (`62cae1cc`). The commits from `62cae1cc` to the release tip restore the v9.1 look from the Figma file. No database, edge function or flag changes: the Blood Buddy migration `202612060001` stays held and `VITE_BLOOD_BUDDY_SUGGESTIONS` stays unset.

### What's new for people using Mike

- Food detail is calmer: one macro card, plain Serving and Meal rows, a "Micros in this serving" list.
- Edit entry follows the same layout and ends at a quiet Delete entry row.
- Barcode: results for one product merge into one match; different foods show a short "N matches" list.
- Today and Search have a new look: a "Today" title with "N of 28 micros", one card per meal, and one grouped results list with macro dots, calories and the database on the right.
- "+N micros" counts only nutrients that reached their daily target.
- Fixed an empty saved-meal card on Today.
- Fixed the default macro targets so Today matches Daily targets.

Everything from build 152 carries over. Full list: `docs/release/build-153/whats-new.md`.

### Internal

- Build number 152 to 153 (`CURRENT_PROJECT_VERSION` in `native/ios/App/App.xcodeproj/project.pbxproj`, four places: app and widget, Debug and Release). Marketing version stays 1.0.
- `FoodTile` and `iconForFood` untouched.

## Build 152 (marketing version 1.0), 2026-12-12

Release branch `release/mike-v9-1-152`, built from build 151 (`da5e17fa`). Local only: nothing here has been pushed, deployed or applied to a remote database.

### What's new for people using Mike

- Today shows protein, carbs and fat in grams against your targets inside the summary card.
- Daily targets has a macro split: presets or your own numbers, with Reset and Undo.
- Protein, carbs and fat use the same green, blue and coral on Today, Daily targets, Trends and in search results.
- Meals: add, rename and reorder your own meals in More; every meal screen follows them.
- Logging is quicker: no confirmation prompts, an Undo toast after deletes, a calmer food detail.
- Log food has one filter menu: All foods, My foods and Meals.
- Create a food takes every nutrient on the label, with a serving size menu.
- Label photos keep the printed amount and unit together; impossible calorie values are blocked.
- Faster barcode scanning, with repeat scans remembered.
- Search forgives typos and finds products you scanned before.
- Trends: new name, green and lime look, a Log weight link, an Apple Health card at the end.
- Sleep, weight and the Apple Health prompt moved from Today to Trends.
- Macro percentages beside the donut on the Macros card.
- Home screen widgets show micronutrient progress first; small or medium, with protein, carbs and fat in grams against your targets (iOS 17 or later).
- Optional daily reminder in More.
- Collapsed sections stay collapsed after relaunch.
- First launch: the splash ring turns into Sprig on the intro.
- Sign in with Apple recovers quietly after a hiccup.
- Search opens right from the bottom bar, ready to type.
- A lighter setup: fewer helper lines on the first-launch screens.
- Smoother sheets and an Undo toast.

### Included in this build (from `da5e17fa` to the release tip)

| Source | Result |
|---|---|
| `feat/mike-v9-1-build` (to `fabfaef8`) | merged |
| `feat/mike-widgets-v8` (`f1932546`) | merged, no conflicts; the Today widget (small and medium) |
| `feat/splash-sprig-morph` (`a46253f9`) | merged |
| `feat/usda-edge-proxy` (`729bf550`, includes `de4ee96b`) | merged; USDA name search and barcode go through the `usda-search` and `usda-barcode` edge functions |
| `fix/oo13-label-ocr-serving` (`f0b48ad8`) | merged; the guard is also ported into the v9.1 custom food form. `fc270818` (no AI-consent gate) is not merged |
| `feature/blood-buddy-sync` (`703eb9d6`) | merged without the BloodBuddy Apple client id. The suggestions are OFF in build 152: `VITE_BLOOD_BUDDY_SUGGESTIONS` (default false, not set in the release env) keeps the app from querying or showing `food_suggestions`, because migration `202612060001` is held. Not in What's new |
| `feature/onboarding-v2-food-matching` (`3565cd15`, `4cd12aa7`) | partly merged: daily reminder, meal photo scan code, food matching; the older first-meal onboarding flow is not taken |
| `t3/0c2ac4f3`, `t3/28cc1ad9`, `t3/a2aabfc7` | recorded as merged; their content is already in the release |
| `fix/sign-in-apple-guest-path`, `t3/search-intent-ranking` | already in build 151 |
| `t3/fix-food-search-remove-photo` | typo tolerance already in build 151. Its one remaining hunk removes a search-screen photo entry that build 151 already no longer has (removed in `cea0a238`), so nothing is dropped |

### Expired code removed in this build

Only code that became unreferenced during this release, or was left behind by pieces that were dropped, was removed. About 363 lines went (including orphaned tests), 38 were added (the two micro fixes and their tests).

- Unused functions and constants: `suggestionsMeetMoment` (left by the dropped Mike chat lead-ins), `sameMealConfig`, `computeWeightTrend` and its `WeightTrend` type (the Today weight tile moved to Trends), `undoRemovalDescription` (the removal confirmation prompt is gone), five unused splash motion constants.
- 31 stylesheet classes that nothing renders any more: the old Today calorie gauge and macro bars, the old removal toast, and the old custom food form rows.
- The Blood Buddy doc no longer tells the owner to add the Blood Buddy Apple client id to Mike's Supabase auth.
- Kept on purpose: the meal photo scan code behind `mealPhotoScanReady()`; `FoodTile`; `iconForFood`; migrations; edge functions.
- Pre-existing and left alone (already unused at build 151): the `FoodPhotoEstimator` component, referenced only by tests.

### Small fixes in this build

- Search result P, C and F letters use the v9.1 macro colours.
- The meal check-in widget says "x of n meals logged today" with the real meal count instead of a fixed 3.
- Create account (onboarding) has one small line under the sign-up buttons: "By continuing you agree to the Terms and Privacy policy". Privacy links to the existing policy; Terms links to Apple's standard EULA (`TERMS_URL` in `src/lib/legalLinks.ts`) until Mike has its own page.
- Phase G sim pass: the widget placeholder, a custom split that "did not save", Undo after Reset and Meals Move up were checked on a fresh simulator and are not app bugs (see the phase G report); regression tests added for each.

### Database and server (held, not applied)

New migrations, in version order: `202612060001_food_suggestions.sql`, `202612120001_usda_barcode_cache.sql`, `202612120002_diary_entries_meal_extra_meals.sql`, `202612120003_custom_foods_per_serving.sql`. Edge functions added: `usda-barcode`, `usda-search`, `_shared/edge.ts`; changed: `delete-account` (plan). See `docs/release/build-152/remote-steps.md`.

### Internal

- Build number 151 to 152 (`CURRENT_PROJECT_VERSION` in `native/ios/App/App.xcodeproj/project.pbxproj`, four places).
- The meal photo scan is in the tree but is not wired to any screen (default unchanged).
- `food-search` edge function stays in the repo; the app no longer calls it.
