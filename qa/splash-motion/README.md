# Launch splash: QA fixes, simulator recordings and Figma pairs

Branch `t3/splash-motion`. Simulator: `Mike ad clips 393` (iOS 27), a Debug build of the code in this commit, cold start each time, returning account. Figma file `qiuJYDqhPFgJT9stRGG80N`, page "Splash v1". The storyboards (74:250 Cap, 74:643 Sprig, 74:1048 Ringo) are the source of truth.

## What changed in the code, per QA item

| # | QA finding | Fix |
|---|---|---|
| 1 | The iris was a 2 to 4 frame pop, and Today showed during squash and iris | The mask was never the problem (an `@property` mask and an SVG mask both grow smoothly on this WebKit, checked in a probe page on the sim). The iris ran to 120% of the screen diagonal on a steep ease-out, so it covered the screen in a fraction of its duration. It now ends exactly at the farthest screen corner (`computeIrisEndRadiusPx`: distance from the ring centre to the farthest corner, +2%), with eases fitted to the hole radii in the tiles: Cap and Ringo `cubic-bezier(.4,0,.2,1)`, Sprig `cubic-bezier(.42,0,.58,1)`. Until the iris starts, the backdrop is opaque with no mask, so Today shows only through the hole (asserted frame by frame in Playwright). |
| 2 | Timing ran 60 to 200 ms ahead | Two causes. (a) The cold-start rule ended the hold at max(ready, 160 ms) when Today was ready, which is exactly the 60 / 200 / 80 ms for Cap / Sprig / Ringo; the hold is now the storyboard's 220 / 360 / 240 ms (`computeHoldEndMs`). (b) The native side announced the reveal to the web layer and then polled a snapshot before dissolving the veil, so the web timeline ran 100 ms or more hidden under the opaque veil. `SceneDelegate.performLaunchReveal` now announces the reveal in the same turn the dissolve starts. t = 0 is stamped in the layout effect of the commit that starts the swap, not from the event and not from an animation frame (frame callbacks arrived hundreds of ms late in the shell). |
| 3 | Sprig's in-between frames were stretched and large | The flight used a spring that was done in about 60% of the window, so the buddy snapped to the perch and the in-betweens did not match the tiles. The flight easing (position and scale together, uniform scale) is now fitted to the tile geometry: Sprig has done 12% of the flight at 24% of its time and 70% at 64%, so `cubic-bezier(.42,0,.58,1)`; Cap `cubic-bezier(.4,0,.5,1)`; Ringo `cubic-bezier(.38,0,.6,1)`. A Playwright check samples the buddy's size every frame along the flight and compares it with the tile sizes (within 0.2 of the progress). |
| 4 | Tap skip worked 1 time in 3, and was a hard cut | A tap before the swap has painted is now remembered and skips as soon as it does; pointer-down, pointer-up and click all count. The exit was a 160 ms opacity fade of the splash only, with Today's buddy popping into its slot at full opacity; Today's buddy now fades in over the same window (`data-splash-fade`, opacity only). Tested in unit tests and in Playwright, which samples both opacities per frame. **No simulator clip, see the findings.** |
| 5 | The dark pairs had no Figma row | Figma exported at 3x (`figma/<buddy>-beat<n>@3x.png`). The storyboards are light only, so the dark pairs show the same light tiles, with Figma's own dark frames for the hold (73:416, 73:480, 73:546) and Cap's landed beat (73:821). |
| 6 | Deep link lands on a greyed sheet | Intended: `mike://log?meal=lunch` opens the Log to Lunch sheet over Today. Once revealed the sheet is fully opaque (`deeplink-cap.mov`, last second); the grey in the earlier clip was the old iris popping over the sheet's own slide-in. |
| 7 | Playwright, re-record at 60 fps | 11 of 11 Playwright specs pass, `tsc` is clean, and 5528 of 5529 unit tests pass (see the note below). All clips re-recorded. |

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

