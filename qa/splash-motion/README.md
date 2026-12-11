# Launch splash: run8 (compositor-driven iris, no gate on the nominal path, tap skip that crossfades on the simulator)

Branch `t3/splash-motion`. Everything in `run8/` is from a Debug build on the iOS 27 simulator `Mike ad clips 393`, cold start each time, returning account, recorded with `agent-device record`. Storyboards 74:250 (Cap), 74:643 (Sprig), 74:1048 (Ringo) in Figma file `qiuJYDqhPFgJT9stRGG80N` are the source of truth for the beats. `run7/` and the older top-level files are history.

## What changed since run7

1. **The iris runs on the compositor.** The mask (`@property --iris-r` on a `mask-image`, repainted on the main thread) is gone. The hole is five transform animations on one timing function: four solid veil panels slide outwards from the iris centre and a half-size tile with a circular hole scales up between them (`cold-start-splash.css`, `ColdStartSplash.tsx`). Hole radius = tile scale x `--iris-end` / 2, where `--iris-end` is the farthest screen corner. Only transform and opacity animate.
2. **Quiet gate: removed from the nominal path.** An app that is ready by the hold's end opens the iris on the hold's exact end time, no gate, which is what the two-sided checks measure (they were always run on the path the gate was off for; there is now no other path). One gate is left, and only for an opening that was *held up waiting for the app* (ready later than the hold, so already off the storyboard): the iris waits for 3 calm frames, at most 300 ms (`whenMainThreadCalm`). Reason: such an opening starts the moment Today finishes mounting; if the main thread stalls on the frame that starts a compositor animation, its first presented frame is late and the hole jumps (measured on the simulator, see Findings 1).
3. **Tap skip crossfades.** A tap that arrives before Today has mounted is remembered and the crossfade starts when Today is there and the main thread has had 3 calm frames (a fade to an empty screen followed by Today popping in was the "cut"); the crossfade is linear (an ease-out spends a 160 ms fade in its first 2 or 3 frames).
4. **The app chunk's import starts before the splash first renders** (`main.tsx`), so Today can be ready by the hold's end.
5. Playwright: the tap-skip spec waits for Today to mount before tapping (as the native shell does); the fidelity checks read the hole from the tile's transform.

## Files (`run8/`)

