# Launch splash: simulator recordings and Figma pairs

Branch `t3/splash-motion`, code at `e59066fb`. Everything here was recorded on the iOS Simulator `Mike ad clips 393` (iPhone, iOS 27) from a Debug build of that commit, cold start each time, on a returning account (seeded `mike.v7.buddy`). Figma file `qiuJYDqhPFgJT9stRGG80N`, page "Splash v1".

## Files

| What | Files |
|---|---|
| Buddy openings, light and dark | `cap-light.mov`, `cap-dark.mov`, `sprig-light.mov`, `sprig-dark.mov`, `ringo-light.mov`, `ringo-dark.mov` |
| Reduce Motion (Cap, light) | `reduce-motion-cap.mov` |
| Deep-link cold start (Cap, light, `mike://log?meal=lunch`) | `deeplink-cap.mov` |
| Tap skip (Cap, light) | `tap-skip-cap.mov` |
| Slow motion | every clip has a `-0.25x.mov` twin |
| Stills at each storyboard beat (hold, squash, iris, flight, land, home), light and dark | `sim/<buddy>-<light or dark>-<n>-<beat>-<ms after t0>ms.png`, `sim/reduce-motion-cap-light-*.png` |
| Figma vs sim pairs | `figma-vs-sim-<buddy>-light.png` (Figma storyboards 74:250 Cap, 74:643 Sprig, 74:1048 Ringo on the top row, sim underneath), `figma-vs-sim-<buddy>-dark.png` (sim only: the storyboards are light only) |
| Figma storyboard exports used for the pairs | `figma/storyboard-{cap,sprig,ringo}.png` (1x, so each tile is 160 px wide) |
| How it was made | `compose.mjs` (the pairs), `tools/` (record, analyse, stills, trim; set `SPLASH_QA_WORK` and `REPO`) |

Every clip is trimmed to start 0.5 to 0.6 s before t0 and to end 1.2 to 2.0 s after it. **t0 is the first frame of the buddy swap and the wordmark**, i.e. the moment the native veil dissolve starts, not process launch (the clip starts of the recordings were 5 to 14 s before that, while the native launch frame sat on screen waiting for the web layer). Clips are encoded at a constant 60 fps; the recorder itself delivers a variable 40 to 60 presented frames per second, so the 0.25x twins show duplicated frames and look stepped.

## Smoothness (presented frames, t0 to the end of the storyboard minus 150 ms)

| Clip | t0 to iris open | Longest gap between distinct frames |
|---|---|---|
| Cap light | 227 ms | 22 ms |
| Cap dark | 193 ms | 24 ms |
| Sprig light | 317 ms | 25 ms |
| Sprig dark | 247 ms | 26 ms |
| Ringo light | 152 ms | 34 ms |
| Ringo dark | 207 ms | 53 ms (one frame at t0 + 137 ms) |
| Deep link | 60 ms | 39 ms |

About half of the recording attempts were rejected and re-recorded: a presented-frame gap of 170 to 850 ms inside the opening (the Mac was at a load average of 60 to 300 for part of the session; I only recorded when the 1 minute load was under 25), or the splash falling outside the recording. The clips here are the clean ones. The recordings were checked with `tools/an.sh` (frame gaps) and by eye on contact sheets.

## Findings and deviations

1. **The opening runs earlier than the storyboard times.** With Today already ready, the cold-start rule ends the hold at max(ready, 160 ms), so Cap runs 60 ms, Sprig 200 ms and Ringo 80 ms ahead of the storyboard's nominal times. On top of that the iris opens 50 to 100 ms sooner after the first visible swap frame than the schedule says (the origin is stamped when the reveal event arrives; the swap paints a little later). The stills are therefore picked by measured events (hold = t0 + 100 ms, squash = last frame before the iris, iris = first frame where Today shows, flight, land and home = iris start plus the storyboard's offset), not by the storyboard's clock.
2. **Cap's iris reads as a pop.** The spec gives Cap's iris `cubic-bezier(.22,1,.36,1)`, which opens about 80% of the radius in the first quarter of its 360 ms, so on screen it is 2 to 4 frames. The storyboard tile at 440 ms shows a 120 pt circle, which that ease does not produce at that time. I followed the spec's ease; if Mike wants the slower reveal the tile implies, the Cap `irisEase` is the one number to change.
3. **Native frame to web:** the native launch frame and veil stay up until the web layer has painted, and the swap, wordmark and dissolve start together (in dark the veil to web hand-off and the first swap frame land on the same video frame). In this Debug sim build that wait was 2 to 3.5 s after the app window appeared in light mode; none of it is in the clips.
4. **Reduce Motion:** the static hold shows the original M, because the reveal arrived late in this recording; then one opacity crossfade of 200 ms (8.80 s to 9.01 s on the raw clip), no squash, iris or flight, and the buddy is already in its header slot. Set with `defaults write com.apple.Accessibility ReduceMotionEnabled` on the sim and switched back off afterwards. There is no pair against storyboard 74:1453.
5. **Tap skip:** one of three attempts skipped the splash (in the other two the opening played out normally, so the taps did not land while it was armed). The clip shows the swap start, then Today with the buddy in its slot inside about two frames of a 160 ms crossfade. The `agent-device` tap takes 0.4 to 1.2 s to dispatch, so a tap train rather than one tap was used. The status bar shows a small "Safari" return link because Safari had been the last app in the sim; it is not part of the app. The Playwright spec measures the 160 ms skip properly.
6. **Deep link:** `agent-device open mike://log?meal=lunch` on a terminated app starts it cold without the "Open in Mike?" prompt. The clip shows the compressed opening (short hold, no squash, fast iris, buddy flies to the header) onto the Log to Lunch sheet, because that is what the link opens.
7. **Figma pairs are light only** and the Figma tiles are 1x exports (160 px wide), so they look softer than the sim stills. The dark images are simulator-only strips with the same beat labels.
8. The buddy lands in `[data-mascot-home]` through `handOffToMascot()` as before; nothing under `src/components/mascot/` changed.

## Not done

No TestFlight upload, no PR, v1.0 untouched.
