# Launch splash: motion handoff for the Codex thread

Branch `t3/mike-v7-build`. Source spec: `/Users/fin/Desktop/mike-designs/splash/spec.md` (the Ui Designer's; sections 3, 5, 6, 7, 12 and 13 decide). Claude did the Figma, the native static launch screen and the figure-picking logic. **No splash animation code is written.** Everything below is what to build. All timings are **proposed** by the spec (the only reference numbers are Duolingo's launch, from `Appllama/top-welcome-screens` MOTION_SPEC: blink 0.400 to 0.567 s, face shrinks 0.900 to 1.033 s, circular mask opens 1.133 to 1.233 s) and are tuned on a device.

Rules: sentence case, no all caps, only transform and opacity animate (plus the iris radius), no `filter: blur` on the exit, no haptic, no analytics event (if one is added later it carries only the launch type, never the buddy), health data never involved. No TestFlight upload, do not touch v1.0, no PR.

## 1. What is already built

| Done | Where |
|---|---|
| Native ground is now the v7 ground: **#FFFFFF light, #000000 dark** in the colour set, the storyboard's named colour and `launchCanvasColor` (the veil and window), so the native frame, veil and web agree. It had been Bone Mono paper #F4F5F6 / #0E1012 in the storyboard and #F4EFE7 / #12100E in the veil, a mismatch | `native/ios/App/App/Assets.xcassets/LaunchCanvas.colorset`, `Base.lproj/LaunchScreen.storyboard`, `SceneDelegate.swift` |
| The native frame stays the original 176 pt 28-segment ring with the original green M character inside (the images are unchanged; they are transparent, so only the ground moved) at centre x, centre y minus 27, no wordmark | `LaunchRingMark.imageset`, `LaunchRingMarkVeil.imageset` |
| Who stands in the ring: `pickSplashFigure` / `readSplashFigure` (reads `mike.v7.buddy` and the Settings switch synchronously) returns the picked buddy, or `"mark"` before a buddy is picked or when Show buddy on Today is off | `src/lib/splashFigure.ts` |
| The web splash exposes `data-figure` and `data-flies-to-perch` and renders the buddy art stacked over the M in the same 104 pt box at **opacity 0**, so the first web frame is the M exactly like the native frame | `src/components/ColdStartSplash.tsx`, `src/styles/cold-start-splash.css` (`.cold-start-splash__buddy`) |
| Web splash ground falls back to #FFFFFF (it was #F4F5F6) | `cold-start-splash.css` |
| Tests | `tests/splash-figure.test.ts` |

Why the native frame is always the M: iOS draws `LaunchScreen.storyboard` before any app code runs and caches it, so it cannot know the buddy. The buddy arrives in the web layer (section 3, beat 0).

## 2. Figma (file `qiuJYDqhPFgJT9stRGG80N`, page "Splash v1")

Open a node with `https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=<id with : replaced by ->`. Frames are 402 x 874; storyboard tiles are the same scenes at 0.398.

| What | Node |
|---|---|
| 01 Native launch frame (ring + original M, no wordmark), light / dark | `73:3` / `73:344` |
| 02 Hold, Cap, light / dark | `73:75` / `73:416` |
| 02 Hold, Sprig, light / dark | `73:139` / `73:480` |
| 02 Hold, Ringo, light / dark | `73:205` / `73:546` |
| 06 Landed in the header perch (Cap), light / dark | `73:685` / `73:821` |
| 07 First launch (the M stays), light / dark | `73:271` / `73:612` |
| Storyboard Cap (1.10 s) | `74:250` |
| Storyboard Sprig (1.20 s) | `74:643` |
| Storyboard Ringo (0.99 s) | `74:1048` |
| Storyboard Reduce Motion | `74:1453` |
| Storyboard first launch, skip, deep link | `74:1648` |
| The original M (the landing `mike-3d.svg`) light / dark, editable vectors | `Original M (light)`, `Original M (dark)` on the page |

Originals pulled from git and the iOS assets are in `qa/splash-v1/original/`: the launch ring + M images, the original app icon (`141b78f7`, the green M with glasses on a dark ground) and the landing `mike-mark.png`.

Figma-vs-simulator images: `qa/splash-v1/figma-vs-sim-*.png`.

## 3. Choreography (t = 0 is `mike:launch-reveal`, the moment the native veil starts to lift)

| Beat | What happens |
|---|---|
| 0, before 0 (240 ms, repo) | The native veil dissolves onto an identical web frame (the M in the ring). **The buddy swap happens here:** the web M fades out and the picked buddy fades in, opacity only, 240 ms, the same ease-out, so the one dissolve reads as the M turning into the buddy. If `figure === "mark"` nothing swaps |
| 1 Hold | A still frame. Wordmark letters blur in (repo, about 400 ms) |
| 2 Anticipation squash | Feet planted (`transform-origin: 50% 100%`), a small drop |
| 3 Iris | A circular hole in the splash canvas grows from the ring centre (0 to 120% of the screen diagonal). The ring scales 1 to 1.35 and fades, so the ring is the opening edge. Wordmark fades out in 160 ms |
| 4 Flight | The figure flies to the header home slot P0 (46 pt): scale 104 to 46, arc, spring |
| 5 Land | A small squash on touch-down, then control passes to the mascot controller in state `home` |

