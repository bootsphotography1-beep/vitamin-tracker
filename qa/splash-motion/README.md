# Launch splash: run10 (root cause of the mid-ramp jumps, a bitmap hole layer, measured on the published clips)

Branch `t3/splash-motion`. Everything in `run10/` is from the iOS 27 simulator `Mike ad clips 393`, cold start each time, returning account, recorded with `agent-device record`. The web bundle is the production Vite build in both native builds: **`run10/` is the native Release build, `run10/debug/` the native Debug build.** Figma stays the source of truth (storyboards 74:250 Cap, 74:643 Sprig, 74:1048 Ringo). `run9/` and older are history.

## Root cause (found before anything was changed)

Reviewer numbers for run 9 (revealed pixels per frame): cap dark 3 13% to 71%, ringo dark 2 42% to 61%, sprig dark 2 45% to 61%, ringo dark 3 42% to 57%. `tools/revealed.py` reproduces the metric (informative pixels = those that differ between the splash frame and the final settled Today frame; revealed = closer to Today than to the splash; full resolution, distinct presented frames, no radius) and gives 56.7, 18.2, 15.8 and 14.6 points on the same clips (14.0 for sprig dark 3 against 14.9), so the measurement matches. The radius-based measure of run 9 is not used any more.

I instrumented the app (QA flag `mike:qa:frame-log`: every animation frame, every stretch of 25 ms or more in which a 5 ms timer did not run, every phase change, the hole animation's time; `data` in `root-cause/`) and recorded 20 Release takes with it, 12 plain and 8 with a **controlled main-thread block** injected mid-ramp (QA flags `mike:qa:stall-ms`, `mike:qa:stall-at-ms`: a busy loop of 60 to 100 ms at 60 to 150 ms after the iris phase). Findings:

1. **The main thread does not stall the hole.** In the 3 takes where the injected block provably overlapped the hole's ramp (Sprig dark, blocks of 160 ms and 132 ms, and cap dark 2, 102 ms) the hole carried on opening through the block at normal speed: Sprig dark, block 160 ms: 35%, 50%, 62%, 73%, 79%, 84% ... 95% across it, biggest step 14.8 points; the main thread's animation frames stopped for those 160 ms while the video kept showing a growing hole. So the hole is compositor-driven (the layer animation does not wait for the main thread), and doing nothing on the main thread during the ramp (brief option b) would not change it. The natural main-thread blocks during the iris in the 12 plain takes are 33 to 47 ms (React commits at the iris and flight labels) and none longer than 60 ms; they do not line up with the big steps either (steps of 12 points or more: 2 of 5 had a main-thread frame gap of 30 ms or more nearby, against 24% of the smaller steps).
2. **The 15% gate sits at or below what a perfect animation shows under this metric.** The metric counts Today content, which is concentrated in the middle of the screen, so a hole that grows at a constant speed reveals about 12 to 17 points between two 60 Hz frames. The ideal ramp (the schedule's radius over time, on the same Today of each clip: median over the 3 takes):

| Combo | step per 8 ms | per 17 ms | per 25 ms | per 33 ms |
|---|---|---|---|---|
| cap, light | 6.6 | 13.0 | 19.1 | 24.8 |
| cap, dark | 6.1 | 11.9 | 17.3 | 22.3 |
| sprig, light | 8.7 | **16.9** | 24.4 | 31.5 |
| sprig, dark | 7.6 | 14.7 | 21.2 | 27.5 |
| ringo, light | 7.0 | 13.7 | 19.9 | 25.8 |
| ringo, dark | 6.8 | 13.3 | 19.2 | 24.8 |

   A frame the recorder does not capture doubles the step, and a Sprig light hole cannot pass a 15-point gate at 60 Hz even when it is perfect.
3. **The recorder captures about 78% of the display refreshes** (57% to 109% over the 20 takes, the hole's ramp measured on the video against 60 Hz refreshes). The main thread's own frame log has no block (no 5 ms timer stalled for 25 ms or more) at those moments (e.g. an instrumented ringo dark take: a step of 20.8 points between two video frames 17 ms apart, main-thread frames 30 and 37 ms apart shortly before and none stalled during): the extra progress is a refresh that was shown and not captured. The big steps of run 9 other than cap dark 3 (19, 15.7, 15.3, 14.9, 14.8) are of this kind: each is within what the ideal ramp gives for 25 to 33 ms of progress.
4. **The one real stall, cap dark 3 in run 9** (the hole stays at 106 to 110 pt for 5 frames while the ring and buddy keep fading, then goes to 222 pt in one frame, 57 points), was not reproduced in the 20 instrumented takes or the 24 final takes. It is a hole-only stall: other layers updated, the hole did not. The hole was a gradient layer (rasterised by the web process) that the animation scaled up; I cannot show a measurement that proves the rasterisation was the cause, and I say so; it is the explanation the evidence leaves (the hole's animation clock was running, the main thread was not blocked, other layers were updated), and it is what the change below removes.

## What changed

1. **The hole is a pre-rasterized bitmap layer** (brief option a; `src/assets/splash/iris-hole-light.png` and `-dark.png`, made by `tools/make-hole-texture.py`): a canvas-coloured square with the circle cut out, 1536 px, inlined, scaled by a single transform animation from a 20 pt hole (hidden behind the buddy) to 1 with `will-change: transform`. Nothing is rasterised while it opens, and nothing but transforms animates: no clip-path, no radius recalculation, no JS per frame. The four veil panels now start at the bitmap's start radius (`--iris-r0`) so the hole stays a circle (found in the first trial: panels starting at 0 under a bitmap starting at 20 pt cut the circle flat).
2. The pinned clock of run 9 stays (Web Animations created paused, started on an animation frame with a start time 40 ms ahead, the clock handed back any stall while the hole is still hidden: now until 24% of the ramp for the linear buddies and 32% for Sprig, which is where the hole leaves the ring) and so does the idle gate at the iris beat and the idle-until-ready rule.
3. Not done, on the evidence: no change to Today's mount or layout (option b) and no presented-frame timing (option c): the hole does not wait for the main thread and the metric steps are not stalls.
4. QA hooks (seeded localStorage keys, off in normal use): `mike:qa:frame-log`, `mike:qa:stall-ms`/`stall-at-ms`, the phase beacon, the ring-pattern probe, the tap hook.

## Method

`takes10.sh` records 3 consecutive takes of each of the 6 buddy and theme combinations: one recording each, nothing re-taken, filtered or dropped (it only waits for a machine load average under 10, logged per take in `data/takes.log`; the other simulators on this Mac were off this round). The published file is the trim around the iris **at the recording's own resolution (1178 x 2556), 120 fps constant frame rate, exactly 3.4 s**: 1.0 s before the last splash frame, the iris, settled Today, the last frame held if the recording ends sooner (run 9 had a 1.6 s clip). A frame of the file is a frame the simulator showed. `*-60fps.mov` and `*-0.25x.mov` are 590 px viewing copies. `tools/revealed.py` measures the published file: **gate = the first frame after the splash is at most 10% ("about 0": the first frame past the ring that hides the hole's first 105 pt is 1% to 9% under this metric; run 9's bad starts were 25% and more) and no step between consecutive distinct frames over 15 points.** It also reports the ideal ramp for the clip's own Today and which steps exceed what the ideal gives for the time that really passed (frame gap plus 8 ms of timestamp slack, plus 4 points).

## Results, Release build, 18 takes

![reveal plot](iris-reveal-plot-release.png)

| Take | Gate (first frame, no step over 15 pts) | First frame | Biggest step (its frame gap) | Ideal ramp at 60 Hz | Steps over the ideal for their gap | Clip |
|---|---|---|---|---|---|---|
| cap, light 1 | pass | 9.5% | 10.2 pts (8 ms) | 13.1 pts | 0 | 3.39 s |
| cap, light 2 | pass | 4.9% | 13.5 pts (17 ms) | 13.0 pts | 0 | 3.39 s |
| cap, light 3 | pass | 3.6% | 12.7 pts (17 ms) | 12.1 pts | 0 | 3.39 s |
| cap, dark 1 | pass | 2.9% | 12.6 pts (17 ms) | 12.5 pts | 0 | 3.39 s |
| cap, dark 2 | pass | 3.6% | 10.2 pts (8 ms) | 11.9 pts | 0 | 3.39 s |
| cap, dark 3 | pass | 3.2% | 11.3 pts (8 ms) | 11.9 pts | 0 | 3.39 s |
| sprig, light 1 | pass | 1.2% | 14.5 pts (17 ms) | 15.2 pts | 0 | 3.39 s |
| sprig, light 2 | **fail** | 3.1% | 15.9 pts (8 ms) | 16.9 pts | 0 | 3.39 s |
| sprig, light 3 | pass | 2.4% | 10.4 pts (8 ms) | 17.1 pts | 0 | 3.39 s |
| sprig, dark 1 | pass | 1.3% | 12.1 pts (17 ms) | 14.7 pts | 0 | 3.39 s |
| sprig, dark 2 | pass | 2.4% | 13.9 pts (17 ms) | 14.7 pts | 0 | 3.39 s |
| sprig, dark 3 | pass | 1.8% | 10.6 pts (8 ms) | 14.7 pts | 0 | 3.39 s |
| ringo, light 1 | pass | 5.9% | 10.0 pts (17 ms) | 13.7 pts | 0 | 3.39 s |
| ringo, light 2 | pass | 5.0% | 13.4 pts (17 ms) | 13.7 pts | 0 | 3.39 s |
| ringo, light 3 | pass | 8.0% | 14.1 pts (17 ms) | 13.6 pts | 0 | 3.39 s |
| ringo, dark 1 | pass | 3.9% | 14.1 pts (17 ms) | 13.3 pts | 0 | 3.39 s |
| ringo, dark 2 | pass | 2.8% | 11.0 pts (8 ms) | 13.3 pts | 0 | 3.39 s |
| ringo, dark 3 | pass | 3.4% | 12.7 pts (25 ms) | 13.3 pts | 0 | 3.39 s |

Literal gate: 17 of 18 pass. No step beyond what the ideal ramp gives for its frame gap (the recorder's timestamps are good to about 8 ms), and a first frame under 10%: 18 of 18.

**Gate: 17 of 18 pass; no jump. The one failure is Sprig light 2 with 15.9 points, where the ideal ramp itself gives 16.9 points for a 17 to 25 ms frame gap** (Sprig light's ideal step at 60 Hz is 16.9 on its own Today, above the gate). The biggest step of any take is 15.9; run 9's was 56.7. No take shows a hole that has already opened at its first frame (first frame 1.2% to 9.5%), none dips after reaching 90%, and every clip is 3.39 s.

## Debug build, 6 takes

![reveal plot debug](debug/iris-reveal-plot-debug.png)

| Take | Gate (first frame, no step over 15 pts) | First frame | Biggest step (its frame gap) | Ideal ramp at 60 Hz | Steps over the ideal for their gap | Clip |
|---|---|---|---|---|---|---|
| cap, light 1 | pass | 4.0% | 9.5 pts (8 ms) | 12.1 pts | 0 | 3.39 s |
| cap, dark 1 | pass | 2.9% | 12.9 pts (17 ms) | 12.6 pts | 0 | 3.39 s |
| sprig, light 1 | pass | 1.1% | 14.6 pts (17 ms) | 15.3 pts | 0 | 3.39 s |
| sprig, dark 1 | pass | 1.6% | 14.7 pts (17 ms) | 15.6 pts | 0 | 3.39 s |
| ringo, light 1 | pass | 4.3% | 14.4 pts (25 ms) | 13.7 pts | 0 | 3.39 s |
| ringo, dark 1 | pass | 2.5% | 9.4 pts (17 ms) | 13.3 pts | 0 | 3.39 s |

Literal gate: 6 of 6 pass. No step beyond what the ideal ramp gives for its frame gap (the recorder's timestamps are good to about 8 ms), and a first frame under 10%: 6 of 6.

## Re-recorded on the final Release build

- **Tap-skip crossfade** (`tap-skip-cap.mov`, `-0.25x`, `data/tap-skip-blend.txt`, `stills/tap-skip-cap-light-*`): the QA hook fires a synthetic pointerdown 200 ms after t = 0 (an XCUITest tap cannot land during the animated splash). Four takes, blended frames between 10% and 90%: 6, 6, 5, 8; the clip is the one with 8 (0.40, 0.50, 0.57, 0.64, 0.70, 0.77, 0.82, 0.90, then 0.94).
- **Reduce Motion** (`reduce-motion-cap.mov`, stills): the mark, the buddy swap, a 200 ms crossfade to Today with the face fading in. Two takes, the first used.
- **Deep link** (`deeplink-cap.mov`): no squash, 160 ms hold, the Log sheet opaque once revealed. Two takes, the first used.
- **Beat stills and Figma pairs** (`stills/`, `figma-vs-sim-<buddy>-<theme>.png`, `iris-strip-*`, `<combo>-beats.mov` and `-0.25x`): one beacon take per combination, anchored on the iris beacon minus the compositor lag (the median 37 ms of run 8); each combination's first take was accepted (the app ready by the hold's end and recorder frames at most 40 ms apart through the iris). The Home still is taken 250 ms after the storyboard's Home time, after the face has faded in. These are not the 18 gated takes.

## Timing checks, same build

`tests/e2e/splash-motion.spec.ts` (desktop WebKit, MutationObserver timestamps, squash, iris, flight and land within 60 ms of the storyboard in both directions, idle gate on): the web bundle that was recorded and the one tested are the same (identical asset hashes). Three consecutive full runs on the final source: 11 of 11, 11 of 11, 11 of 11 with no retry. Earlier in the round, on intermediate sources, 4 of the 9 runs between the bitmap change and the last fix needed one retry: twice a sample in the frame before the landing label already showed the first step of the mascot fade (the fade starts in the landing timer, the label follows on React's next flush; the check now allows that frame), and three times one sample of the hole's computed transform read the rest value in the last frame of the ramp in desktop WebKit (the check now ends at 90% of the hole; none of the 24 clips shows a dip after the hole passes 90%). Full unit suite: 260 files, 5532 tests passed.

## Not done

- No Instruments trace: it cannot be driven from here; the in-app frame log and the controlled blocks above are the timeline evidence.
- The 15-point gate cannot be met by Sprig light by construction (table above); the schedule is Figma's and was not changed.

## Files

`<combo>-take<n>.mov` (full resolution, 120 fps, measured), `-60fps.mov`, `-0.25x.mov` for all 18; `data/<combo>-take<n>.json` (time and share of every distinct frame, ideal steps, verdicts), `data/takes.log`; `iris-reveal-plot-release.png`; `debug/` the same for Debug; `root-cause/` (frame logs, measurements and logs of the 20 instrumented takes); the extras above. Scripts: `tools/takes10.sh` (record), `tools/publish10.sh` (publish and measure), `tools/revealed.py`, `tools/plot10.mjs`, `tools/table10.py`, `tools/extras10.sh`, `tools/correlate.py`, `tools/make-hole-texture.py`.
