# Launch splash: QA fixes, simulator recordings and Figma pairs

Branch `t3/splash-motion`. Simulator: `Mike ad clips 393` (iOS 27), a Debug build of the code in this commit, cold start each time, returning account. Figma file `qiuJYDqhPFgJT9stRGG80N`, page "Splash v1". The storyboards (74:250 Cap, 74:643 Sprig, 74:1048 Ringo) are the source of truth for the beat times, the iris and the hold; the flight is replaced on request, see the first section.

## Latest change: nothing flies over Today, the splash ends on the header buddy

The mascot thread is replacing the roaming buddy with a face-only buddy anchored in the scroll content, so the splash no longer moves any buddy art across Today:

- The buddy stays at the centre and fades out with the ring as the iris opens (opacity only, over the ring's exit time: 240 / 300 / 200 ms for Cap / Sprig / Ringo). Today shows only through the iris and there is no buddy over the Get started card.
- At the storyboard's landing beat (920 / 1080 / 860 ms) the splash hands the buddy to the mascot (`handOffToMascot({ skipGreeting: true })`, the adapter to wire to `startFromPerch` after the merge) and the mascot layer fades in at the header (`data-splash-fade`, opacity only). The splash is gone 180 / 120 / 130 ms later.
- The end state is whatever the mascot layer shows at the header. In this branch that is still the existing mascot art; **once the face-only buddy lands on `t3/mascot-motion` the splash ends on it with no splash change, and the stills should be re-captured** (`tools/` has the commands). Nothing under `src/components/mascot/` was touched.
- The flight beats of the storyboards (the buddy at 70% of the way, the dotted header slot with a buddy over Today) therefore intentionally no longer match the sim at the Flight beat; the Land and Home beats are the header buddy.

## What changed in the code since the first QA round

| # | QA finding | Fix |
|---|---|---|
| 1 | The iris was a 2 to 4 frame pop, and Today showed during squash and iris | The mask was never the problem (an `@property` mask and an SVG mask both grow smoothly on this WebKit, checked in a probe page on the sim). The iris ran to 120% of the screen diagonal on a steep ease-out, so it covered the screen in a fraction of its duration. It now ends exactly at the farthest screen corner (`computeIrisEndRadiusPx`, +2%), with eases fitted to the hole radii in the tiles: Cap and Ringo `cubic-bezier(.4,0,.2,1)`, Sprig `cubic-bezier(.42,0,.58,1)`. Until the iris starts the backdrop is opaque with no mask, so Today shows only through the hole (asserted frame by frame in Playwright). |
| 2 | Timing ran 60 to 200 ms ahead | (a) The cold-start rule ended the hold at max(ready, 160 ms), which is exactly 60 / 200 / 80 ms for Cap / Sprig / Ringo; the hold is now the storyboard's 220 / 360 / 240 ms. (b) The native side announced the reveal to the web layer and then polled a snapshot before dissolving the veil, so the web timeline ran 100 ms or more hidden under the opaque veil; `SceneDelegate.performLaunchReveal` now announces the reveal in the same turn the dissolve starts. t = 0 is stamped in the layout effect of the commit that starts the swap, not from the event and not from an animation frame (frame callbacks arrived hundreds of ms late in the shell). |
| 3 | Sprig's in-between frames were stretched and large | Superseded: there are no in-between flight frames any more (see the latest change). |
| 4 | Tap skip worked 1 time in 3, and was a hard cut | A tap before the swap has painted is remembered and skips as soon as it does; pointer-down, pointer-up and click all count. The exit was a 160 ms fade of the splash only, with Today's buddy popping into its slot; Today's buddy now fades in over the same window. Tested in unit tests and in Playwright, which samples both opacities per frame. **No simulator clip, see the findings.** |
| 5 | The dark pairs had no Figma row | Figma exported at 3x (`figma/<buddy>-beat<n>@3x.png`). The storyboards are light only, so the dark pairs show the same light tiles, with Figma's own dark frames for the hold (73:416, 73:480, 73:546) and Cap's landed beat (73:821). |
| 6 | Deep link lands on a greyed sheet | Intended: `mike://log?meal=lunch` opens the Log to Lunch sheet over Today. Once revealed the sheet is fully opaque (`deeplink-cap.mov`); the grey in the first clip was the old iris popping over the sheet's slide-in. |
| 7 | Playwright, re-record at 60 fps | 11 of 11 Playwright specs pass (stable over repeated runs; the timing checks are one-sided, running ahead of the storyboard fails, a late timer under machine load does not), `tsc` is clean, the splash unit tests pass. All clips re-recorded on the final build except Reduce Motion, whose code path did not change. |

## Files

| What | Files |
|---|---|
| Buddy openings, light and dark | `cap-light.mov`, `cap-dark.mov`, `sprig-light.mov`, `sprig-dark.mov`, `ringo-light.mov`, `ringo-dark.mov` |
| Reduce Motion (Cap, light) | `reduce-motion-cap.mov` |
| Deep-link cold start (Cap, light) | `deeplink-cap.mov` |
| Slow motion | every clip has a `-0.25x.mov` twin |
| Stills at the storyboard beats | `sim/<buddy>-<light or dark>-<n>-<beat>-<storyboard ms>ms.png`, `sim/reduce-motion-cap-light-*.png` |
| Figma vs sim pairs | `figma-vs-sim-<buddy>-<light or dark>.png` (Figma at 3x on the top row, sim underneath), `compose.mjs` |
| Figma exports | `figma/` |
| Recording and analysis scripts | `tools/` (set `SPLASH_QA_WORK`, `REPO`, `AGENT_DEVICE`) |

Clips are trimmed to 0.6 s before t0 and 2.0 s after, encoded at a constant 60 fps. The simulator recorder presents a variable 40 to 60 distinct frames per second, so the 0.25x twins are a real slow-down of those frames and look stepped.

## Measurements

**Smoothness**, longest gap between distinct presented frames from t0 to the end of the storyboard minus 150 ms, on the final build: Cap light 21 ms, Cap dark 51 ms, Sprig light 25 ms, Sprig dark 25 ms, Ringo light 28 ms, Ringo dark 23 ms. Deep link 72 ms (one stall at the iris). Several first attempts were rejected for stalls of 100 to 350 ms and re-recorded (the Mac was at a load of 20 to 100 for part of the session).

**Timing (JS and CSS, desktop WebKit, `tests/e2e/splash-motion.spec.ts`):** phase changes are timestamped exactly by a MutationObserver installed before the page loads; the squash starts at the storyboard hold, the iris and the landing start at their beats, the iris takes its storyboard duration to reach the screen corner with at least five intermediate frames, the buddy never moves more than a few px from where it started and is gone shortly after the iris starts, and the mascot layer stays hidden until the landing beat.

**Timing on the simulator:** t = 0 in the stills is derived from the wordmark exit, which starts exactly when the iris starts, so the iris beat lines up by construction; the hold and the landing are the checks. The wordmark's first visible pixel comes 7 to 145 ms after that t0. **Sprig's iris at 700 ms is still wider open than the tile in the simulator (roughly 50 to 100 ms ahead)** although the same check is on time in desktop WebKit; I did not tune that away.

## Findings

1. **The first round of clips ran a stale web copy.** The iOS project loads `native/ios/App/App/public`, filled by `npx cap copy ios`; I had rebuilt `native/web` but not copied it. This round copies it (`tools/rebuild.sh`). A second recording bug: the seeded localStorage had duplicate rows, so every clip showed Cap; the seed now clears the table first.
2. **Tap skip cannot be recorded on the simulator.** `agent-device press` is an XCUITest tap, and XCUITest waits for the app to be idle before it dispatches; the splash animates the whole time, so taps land after it is gone (once in three it happened to land inside). The native veil also swallows taps by design and I left that alone. The old tap-skip clips are removed because they were recorded on a stale build. The behaviour is covered by unit tests and Playwright (tap during the hold, tap before the swap paints, click only, and the crossfade of both opacities).
3. **The storyboard tiles contradict their own captions.** Cap's iris is captioned `cubic-bezier(.22,1,.36,1)` and Ringo's `(.2,.8,.2,1)`, both steep ease-outs, but the hole radii drawn in the tiles (150 pt at 440 ms for Cap, 300 pt at 450 ms for Ringo) are a fraction of what those eases give. I followed the tiles; the values above are fitted to them.
4. In this Debug sim build the native launch frame stays up 2 to 10 s before the dissolve, and the web layer starts t = 0 only when the dissolve starts. None of that wait is in the clips.
5. One unrelated unit test, `tests/mike-chat.test.ts` ("reports exact displayed recipe counts"), and under heavy load an App test that waits 5 s, fail in the full run; they pass alone and do not touch the splash.

## Not done

No TestFlight upload, no PR, v1.0 untouched.