### Per buddy (spec section 13; these override one shared timeline)

| Buddy | Total | Hold | Squash | Iris | Flight and spring | Land |
|---|---|---|---|---|---|---|
| Cap, upbeat bounce | 1.10 s | 0 to 220 | 220 to 340: scale (1.10, 0.86), down 5 pt, ease-in `cubic-bezier(.4,0,1,1)`; then 340 to 440 stretch (0.96, 1.06), up 6 pt, ease-out `cubic-bezier(.22,1,.36,1)` | 340 to 700 (360 ms); ring over 240 ms | 420 to 920, 32 pt arc, rotate 0, -6, 0 degrees, spring 0.26 / 0.50 | 920 to 1100: squash (1.12, 0.88) over 70 ms, rebound up 6 pt over 110 ms, spring 0.26 / 0.50 |
| Sprig, gentle float | 1.20 s | 0 to 360, breathe 1 to 1.015 | 360 to 500: (1.03, 0.94), down 2 pt, rotate -2 degrees, ease-in-out | 500 to 960 (460 ms), `cubic-bezier(.65,0,.35,1)`; ring over 300 ms | 580 to 1080, 40 pt arc with a slight S drift, rotate -2, +3, 0, spring 0.34 / 0.65 (no overshoot) | 1080 to 1200: squash (1.04, 0.95) over 120 ms, spring 0.34 / 0.65 |
| Ringo, focused snap | 0.99 s | 0 to 240 | 240 to 330: (1.04, 0.93), down 3 pt, ease-in | 330 to 650 (320 ms), `cubic-bezier(.2,.8,.2,1)` (repo `--mike-ease-standard`); ring over 200 ms | 380 to 860, 10 pt arc, no rotation, spring 0.28 / 0.70 | 860 to 990: (1.05, 0.94) over 60 ms, no rebound, spring 0.28 / 0.70 |

Springs are SwiftUI `response / dampingFraction`; generate CSS `linear()` easings (the same helper as the onboarding buddy move), with `cubic-bezier(.22,1,.36,1)` where `linear()` is missing. Frame-by-frame tiles with the transforms are in the three storyboards. Art is flat (one pose per buddy), so every move is a whole-image transform; origin for squash is the feet, for rotate the body centre. A blink and arms pulling in need the layered Mascot v1 rig (`src/components/mascot/renderers/svg/rigSvg.ts`); until then skip them.

## 4. Handoff into the header perch

- Measure the P0 slot **once** before beat 4 with `getBoundingClientRect` on `[data-mascot-home]` (the empty soft perch `DiaryScreen` renders while the buddy is shown; `src/styles/mascot.css` `.mk-home-perch`). The spec calls it `[data-buddy-home]`; the repo name is `data-mascot-home`. One layout read, never per frame. Use `useMascotWorld().home` (`src/components/mascot/mascotWorld.ts`) if it is already measured.
- Render the flying buddy in a fixed overlay above the splash canvas; animate `transform: translate3d()` + `scale()` only. Layer order top to bottom: native veil (until it dissolves), buddy overlay, splash canvas with the iris mask, Today. The overlay ignores taps; the canvas swallows them until the splash is gone.
- Landing state: slot P0, **46 pt**, feet on the slot's bottom edge, front, lean 0, pupils centred, pose `rest`, scale 1, rotation 0. The splash overlay removes its copy in the **same commit** that `MascotLayer` mounts its buddy at P0 (`src/components/mascot/MascotLayer.tsx`, `ART_BOX` 67 and the home rect), so exactly one buddy is ever on screen. Hand over in state `home`, not `settled`.
- Skip the mascot's "App opened: waves for 1.2 s" hello on a launch that played the splash. The landing is the hello.
- Today underneath must be mounted and painted before beat 3 (the `onReady` two-frame signal in `AppBootstrap`). The header slot stays empty (reserved) until the buddy lands, so the greeting never shifts.

## 5. Cold-start rule: at most about 1.2 s, never delay a ready app

| Case | Behaviour |
|---|---|
| App ready in time | Full sequence from reveal |
| Ready before 300 ms | End the hold at max(ready, 160 ms) and start beat 2; beats 2 to 5 keep their durations (shortest run about 0.98 s) |
| Ready during beats 2 to 4 | No change |
| Data not ready at the open time | Hold the still frame, max wait 1.2 s from reveal, then open onto Today's own loading or empty state if it has painted; if Today has not painted at all, hard cap 2.5 s, then crossfade. Never open onto a blank canvas (a past bug) |
| Tap | Jumps to a 160 ms crossfade to Today with the buddy in its slot; the tap is swallowed by the overlay |
| Clock | Beat times count from `mike:launch-reveal`, never from process start. If the system launch screen already ran long, do not add a hold |
| Warm launch or resume | No splash (`coldStartDone` per JS context) |
| Deep link or notification cold start | Compressed: hold 160 ms, no squash, iris and flight at 0.75 x speed, about 0.8 s |
| First native launch (no buddy yet) | The M stays. Keep the existing hand-off: the ring glides onto the Welcome's ring (350 ms, up to 3 s wait), no iris, no flight |
| Web, not in the iOS shell | No veil; t = 0 is the splash's first paint; same beats |

