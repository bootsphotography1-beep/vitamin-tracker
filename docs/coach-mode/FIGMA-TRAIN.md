# Coach mode · Train screens in Figma (round 3)

Figma file `qiuJYDqhPFgJT9stRGG80N` (Mike), page `245:2`, section **`314:8140`** "12 Train and Coach · Workouts, progress and meals", placed beside the existing sections (no existing frame was changed).
Link: https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/Mike?node-id=314-8140

- Covers all 20 groups in [SPEC.md](SPEC.md) §10: 45 frames, each in light and dark (90 frames). Premium screens have a free variant where §2a calls for one.
- Exports: `/Users/fin/mike-ads-out/mike/coach-train/` (90 PNGs at 402×874, `contact-sheet.png`, `screens.json` with every node id and link).
- Type: the existing Mike components keep SF Pro; new text uses Inter (Open Foundry) at the same sizes and weights.
- Sample data is one story: Foundation (2 days a week, machines and dumbbells), week 9, Monday Dec 14. Leg press goes from 90 kg × 10 on Dec 7 to 95 kg × 6, a PR. Machine chest press is stuck at 40 kg, which triggers the plateau swap to incline dumbbell press. Seated cable row is stalled at 55 kg × 9 and gets a reset. The food diary shows 1,037 kcal, 63 g protein, 113 g carbs and 39 g fat.
- Visual check: see "Review" below.

## Frames

| Frame | Light | Dark | PNG stem |
|---|---|---|---|
| 01 Tabs · Large text | `315:8143` | `315:8191` | `01-tabs-large-text` |
| 01 Tabs · Standard | `317:11227` | `317:11569` | `01-tabs-standard` |
| 02 Choose a program | `315:8238` | `315:8371` | `02-choose-a-program` |
| 03 Foundation · Day A | `315:8503` | `315:8577` | `03-foundation-day-a` |
| 04 Train · Coach | `315:8650` | `315:8777` | `04-train-coach` |
| 04 Train · Free | `315:9016` | `315:9122` | `04-train-free` |
| 05 Session preview · Coach | `315:8903` | `315:8960` | `05-session-preview-coach` |
| 05 Session preview · Free | `315:9227` | `315:9279` | `05-session-preview-free` |
| 06 Keyboard · Coach | `316:9188` | `316:9321` | `06-keyboard-coach` |
| 06 Keyboard · Free | `316:9453` | `316:9566` | `06-keyboard-free` |
| 06 Log sets · Coach | `316:8520` | `316:8710` | `06-log-sets-coach` |
| 06 Log sets · Free | `316:8899` | `316:9044` | `06-log-sets-free` |
| 06 Target reason · Coach | `316:10842` | `316:10960` | `06-target-reason-coach` |
| 07 Inline rest | `316:9678` | `316:9880` | `07-inline-rest` |
| 07 Rest notification | `317:11910` | `317:11955` | `07-rest-notification` |
| 08 Resume on Today | `317:9056` | `317:9404` | `08-resume-on-today` |
| 09 How to · Chest fly | `318:10584` | `318:10629` | `09-how-to-chest-fly` |
| 10 Swap · Coach | `318:10673` | `318:10748` | `10-swap-coach` |
| 10 Swap · Free | `318:10987` | `318:11061` | `10-swap-free` |
| 11 Deleted set · Undo | `316:10312` | `316:10446` | `11-deleted-set-undo` |
| 11 Discarded workout · Undo | `320:11883` | `320:11974` | `11-discarded-workout-undo` |
| 11 Set actions | `316:10081` | `316:10197` | `11-set-actions` |
| 11 This hurt · Everyone | `318:11134` | `318:11205` | `11-this-hurt-everyone` |
| 12 Session review · Coach | `319:10746` | `319:10818` | `12-session-review-coach` |
| 12 Session summary · Free | `319:11167` | `319:11213` | `12-session-summary-free` |
| 13 Progress · Coach | `319:10889` | `319:10966` | `13-progress-coach` |
| 13 Progress · Free | `319:11258` | `319:11339` | `13-progress-free` |
| 13 Stalled · Coach | `319:11675` | `319:11766` | `13-stalled-coach` |
| 14 Four weeks later · Coach | `319:11419` | `319:11482` | `14-four-weeks-later-coach` |
| 14 Plateau · Coach | `319:11042` | `319:11105` | `14-plateau-coach` |
| 15 Exercise library | `318:10822` | `318:10905` | `15-exercise-library` |
| 16 Training day · Coach | `317:9751` | `317:10121` | `16-training-day-coach` |
| 16 Training day · Free | `317:11999` | `317:12347` | `16-training-day-free` |
| 17 Dismissed · Undo | `317:13041` | `317:13403` | `17-dismissed-undo` |
| 17 Meal suggestions · Coach | `317:10490` | `317:10859` | `17-meal-suggestions-coach` |
| 17 Prefilled search | `317:12694` | `317:12868` | `17-prefilled-search` |
| 18 Settings · Coach | `320:11138` | `320:11227` | `18-settings-coach` |
| 18 Settings · Free | `320:11625` | `320:11709` | `18-settings-free` |
| 19 Coach · Web | `320:11792` | `320:11838` | `19-coach-web` |
| 19 Coach · iOS | `320:11315` | `320:11383` | `19-coach-ios` |
| 20 Demo unavailable | `318:11275` | `318:11320` | `20-demo-unavailable` |
| 20 First session | `316:10579` | `316:10711` | `20-first-session` |
| 20 No diary · Coach | `319:11544` | `319:11610` | `20-no-diary-coach` |
| 20 No program | `320:11450` | `320:11538` | `20-no-program` |
| 20 No suggestion · Coach | `317:13764` | `317:14212` | `20-no-suggestion-coach` |

