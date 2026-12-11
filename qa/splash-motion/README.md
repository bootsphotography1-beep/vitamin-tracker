# Launch splash: run9 (pinned iris clock, idle gate at the iris, Release build, every take kept)

Branch `t3/splash-motion`. Everything in `run9/` is from the iOS 27 simulator `Mike ad clips 393`, cold start each time, returning account, recorded with `agent-device record`. The web bundle is the production Vite build in both builds; **`run9/` is the native Release build, `run9/debug/` the native Debug build.** Storyboards: Figma file `qiuJYDqhPFgJT9stRGG80N`, 74:250 (Cap), 74:643 (Sprig), 74:1048 (Ringo). `run8/`, `run7/` and the older files in this folder are history.

## What was wrong, and what changed

The run8 clips showed the hole already open at its first frame (Cap dark: the splash to nearly full Today in one frame; Ringo light about 21%). Measured on the simulator, an animation started on an animation-frame callback is already about **40 ms** along in the first frame that shows it (the frame reaches the screen about two refreshes after the callback), and any stall between the style change and that frame adds to it: the compositor catches up with wall-clock time. The probe takes of run8 hid this because they were a different set of recordings from the clips.

1. **The iris clock is pinned to its own timeline** (`startPinnedIris`, `ColdStartSplash.tsx`). The five animations (four solid veil panels and the circular-hole tile, transforms only) are Web Animations created paused at 0. On an animation frame they are started with an explicit start time of the document timeline's time plus 40 ms (`COLD_START_IRIS_PRESENT_LATENCY_MS`), so the first frame that shows them is at 0. The first part of the ramp is hidden behind the ring and buddy (about 105 pt, 10% of the screen); while it runs a watchdog moves the start time on by any frame that arrives late, so a long commit or a stalled main thread costs the hole's clock the stall instead of making it jump. The ring, wordmark and buddy exits begin one animation frame later, so the first frame the hole is on screen is not also the heaviest commit of the opening. Engines without `element.animate` keep the declarative CSS animations.
2. **Nothing starts while Today is loading.** The old "open at 1.2 s if Today has painted even though the data is not ready" path is gone: an app that is not ready leaves the splash idle on its hold until it is, or until the 2.5 s hard cap crossfade. The idle gate (4 consecutive frames of at most 26 ms, checked from 110 ms before the iris beat, at most 400 ms late) now runs at the iris beat itself rather than at the end of the hold, because Today's mount can restart in the squash in between; a quiet app starts the iris on its exact time. Flight, land and the end of the splash are timed from the iris actually starting, so a held-back iris takes the landing with it.
3. The app chunk's import starts before the splash first renders (run8).

## The 18 takes

`takes9.sh` records 3 consecutive takes of each of the 6 buddy and theme combinations: one recording each, no filtering, no re-take, nothing dropped (the pass/fail below is reported, not used to select; the only thing the script waits for is a machine load average under 12, logged per take in `data/takes.log`). The published file of a take is the trim around the iris at **120 fps constant frame rate**: each frame the recorder presented lands in the slot nearest its time (within 4 ms), so a frame of the file is a frame the simulator showed and a step between frames is a step between presented frames. (A 60 fps file repeats or merges frames when the recorder presents at 40 to 60 fps, which inflates steps; the 60 fps versions are there for viewing: `*-60fps.mov`, and `*-0.25x.mov` is the slow-down.) The simulator recorder's mp4 carries unusable decode timestamps; ffmpeg needs `-fflags +igndts` to read it (without it some takes were trimmed at the wrong place and one iris was cut out of its clip, found and fixed during this run).

**Measurement** (`tools/clipfrac.py`, run on each published file): frames are decoded at 118 x 256 grey. The hole radius of a frame is the distance from the iris centre to the sixth-farthest revealed Today content pixel (cards, text and tab bar are spread over the whole screen); the area is the part of that circle on the screen as a fraction of the screen. Limits: the hole is hidden behind the splash's own ring, buddy and wordmark below about 105 pt, which is about 10% of the screen, so the first measurable frame is already 10% or more; "starting from 0" is therefore: the frame before the first measurable one is the splash and the first measurable one is within what the ideal ramp gives one frame later (the "ideal first" bound in the data). **Pass = that, and no step between consecutive presented frames larger than 15% of the screen.** The ideal ramp on the same Today steps 8 to 10 points per 16.7 ms frame, so a recorder gap of 33 ms alone gives 16 to 19.

## Results, Release build

![iris plot](iris-hole-plot-release.png)

