# Mike Build 180, round 2: Trends grid, Paper Light widget, custom foods (2026-12-23)

Branch `fix/build-180-sweeping-pass-2026-12-23`. Local commits only: nothing is pushed, deployed or shipped, and no remote
database was touched. Round 1 is in `docs/build-180-sweep-handoff.md`.
Lead: Claude Opus 5.6 (high). Workers: 4 Claude Sonnet 5.6 slices.

## Test results

| Check | Round 1 | Round 2 |
|---|---|---|
| `npx vitest run` (3 parallel parts) | 9,113 tests: 9,101 pass, 12 skipped | 9,167 tests: 9,155 pass, 12 skipped, 0 fail |
| `npx tsc --noEmit -p tsconfig.json` | clean | clean |
| `node scripts/i18n/extract.mjs --check` | clean | clean (23 new strings in all 9 languages, 23 dead ones removed) |
| Playwright `train-trends-ui` "6 trends", Chrome | n/a | 2/2 pass (dark, light) |

- **Tests that went away:** 32 strength tests (moved out with the feature) and the tests of the removed Calories card.
- **One earlier run had 9 failures** in `onboarding-try-it` and `workout-delete-race`. Both wait on real clocks and the PC was
  overloaded. They passed 3 out of 3 alone and in the final full run.
- **Older e2e specs:** `mike-route-polish` and `bone-mono-chrome-shots` fail 12 of 13 cases, the same 12 as before this round.
  `mike-audit-recovery` and `mike-personalized-onboarding` can't load, also as before. None of the four can vouch for this work.

## Trends
- The Calories card is gone. Macros and Micros are smaller squares, followed by Weight and Sleep (and Glucose if turned on),
  Training and your body at full size, then Lifts, Consistency and Muscle focus.
- Tapping a square grows it from its own place over a frosted backdrop (460 ms open, 380 ms close,
  `cubic-bezier(0.65, 0, 0.35, 1)`). Close with X, the glass or Escape. Reduce Motion gets a fade.
- Weight and Sleep are plain stock-style lines with no grid. Weight has 1M/3M/1Y/All, and dragging reads a day.
- Lifts opens on Top set and shows a growth line with a percentage. Consistency shows about 3 months, and the full year when open.
- **Active pill:** the white-on-white state never reproduced here in Chrome or WebKit. The pill now carries its own label in a
  matching colour, so the two can't clash. Please confirm on the iPhone.
- **Glucose** keeps your earlier rule: a 14-day average, never a big "current" number.

## Widget
- Paper Light with the micro score inside Mike's tick ring, next to the macros. The cut-paper art and the Style picker are gone.
- Protein is green and carbs are blue, as on Today. Tapping the widget closes whatever is open and lands on Today.

## Custom foods
- **Cooked weight:** optional, in g or oz, on custom foods and in the meal builder (which also gets "Your portion"). Blank saves
  exactly what it saved before. Public submissions always use the serving on the label, not the cooked weight.
- There is no screen for editing a saved custom food, so the field is only there when creating one. Saving a tapped saved meal
  under the same name now updates it instead of making a copy.
- **MCT oil:** 14 ml / 130 kcal / 14 g fat now saves and logs. Typed labels use the 1,000 kcal limit online foods already had,
  and volume servings say "per 100 ml". 165 kcal in 1 g is still blocked.

## Commits
| Hash | What |
|---|---|
| 0f97fe48 | Strength ranks moved out (recover from 320dc555) |
| dffc76a3 | Paper Light widget and tap to Today |
| ac9575df | Active pill contrast |
| 0062d3b5 | Trends grid |
| d2b36b4a | Cooked weight and the MCT oil fix |
| 70584d12 | Translations |
| (this one) | Previews and handoffs |

## Previews (`docs/build-180-previews-round-2/`)
Trends images are the real app in Chrome with sample data. Widget images are drawn from the Swift layout, not taken from iOS.

- Trends grid: `docs/build-180-previews-round-2/trends-collapsed-dark.png`,
  `docs/build-180-previews-round-2/trends-collapsed-light.png`
- Whole page: `docs/build-180-previews-round-2/trends-collapsed-full-dark.png`,
  `docs/build-180-previews-round-2/trends-collapsed-full-light.png`
- Expanded over glass:
  - `docs/build-180-previews-round-2/trends-expanded-macros-dark.png`, `docs/build-180-previews-round-2/trends-expanded-macros-light.png`
  - `docs/build-180-previews-round-2/trends-expanded-micros-dark.png`, `docs/build-180-previews-round-2/trends-expanded-micros-light.png`
  - `docs/build-180-previews-round-2/trends-expanded-weight-dark.png`, `docs/build-180-previews-round-2/trends-expanded-weight-light.png`
  - `docs/build-180-previews-round-2/trends-expanded-sleep-dark.png`, `docs/build-180-previews-round-2/trends-expanded-sleep-light.png`
  - `docs/build-180-previews-round-2/trends-expanded-lifts-dark.png`, `docs/build-180-previews-round-2/trends-expanded-lifts-light.png`
  - `docs/build-180-previews-round-2/trends-expanded-consistency-dark.png`, `docs/build-180-previews-round-2/trends-expanded-consistency-light.png`
  - `docs/build-180-previews-round-2/trends-expanded-muscle-focus-dark.png`, `docs/build-180-previews-round-2/trends-expanded-muscle-focus-light.png`
- Widget, all sizes: `docs/build-180-previews-round-2/widget-paper-light-dark.png`,
  `docs/build-180-previews-round-2/widget-paper-light-light.png`, `docs/build-180-previews-round-2/widget-paper-light-states.png`
- Cooked weight: `docs/build-180-previews-round-2/custom-food-cooked-weight.png`,
  `docs/build-180-previews-round-2/custom-meal-cooked-weight.png`

## Check on a device
- **The widget Swift has not been compiled** (no Mac here). Build it first, then check it in all sizes, including one placed
  before the update.
- Blur smoothness, how the squares grow, haptics, dragging along the lines, and the active pill.
- The cooked weight line unfolding, with the keyboard open.

## Fin to decide
1. **Widget tap:** it closes an open form to reach Today, so half-typed input can be lost. Keep, or stay put when a form has
   unsaved text?
2. **Opt-out on a second device (older issue, found by reading the code, not tested):** "Don't add to public database" seems to
   stay on the phone that set it, so a second signed-in device could submit that food. Fixing it likely needs a database
   change. Fix before launch?

## Smaller notes
- The meal builder is shared, so desktop shows its cooked weight rows too. `src/components/desktop` is unchanged.
- An older app build may drop a saved meal's cooked weight when it syncs (from reading the code, not tested).
- The old Calories detail page (`ChartDetailPage`) is no longer reachable. It is left in place and can be deleted later.
- Widget text is English only, as before.