## Review

Visual verification used Opus 5.5 helpers, because Astra hit its usage limit.

1. **First pass:** PASS WITH FIXES, with 10 must-fix items, all applied:
   - no-suggestion and no-diary states that actually meet the §6.5 guards
   - the discarded-workout state on the enrolled Train home
   - consistent equipment and plateau exercise
   - the program week matching the chart
   - three history rows on the stalled screen
   - real parent screens behind the sheets
   - a real scrolled Today behind meal suggestions
   - an alert icon on "This hurt"
   - paywall copy at $5/mo and $30/yr with no trial
2. **Second pass (fresh helper):** PASS WITH FIXES. 8 of the 10 items were closed, plus 2 regressions. All four leftovers were then fixed: the stalled history now sits above personal bests with three sessions, the free swap sheet sits over the logger header, the Dinner card is back under Lunch, and the seated cable row target reads 55 kg × 10. The orchestrator checked these on the re-exported PNGs.

3. **Round 4 (Fin's answers, 2026-12-15 10:10 AM CT):**
   - **Coach trial:** the paywall (19 iOS) now reads "Free for 7 days, then $30 a year from Dec 21." / "Cancel before then and you won't be charged." / "Renews yearly. Cancel anytime in the App Store.", and its button reads "Start 7-day free trial". The plan rows are unchanged ($30 / year, Save 50%, About $2.50 / month; $5 / month).
   - **Locked previews:** each one has the second line "7 days free, then $5/mo or $30/yr". These are the "Mike's call is part of Coach" row (06 log sets free, 06 keyboard free, 11 set actions, 11 deleted set), the swap row (10 free), the progress row (13 free), the summary card (12 free, whose button is now "Try Coach free") and the web message (19 web).
   - **Meal suggestion line:** now "Mike's pick · protein for training day" at the original 12 pt, the same size as the Blood Buddy line. It is 201 pt wide and ends 29 pt before the × target (17 frames).
   - **Re-exported:** the 20 PNGs for those 10 frame pairs, plus the contact sheet.

Left open on purpose:
- the 01 large-text Train home differs from 04
- "Browse exercises" sits in different places on 04 Coach and free
- the 19 web message has no browser chrome
- the chart ticks are not round
- the stalled chart has 7 points against leg press's 9
- 01-tabs-standard and 08 have no training-day row
- dark sheet edges are low contrast
