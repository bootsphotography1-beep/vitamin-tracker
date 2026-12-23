# Mike round 5: Sleep Details, variation C live (2026-12-23)

**Did:** the layered night is now the real Sleep Details page, and time in bed comes from Apple Health's "In Bed" record.
Local commits only on `fix/build-180-sweeping-pass-2026-12-23`.

**Result:** 9,280 unit tests pass, 12 skipped, 0 fail. 30 browser tests, typecheck, build and the 9-language check are clean.
**Not tried on an iPhone, and the Swift change has not been compiled** (no Mac here).

**Questions for Fin:** none new. Still open from round 3: may `20261223010000_custom_foods_share_opt_out.sql` be applied to the database?

## Commits
| Commit | What | Main files |
|---|---|---|
| 525178f2 | In Bed record, effectiveness score | `MikeHealthPlugin.swift`, `appleHealth.ts`, `sleepAnalysis.ts`, `tests/sleep-in-bed.test.ts` |
| 45734dae | The new page | `SleepAnalysisScreen.tsx`, `src/components/sleep/` (`SleepHero`, `SleepNightChart`, `SleepPanels`), `sleep-analysis.css`, sleep tests |
| 9f2c15b8 | 9 languages | `src/i18n/` |
| 9f840b9c | Temporary A/B/C gallery removed | `previews/` |

The last commit adds this report and the pictures. `src/components/desktop` is untouched.

## Swift change
`sleepStages` in `MikeHealthPlugin.swift` also returns that night's In Bed records. It uses the sleep permission the app already asks for.

## How the score works
- Time asleep divided by time in bed. Good is 85% or more, Fair 75–84%, Low under 75%. Tapping the score explains it.
- No In Bed record: first to last sleep stage is used, and the explanation says so.
- An In Bed record that misses some tracked sleep is stretched to cover it, so the score cannot pass 100%. A separate evening lie-down is ignored.
- The Full night page uses the same number.

## Differences you may notice
- Stage percentages are now a share of the whole night, awake time included.
- Core is brown in light mode here, as in the picture you chose. Full night and Today still show it black.
- The average heart-rate dots on the seven nights are gone from view; screen readers still read them.
- The line moves on a sideways drag or a tap, so scrolling up and down still works.
- Japanese called Core sleep "torso" (体幹). It now says コア here and on Today.

## Checked
- Real touch events in Chrome: scrubbing both ways, starting at the left edge, scrolling, and edge swipe back to Trends.
- No heart rate, heart rate denied, heart rate still loading, no stages and no sleep, all viewed on screen.
- German, French, Japanese and Hindi at 320 px: nothing cut off or overlapping.

## Check on the iPhone
1. Effectiveness for a night with an In Bed record, and one without.
2. Drag the line across both charts, then swipe back from the left edge.
3. Scrolling stays smooth over the glass cards.

## Pictures (made-up data), in `docs/build-180-previews-round-5/`
- `sleep-details-dark.png`, `sleep-details-light.png`
- `sleep-details-full-dark.png`, `sleep-details-full-light.png` (whole page)
- `sleep-details-effectiveness-open-dark.png`, `sleep-details-effectiveness-open-light.png`