| Take | Verdict | First measurable frame | Biggest later step | Frames | Longest gap |
|---|---|---|---|---|---|
| cap, light 1 | pass | 11% (r 111 pt) | 8 pts | 15 | 25 ms |
| cap, light 2 | pass | 12% (r 115 pt) | 13 pts | 21 | 17 ms |
| cap, light 3 | pass | 13% (r 121 pt) | 8 pts | 17 | 25 ms |
| cap, dark 1 | pass | 10% (r 107 pt) | 8 pts | 15 | 25 ms |
| cap, dark 2 | pass | 11% (r 112 pt) | 8 pts | 14 | 25 ms |
| cap, dark 3 | **FAIL** | 10% (r 106 pt) | 32 pts | 15 | 25 ms |
| sprig, light 1 | pass | 10% (r 106 pt) | 11 pts | 14 | 25 ms |
| sprig, light 2 | **fail** (0.5 pt over; fine for its frame gap) | 10% (r 106 pt) | 15 pts | 11 | 33 ms |
| sprig, light 3 | pass | 10% (r 106 pt) | 14 pts | 19 | 25 ms |
| sprig, dark 1 | pass | 10% (r 106 pt) | 11 pts | 14 | 17 ms |
| sprig, dark 2 | pass | 10% (r 106 pt) | 10 pts | 13 | 25 ms |
| sprig, dark 3 | **FAIL** | 13% (r 122 pt) | 20 pts | 10 | 25 ms |
| ringo, light 1 | pass | 13% (r 121 pt) | 10 pts | 15 | 17 ms |
| ringo, light 2 | pass | 14% (r 125 pt) | 9 pts | 13 | 25 ms |
| ringo, light 3 | pass | 15% (r 130 pt) | 9 pts | 13 | 25 ms |
| ringo, dark 1 | pass | 14% (r 125 pt) | 9 pts | 13 | 25 ms |
| ringo, dark 2 | pass | 14% (r 126 pt) | 12 pts | 13 | 25 ms |
| ringo, dark 3 | pass | 14% (r 126 pt) | 10 pts | 13 | 25 ms |

Pass: 15 of 18.

**The hole now starts from the splash in all 18 takes** (first measurable frame 10% to 15%, radius 106 to 130 pt, the first frame beyond the hidden zone; run8's clips had 24% to 58% in the bad takes). **15 of 18 pass.** The three that do not are mid-ramp, not at the start:

- Cap dark 3: the hole sits at 106 to 110 pt for 5 frames (about 40 ms) while the ring and buddy keep fading, then goes from 110 to 222 pt in one frame (32 points). The hole layer was not updated on screen for about 75 ms while other layers were, then caught up.
- Sprig dark 3: one step of 20 points in the middle of the ramp (a dropped frame).
- Sprig light 2: one step of 15 points (15.4) after a 33 ms recorder gap; it is over the limit by half a point and equals what the ideal ramp gives for that gap.

I did not find the cause of the first two. The pinned clock does not help here (the hole's animation time was running; its pixels were not presented), the same hole-only stall appeared in trial takes earlier in this round (Ringo light), a trial with a full-size hole tile was worse (first frames at 15% to 42%),, and it happens with the main thread idle by the gate's measure. A layer-specific presentation stall in the simulator's compositor (raster or texture upload of the hole tile when it first covers more than the ring) is my best guess, unconfirmed. Next things to try: draw the hole as a pre-decoded image layer instead of a gradient layer, and a larger present latency; I stopped because each trial costs about 10 minutes and a set of takes.

## Debug build, one take per combination

![iris plot debug](debug/iris-hole-plot-debug.png)

| Take | Verdict | First measurable frame | Biggest later step | Frames | Longest gap |
|---|---|---|---|---|---|
| cap, light 1 | pass | 12% (r 114 pt) | 8 pts | 15 | 25 ms |
| cap, dark 1 | pass | 11% (r 111 pt) | 8 pts | 14 | 25 ms |
| sprig, light 1 | pass | 10% (r 106 pt) | 10 pts | 14 | 25 ms |
| sprig, dark 1 | pass | 10% (r 106 pt) | 10 pts | 13 | 17 ms |
| ringo, light 1 | pass | 15% (r 129 pt) | 9 pts | 13 | 25 ms |
| ringo, dark 1 | pass | 15% (r 129 pt) | 9 pts | 13 | 25 ms |

Pass: 6 of 6.

## Two-sided timing checks, same build

`tests/e2e/splash-motion.spec.ts` (desktop WebKit, MutationObserver timestamps; squash, iris, flight and land within 60 ms of the storyboard in both directions, with the idle gate on, which is the only path that ships). Three consecutive full runs on the final source: 11 of 11 passed twice; once a fidelity spec needed its retry (the iris-end assertion on a loaded machine). The iris phase label is taken one frame before its beat (`COLD_START_IRIS_PREP_MS`) so that, with the animation frame and the label frame, it lands on it.

## Not redone

Reduce Motion, deep link, tap skip, the beat stills and the Figma pairs are from `run8/`. The code they exercise has changed since (the deep-link opening now takes the idle gate at its hold end; the iris engine), so they should be re-recorded before they are trusted again.

## Files

`<combo>-take<n>.mov` (120 fps, measured), `-60fps.mov`, `-0.25x.mov` for all 18; `data/<combo>-take<n>.json` (time and radius of every presented frame, ideal curve, verdict), `data/takes.log` (every take's result and the machine load); `iris-hole-plot-release.png`; `debug/` the same for the Debug build. Scripts: `tools/takes9.sh` (record), `tools/publish9.sh` (publish and measure), `tools/clipfrac.py`, `tools/plot9.mjs`, `tools/table9.py`; the older tools are the run8 ones (beacon and ring-pattern probe).
