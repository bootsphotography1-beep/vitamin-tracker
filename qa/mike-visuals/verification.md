# Mike mobile visual review

Run `npm run dev` and open the following paths on the local Vite origin.

| Path | A | B | C |
| --- | --- | --- | --- |
| [/qa/mike-visuals/#Scanner](Scanner.png) | Precision | Studio | Edge |
| [/qa/mike-visuals/#Train](Train.png) | Split | Dials | Rows |
| [/qa/mike-visuals/#Widgets](Widgets.png) | Ledger | Orbit | Bands |

Precision and Split are the provisional app designs. The other scanner and inspector choices are gallery studies. The scanner uses a simulated camera. Try the flashlight, keypad and close controls. The Train figures use sample data and accept taps or keyboard selection. Each percentage divides the selected muscle's weighted set credits by all muscle credits for the calendar week or month. A primary muscle receives one credit per counted set and a secondary muscle receives half. Imported workouts without exercise data contribute no muscle credits.

The web widget previews illustrate small and medium layouts. The iOS 17+ Today widget offers all three styles under Edit Widget, with Orbit as the default (Fin, 2026-12-21). Orbit shows calories on an outer ring around the micro score, with the figure beside it, in its small and medium layouts; choosing Micronutrients under Show leaves calories out. The gallery draws Orbit in dark and light. The main app deployment target is unchanged. The older meal check-in widget was removed.

The [Workout card](workout.png) uses simulated imported sessions. [Dark](swipe-dark.png) and [light](swipe-light.png) captures show a half-width drag between Trends and Train. Set `SHOTS_DIR=qa/mike-visuals` when running the three `mike-*` Playwright specs below to refresh the images.

## Verification on Windows

- TypeScript, production Vite build and localization check passed. Vite warned about chunks over 500 kB.
- Focused Vitest run passed 739 tests. Full Vitest run passed 8,437 with 12 skipped and seven failures reproduced on the base revision.
- Chrome passed nine tests across `mike-tab-swipe.spec.ts`, `mike-visuals.spec.ts`, `mike-workout-block.spec.ts` and `owner-feedback-scanner.spec.ts`. The scanner tests simulate the native bridge. The original known-code and unknown-code checks also failed on the base revision at the same two locators, `/^Add to breakfast/` and `barcode-take-label-photo`. The updated tests seed a remembered label, check the current Log action and test a confirmed miss separately from a network failure.
- Swift and WidgetKit received source checks only. Xcode compilation, on-device camera behavior, WebKit frame pacing and widget picker refresh still need an Apple device or Mac.

## After combining on `staging`

The seven failures listed below are fixed on `staging`: the full Vitest run there passes 8,545 with 12 skipped and none failing, and 11 Chrome tests pass across the four specs above and `build-163-navigation.spec.ts`. The comparison below records the visual branch before the merge.

## Exact Vitest failure comparison

The five failing files ran in an isolated checkout of `origin/main` at `6020766731ca0242deb50976e014ffdea6ea5eac` and on this branch with the same dependency lock and Windows line endings. Both runs passed 77 and failed seven. The stylesheet assertion expects a literal LF in a CRLF checkout.

The diff of the five test files against the base was empty. The diff of sorted file names, full test names and assertion headlines was also empty (exit code 0). The full run had exactly the same failures. The shared output follows.

```text
delete-account-plan.test.ts
migration coverage guard every table with a column referencing auth.users is in the plan (or is the job table)
AssertionError: expected [ 'voice_log_quota.owner_id' ] to deeply equal []

delete-account-verify.test.ts
delete-account · coverage of every user-owned table in the migrations every (table, column) that links a row to a user in ANY migration is in OWNED_TABLES
AssertionError: expected [ 'voice_log_quota.owner_id' ] to deeply equal []

mtg98-sheet-motion.test.tsx
MTG-98 · stylesheets runs the sheet, the log dissolve and the View Transition on the S-curve with no overshoot
AssertionError: expected '/* Add food sheet motion on Mike\'s S…' to contain 'html[data-sheet-vt] {\n      view-tra…'

premium-claim.test.ts
AuthContext integration exposes savePaywallVariant and claimFoundingPremium on AuthContext
AssertionError: expected 'closed' to be 'claimed' // Object.is equality

premium-paywall-flow.test.tsx
PremiumPaywallController end-to-end flow 6. signed-in user tapping CTA fires premium_paywall_cta_tapped, claims via API, fires premium_claimed (was_guest: false), and shows PaywallClaimedScreen
AssertionError: expected null not to be null

premium-paywall-flow.test.tsx
PremiumPaywallController end-to-end flow 7. guest tapping CTA fires premium_signin_started, opens SigninScreen; cancelling returns to paywall; completing sign-in auto-claims and fires premium_claimed (was_guest: true)
AssertionError: expected null not to be null

premium-paywall-flow.test.tsx
PremiumPaywallController end-to-end flow 8. offline/failed claim shows pending message and keeps claim pending locally
AssertionError: expected null not to be null
```
