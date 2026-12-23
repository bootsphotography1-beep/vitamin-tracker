# Mike Build 180, round 3: opt-out sync, barcode purge, raw to cooked (2026-12-23)

Branch `fix/build-180-sweeping-pass-2026-12-23`. Local commits only: nothing is pushed, deployed or shipped, and no remote
database was touched. Round 2 is in `docs/build-180-round-2-handoff.md`.
Lead: Claude Opus 5.6. Workers: 2 Claude Sonnet 5.6 slices (barcode purge, raw to cooked).

## Needs Fin's approval
**Migration, not applied:** `supabase/migrations/20261223010000_custom_foods_share_opt_out.sql`

It adds one nullable column, `share_opt_out`, to `custom_foods`. Until it is applied the opt-out does **not** reach a second
device. The app works before or after it, so it can be applied before or after the build ships. It was tested only in a
throwaway local database, where running it twice was clean.

## Test results
| Check | Result |
|---|---|
| `npx vitest run` (3 parallel parts) | 9,218 tests: 9,206 pass, 12 skipped, 0 fail (round 2: 9,167) |
| `npx tsc --noEmit -p tsconfig.json` | clean |
| `node scripts/i18n/extract.mjs --check` | clean (6 new strings in all 9 languages) |

Earlier full runs failed in two files this round had not changed:
- `premium-paywall-flow`: happy-dom, the test browser, lets garbage collection drop a page observer. Forcing a collection
  reproduced it. Fixed in the test only; the app code is unchanged.
- `mike-converse-recheck-routing`: a speed check took 620 ms against a 600 ms limit while the PC was busy. It passed 3 out of 3
  alone and in the final full run. Not changed.

## 1. "Don't add to public database" follows the account
- The choice syncs with the food, and a second signed-in device never submits an opted-out food.
- Once private, always private: no device can turn another's opt-out off. Opt-outs made before this build are sent up at the
  next app start.
- If the account has no recorded choice, other devices treat the food as private. This includes foods created by connected
  agents, which phones will no longer submit.
- An older app build on a second device still ignores the opt-out until it is updated.
- **Unchanged rule:** foods with a barcode have no opt-out and are still checked for the public database.

## 2. Deleting a custom food forgets its barcode
- **Cause:** scanning a custom food saved a second copy of it on the phone, which outlived the deletion.
- Deleting clears the saved copies, the lookup caches and that food's place in search, recents, favourites, suggestions, typed
  meals and voice logging. A rescan looks the barcode up fresh.
- Past diary entries and their nutrition stay. Undo restores everything. Copies left by earlier builds are cleared at launch.
- **Limit:** an online product saved for a food that was deleted before this build can't be told apart, so it stays.

## 3. Cooked nutrition from a raw food
- Custom food > Basics > "Start from a raw food". Pick the food, then enter the raw and cooked weights in g or oz. Mike fills in
  every nutrient the raw food has. 500 g raw to 380 g cooked keeps the same total, so per 100 g rises by 500 / 380.
- Typed or cleared values are never recalculated. Unknown nutrients stay unknown, not 0.
- Phone form only; the desktop form is untouched. All motion uses `cubic-bezier(0.65, 0, 0.35, 1)`, with Reduce Motion support.
- **Choice made:** these foods are always private. Because barcode foods can't opt out, starting from a raw food drops a scanned
  barcode, so rescanning that packet won't find the food.

## Kept as confirmed
Tapping the widget still closes open forms and lands on Today.

## Not checked on a device
- Nothing here was tried on an iPhone: keyboard, feel of the motion, or a real barcode rescan.
- Opt-out sync was tested with two simulated devices, not two phones on one account.
- The raw food picker inside the first-meal flow was not looked at on screen.

## Commits
| Hash | What |
|---|---|
| 1daf665c | Opt-out sync and the migration file |
| a96f78e3 | Barcode purge |
| 5498e60c | Raw to cooked |
| 7475446e | Translations |
| e230654f | Paywall test fix |
| (this one) | Previews and handoff |

## Previews
`docs/build-180-previews-round-3/`: the real app in Chrome, dark and light. Start, picker, search results, and 500 g raw to 380 g
cooked filled in.