| What | Files |
|---|---|
| Buddy openings, light and dark (60 fps) | `cap-light.mov`, `cap-dark.mov`, `sprig-light.mov`, `sprig-dark.mov`, `ringo-light.mov`, `ringo-dark.mov`, each with a `-0.25x.mov` twin |
| Per-frame hole-size plot, all six | `iris-hole-plot.png`, data in `data/iris-hole-<buddy>-<theme>.json` (time and radius of every presented frame) |
| Iris strips (30 fps) | `iris-strip-<buddy>-<theme>.png` |
| Stills at the storyboard beats | `stills/<buddy>-<theme>-<n>-<beat>-<ms>ms.png` (Home taken 250 ms after the storyboard's Home time, after the header face has faded in; for all six) |
| Figma vs sim pairs | `figma-vs-sim-<buddy>-<theme>.png` |
| Tap skip on the simulator, 60 fps and 0.25x | `tap-skip-cap.mov`, `tap-skip-cap-0.25x.mov`, `stills/tap-skip-cap-light-*.png`, `data/tap-skip-blend.txt` |
| Reduce Motion, deep link (Cap, light) | `reduce-motion-cap.mov`, `deeplink-cap.mov` (+ 0.25x twins), `stills/reduce-motion-cap-light-*.png` |
| Scripts | `tools/` (set `SPLASH_QA_WORK`, `REPO`, `AGENT_DEVICE`, `SIM`) |

## How the plots were made (the hole proof)

Two QA hooks, off unless a localStorage key is seeded (`addkey.sh`): `mike:qa:iris-probe` puts an 8 pt ring pattern directly under the splash, so the hole edge is visible whatever Today shows (Today is mostly blank canvas, which makes the real edge nearly invisible), and a small beacon square in the top-left corner whose colour is the splash phase, so a recording carries the JS clock. `mike:qa:splash-beacon` is the beacon alone, used for the published clips (painted over with the canvas colour in the files). `mike:qa:splash-tap-after-ms` fires a synthetic `pointerdown` on the splash that many ms after t = 0.

`tools/holesize.py` decodes the recorder's presented frames, takes the hole radius as the distance from the iris centre to the farthest pixel that differs strongly from the canvas, and checks, between 25% and 90% of the end radius, that the radius never decreases and that no stretch of presented frames shows less than 1.5% growth for more than 34 ms (two 60 Hz frames). The hole is hidden behind the splash's own ring and wordmark below 118 pt, so the first frames read 0 (hollow dots in the plot): that is not a plateau. The published clips are separate takes of the same scenario (the ring pattern would be in the picture), chosen with `tools/accept.py`.

| Clip | Growth frames | Longest plateau | Longest gap | Decreases | 25% to 90% |
|---|---|---|---|---|---|
| Cap light | 19 | 17 ms | 18 ms | 0 | 223 ms |
| Cap dark | 22 | 7 ms | 17 ms | 0 | 232 ms |
| Sprig light | 22 | 17 ms | 17 ms | 0 | 190 ms |
| Sprig dark | 16 | 7 ms | 15 ms | 0 | 180 ms |
| Ringo light | 10 | 25 ms | 28 ms | 0 | 207 ms |
| Ringo dark | 11 | 0 ms | 27 ms | 0 | 208 ms |

The simulator recorder presents a variable 40 to 120 frames a second, only when pixels change, so Ringo's short 320 ms iris has fewer presented frames than Cap's. All six pass: monotone, plateaus within two frames. 25% to 90% of the radius should take 65% of the duration for the linear buddies (234 ms Cap, 208 ms Ringo) and does.

## Timing

- **The shipping path is what the Playwright checks run** (squash, iris, flight and land within 60 ms of the storyboard in both directions, `tests/e2e/splash-motion.spec.ts`, desktop WebKit, MutationObserver timestamps). With the gate gone from that path there is no longer a setting they run in that differs from what ships. 11 of 11 pass; in the last three full runs one fidelity spec needed one retry (the block retries twice) on a machine at a load average of 12 to 29.
- **On the simulator** the beacon carries the JS clock into the clips: iris to land is 508 to 615 ms for Cap (schedule 580), 588 to 642 for Sprig (580) and 540 for Ringo (530), so the timers run on schedule within about 60 ms. The accepted clips are takes where the app was ready by the hold's end (the hold beacon was visible no longer than the nominal hold plus 40 ms before the squash), i.e. the iris starts on the storyboard time. **Takes where the app was not ready in time exist and are slower**: in the Debug app with the recorder running Today needs about 1 to 1.3 s after the reveal to mount, so the opening waits for it by design (max wait 1.2 s); 8 of the 14 visual takes of the final pass were rejected (the app was ready late, or the beacon was hidden by the veil). The old "Cap is 365 ms late" was mostly that, not the gate.

## Findings

1. **A compositor animation can still jump if the frame that starts it stalls.** Over three passes of probe takes (on three builds) 3 of 15 jumped: the hole's first presented frame was already 60 to 75% open (a Sprig light take on the first pass, a Cap light take on the second, and Cap light's first take on the final build: 7 growth frames, 25% to 90% in 120 ms instead of 223). The animation's clock starts when the style is resolved, the commit is late, and the compositor catches up. All three were ready-late openings (Today finishing its mount at the moment the iris starts). The calm-frames gate on that path, added after the second, did not prevent the third, so this is reduced, not eliminated; with the app ready by the hold's end (the nominal path) the other 12 takes were clean. The plots and clips are passing takes, and the failures are not in them; they are counted here so the pass rate is visible. Fully removing the case needs Today's mount kept off the opening, which touches the app shell.
2. **Tap skip on the simulator.** An XCUITest tap (`agent-device press`) waits for the app to be idle and so cannot land during an animated splash, so the clip uses the QA hook: a synthetic `pointerdown` on the splash 200 ms after t = 0, through the same React handler a finger uses. The skip waits for Today to mount (about 1 s later), then crossfades. The clip shows seven presented frames between 10% and 90% blended (`data/tap-skip-blend.txt`), rising evenly: 0.24, 0.36, 0.43, 0.56, 0.65, 0.74, 0.84, 0.95. The first 20 to 30 ms of the 160 ms fade are not in the recording (a stalled frame while Today finishes mounting), so it plays as about a 100 ms visible blend. Takes with the earlier ease-out showed only 2 to 4 blended frames.
3. **The native veil hides the first 100 to 250 ms of the JS timeline,** and the native launch frame stays up seconds in this Debug build; clips are trimmed around the opening. The beacon is painted by the main thread and lags the compositor-driven hole by 18 to 58 ms (median 37 ms); the stills' t = 0 uses that median.
4. The storyboard captions' easings still contradict their tiles for Cap and Ringo (kept linear, fitted to the tiles).
5. Unrelated failures in the full unit run under load (`tests/mike-chat.test.ts`, `onboarding-try-it`, `onboarding-connect-agent`, the recheck 600 ms perf guard): they pass alone and do not touch the splash.
6. The simulators `iPhone 18 Pro` (359EC926) and `Mike M2 QA iPhone 18 Pro` (F71364A2) belong to other runs and were left alone; the one used here is shut down. They load the machine, which is why the take selection (`tools/takes.sh`) waits for a low load average.

## Not done

No TestFlight upload, no PR, v1.0 untouched.