Clips are trimmed to 0.6 s before t0 and 2.0 s after. They are encoded at a constant 60 fps. The simulator recorder presents a variable 40 to 60 distinct frames per second, so the 0.25x twins are a real slow-down of those frames and look stepped.

## Measurements

**Smoothness**, longest gap between distinct presented frames from t0 to the end of the storyboard minus 150 ms: Cap light 27 ms, Cap dark 48 ms, Sprig light 22 ms, Sprig dark 22 ms, Ringo light 24 ms, Ringo dark 22 ms. Deep link 73 ms (a stall at the iris), Reduce Motion crossfade about 190 ms of consecutive 16 ms frames. Several first attempts were rejected for stalls of 100 to 300 ms and re-recorded.

**Timing (JS and CSS, desktop WebKit, every animation frame, `tests/e2e/splash-motion.spec.ts`):** the squash starts at the storyboard hold, the iris starts at its beat, the flight starts at its beat, the iris takes its storyboard duration to reach the screen corner with at least five intermediate frames, and the buddy's size along the flight matches the tiles. These are one-sided (ahead of the storyboard fails; late is machine load).

**Timing on the simulator:** t = 0 in the stills is derived from the wordmark exit, which starts exactly when the iris starts, so the iris beat lines up by construction and the other beats are the checks. The wordmark's first visible pixel comes 7 to 145 ms after that t0 (Cap 92 / 7 ms, Sprig 145 / 94 ms, Ringo 112 / 75 ms, light / dark). In the pairs the hold, the squash and the landing match the tiles; **Sprig's iris at 700 ms and its flight at 900 ms are still roughly 50 to 100 ms ahead of the tiles in the simulator** (the iris is further open, the buddy has already landed where the tile has it at 70%), although the same checks are on time in desktop WebKit. I did not tune that away.

## Findings

1. **Every earlier recording came from a stale web copy.** The iOS project loads `native/ios/App/App/public`, filled by `npx cap copy ios`; I had rebuilt `native/web` but not copied it, so the first round of clips ran older code. This round copies it (`tools/rebuild.sh`). A second recording bug: the seeded localStorage had duplicate rows, so every clip showed Cap; the seed now clears the table first. The Sprig and Ringo clips here are really Sprig and Ringo.
2. **Tap skip cannot be recorded on the simulator.** `agent-device press` is an XCUITest tap, and XCUITest waits for the app to be idle before it dispatches; the splash animates the whole time, so taps land after it is gone (once in three it happened to land inside). Taps through the native veil are also swallowed by the veil by design, so I left it as is. A desktop-WebKit clip was no better (Today mounts as the hold ends, so the skip faded to a blank frame). The old tap-skip clips are removed because they were recorded on the stale build. The behaviour is covered by the unit tests and the Playwright specs (tap during the hold, tap before the swap paints, click only, and the crossfade of both opacities).
3. **The storyboard tiles contradict their own captions.** Cap's iris is captioned `cubic-bezier(.22,1,.36,1)` and Ringo's `(.2,.8,.2,1)`, both steep ease-outs, but the hole radii drawn in the tiles (150 pt at 440 ms for Cap, 300 pt at 450 ms for Ringo) are a fraction of what those eases give. The flight captions are springs that are done in 60% of the window, but the tile buddy is 75% of its size at 44% of the flight for Cap. I followed the tiles, as asked, and the values above are fitted to them.
4. The splash's first beats in the shell depend on the main thread: in this Debug sim build the native launch frame stayed up 2 to 10 s before the dissolve, and the web layer starts t = 0 only when the dissolve starts. None of that wait is in the clips.
5. One unrelated unit test, `tests/mike-chat.test.ts` ("reports exact displayed recipe counts"), fails in the full run and passes alone; it does not touch the splash.

## Not done

No TestFlight upload, no PR, v1.0 untouched.