## 6. Reduce Motion

Static hold (ring and figure, wordmark, no sweep, no hop, no blink), then one **200 ms** opacity crossfade from splash to Today when the app is ready (and at least 300 ms after reveal). The buddy is simply in its slot. No squash, iris or flight. The veil is removed with no fade (repo). Re-read `useReducedMotion` live; if it turns on mid-flight, finish with the 200 ms crossfade. Figma `74:1453`.

## 7. The iris, and the perf rules

- Splash canvas with `mask-image: radial-gradient(circle at 50% calc(50% - 27px), transparent var(--iris-r), #000 calc(var(--iris-r) + 1px))`, animating `--iris-r` registered with `@property` as `<length>`. Fallback if `@property` is missing: an SVG `<mask>` with a `<circle>` whose `r` is animated by WAAPI. Avoid `clip-path` animation on large layers if it repaints (verify on a device).
- Only `transform` and `opacity` (plus the mask radius). Set `will-change` on the figure and canvas **before** beat 2 (the repo saw a 60 to 70 ms stall when layers were created at the glide's start). Inline the buddy SVGs in the entry chunk; no Rive or Lottie for the splash. Drop the old exit blur (8 px, a full-screen pass).
- Keep the veil handshake unchanged: `mikeFirstPaint` "splash", `mike:launch-reveal`, `__mikeLaunchReveal`. The veil lifts only after the web splash paints (the 44 px snapshot check, polled every 50 ms up to 16 times), with the 1 s and 4.5 s fallbacks.

## 8. Files and hooks to touch

- `src/components/ColdStartSplash.tsx` and `src/styles/cold-start-splash.css`: the swap, hold, squash, iris, flight, land, skip, Reduce Motion. State is already there: `figure`, `buddy`, `phase`, `reduced`, `revealed`, `armed`, `handing`.
- `src/lib/splashFigure.ts`: use `splashFliesToPerch(figure)` to decide whether beats 4 and 5 run.
- `src/components/mascot/MascotLayer.tsx`, `mascotWorld.ts`: the landing handoff and the P0 rect.
- `src/main.tsx` (routing of the splash) and `src/AppBootstrap.tsx` (`onReady`).
- `native/ios/App/App/SceneDelegate.swift` (the veil and the reveal): no change expected beyond the colour already done.
- Hooks: `useReducedMotion`, the `linear()` spring helper from the onboarding work, `getBuddyPrefs`.
- Tests: extend `tests/splash-figure.test.ts` with timeline assertions (skip, max wait, Reduce Motion, warm launch) and the pixel-diff acceptance check below.

## 9. Acceptance checks

| Check | Pass |
|---|---|
| Native = web first frame | Storyboard, veil and web first frame screenshots overlay with no visible shift, same ground in light and dark |
| Buddy swap | Only while the veil dissolves; a 0.25 x recording shows no second change after |
| Length | Reveal to buddy landed at most 1.2 s on an iPhone 12-class device when the app is ready |
| Never delays | If Today is ready at reveal, the open starts by 300 ms |
| Skip | A tap during any beat reaches Today within 160 ms |
| Reduce Motion | No squash, iris or flight; one 200 ms crossfade |
| Warm or resume | No splash |
| Perch | The buddy sits exactly in the 46 pt P0 slot; the greeting does not move |
| Copy | The only text is the "Mike" wordmark, sentence case |

Open items from the spec's section 10 that Fin has answered through the decisions in section 12: keep the ring, v7 white and black ground, the original M as the fallback figure, keep the wordmark (Satoshi 700; the Figma wordmark is Satoshi 600 outlines, set it 700 in code), M shown with the buddy off, no haptic, compressed splash on deep links.

## 10. How the comparison images were made

The system launch screen cannot be screenshotted reliably in the simulator (the launch image is gone before a screenshot lands, and a debugger-wait shows black). So `qa/splash-v1/` holds two honest stand-ins, made by `qa/splash-v1/capture.mjs`:

- `figma-vs-sim-native-{light,dark}.png`: the Figma native frame next to the **shipped `LaunchRingMark` image** placed exactly as the storyboard places it (176 pt, centre x, centre y minus 27) on the new ground. They match.
- `figma-vs-web-first-frame-{light,dark}.png`: the Figma native frame next to the web splash's first paint on a returning cold start. It shows two differences for the motion work to close: the web ring already has its sweep head running and the "Mike" wordmark is already blurring in. While the veil is up the web splash is paused (`is-awaiting-reveal`), so its first visible frame should equal the native frame; keep it that way and start the wordmark and sweep at t = 0.

A real device launch recording (native frame to web frame, 0.25 x) is part of the acceptance checks in section 9.
