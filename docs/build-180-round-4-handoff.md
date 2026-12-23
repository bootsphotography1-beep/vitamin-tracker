# Mike round 4: Build 181 iPhone feedback (2026-12-23)

**Did:** all five fixes, plus three Sleep Details previews. Local commits only on `fix/build-180-sweeping-pass-2026-12-23`.

**Result:** 9,254 tests pass, 12 skipped, 0 fail. Typecheck, 9 languages and 24 browser tests are clean. Nothing was tried on an
iPhone. The white pill and the Today jump **never reproduced here**, so those two fixes need Fin's phone to confirm.

**Questions for Fin:**
1. Which Sleep Details: A, B or C? I recommend C.
2. The score needs time in bed. The app only knows first to last sleep stage, not Apple Health's "In Bed" record. Read that record
   (recommended), or accept the span?

## Sleep Details previews (production layout unchanged)
Invented sample data. Files are in `docs/build-180-previews-round-4/`; each also has a `-full-dark.png` and `-full-light.png`.

| | Idea | Best at | Weak at | Files |
|---|---|---|---|---|
| A Night horizon | The night as one flowing ribbon | Shape of the night | Busy heart-rate bands, no scrubbing | `sleep-variation-a-dark.png`, `sleep-variation-a-light.png` |
| B Stage pillars | Four glass vessels filled by share | Totals and typical bpm, biggest score | Longest page, timing comes second | `sleep-variation-b-dark.png`, `sleep-variation-b-light.png` |
| C Layered night | Stage lanes with heart rate beneath, one scrub line | Time, stage and bpm read together, shortest page | Score explanation needs a tap | `sleep-variation-c-dark.png`, `sleep-variation-c-light.png` |

All three drop Asleep, In bed and Bed-Wake, put stages first, and add Sleep effectiveness and "Heart rate through stages".
To try them: `npx vite`, then `/previews/sleep-details/index.html?v=a` (or `b`, `c`). This folder does not ship.
Still to design for the winner: loading, no Apple Watch, heart rate denied, not connected and no sleep. It also needs translating.

## Fixes
| Commit | Fix | Main files |
|---|---|---|
| a04f46e6 | **Active pill.** The selected button now paints its own fill and label, so no layer can cover the text. Measured 16:1 dark and 21:1 light. Covers Weight, Lifts, Muscle focus and Training; Sleep, Macros, Micros and Consistency have no pill | `train/PillTabs.tsx`, `train/polish.css`, `v7/hybrid-dark.css` |
| cab05385 | **Minimize.** The card fades onto the real square: 0 pixels differ at the end for Weight, Lifts, Muscle focus and Consistency. Swipe down to close is new. Open cards with a line chart could also be dragged sideways, leaving content off-centre; fixed | `trends/TrendTile.tsx`, `trendTile.css`, `useSwipeDownClose.ts` |
| 8ad81fed | **Sleep load.** Stages no longer wait for heart rate, and nights are prefetched and kept in memory. Simulated: 1,422 ms before, 174 ms after, 117 ms if the card was open first. **Swipe back** returns to Trends with the Sleep card still open; the page's touches were reaching the tab swipe behind it | `SleepAnalysisScreen.tsx`, `ui/PushedPage.tsx`, `sleepNightCache.ts`, `MikeHealthPlugin.swift` |
| 503041a9 | **Chart scrubbing** never swipes tabs or pages. One shared helper covers every interactive chart | `motion/chartScrub.ts`, `useInteractiveTabSwipe.ts` |
| df99a5fc | **Today meal expand.** The tapped header is held in place through the animation | `motion/holdInPlace.ts`, `DiaryScreen.tsx` |
| 3f7e20f1 | String locations only | `i18n/source.json` |
| 73573d44 | Previews | `previews/sleep-details/` |

Fixed pill: `docs/build-180-previews-round-4/weight-expanded-3m-dark.png`,
`docs/build-180-previews-round-4/weight-expanded-3m-light.png`

## Verified
- Unit tests: 9,266 in 3 parallel parts (9,254 pass, 12 skipped). `tsc` and the i18n check are clean, with no new strings.
- Browser: `train-trends-ui`, `mike-tab-swipe`, `today-meal-hold`, `build-163-navigation` 24/24, `trends-card-no-side-scroll` 5/5.
  Swipe back and scrubbing were also checked with real touch input in Chrome.
- `src/components/desktop` is untouched. No push, PR, Supabase change or TestFlight.

## Please check on the iPhone
1. **3M pill, dark mode.** Build 181 most likely already had the earlier pill fix, so this one removes the layer altogether.
2. **Expand Lunch** at the top, middle and bottom of Today. If it still jumps, a screen recording and the iOS version would help.
   At the very bottom, closing a meal can still ease the page down because the page gets shorter.
3. **Sleep Details:** real load time and edge swipe. The Swift change (one shared date formatter) has not been compiled here.
4. **Swipe down to close a card**, and scrubbing a chart from the left edge.
