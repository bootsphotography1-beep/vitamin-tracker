# Motion data for set and exercise logging

Researched 2026-12-23. No third-party platform lets Mike start a live workout on its device, so the path is: Mike runs the workout and reads live data.

## Capability matrix

"Live" means a third-party iOS app can get samples during the set.

| Source | Live motion | After the fact | Needs | Verdict |
|---|---|---|---|---|
| Apple Watch | Yes. Accel + gyro up to 100 Hz (`CMMotionManager`); 800 Hz accel / 200 Hz device motion in one batch a second (`CMBatchedSensorManager`, watchOS 10+, Series 8 / Ultra and later, check `is…Supported`) [1][2] | `CMSensorRecorder`: accelerometer only, 50 Hz, kept 3 days [3] | A watch app. Batched data needs an active `HKWorkoutSession` [1] | **Build this** |
| iPhone | Yes, accel + gyro, about 100 Hz [1][4] | none useful | App kept running; updates stop soon after backgrounding (developer report) [5] | Only for a phone strapped to the body; a pocket or bench phone misses most lifts |
| AirPods / headphones | Head motion on models with dynamic head tracking [1][6] | no | `NSMotionUsageDescription` (the app crashes without it) [6] | Head motion: pushups, maybe squats. Not arm work |
| Polar Verity Sense | Accel + gyro 52 Hz; up to 416 Hz in SDK mode, which turns off HR streaming [7] | offline recording | Polar BLE SDK [9] | Possible later; arm-worn, so it sees curls and presses |
| Polar H10 | Accel 25-200 Hz, no gyro [8] | - | Polar BLE SDK [9] | Chest strap: little signal for arm work |
| Generic BLE heart strap | None. The standard Heart Rate service carries HR and RR only | - | - | HR only (already built) |
| WHOOP | None documented. Only HR, over BLE broadcast [10] | REST API: recovery, sleep, strain, workouts; no continuous HR [10] | OAuth | No motion |
| Garmin | Only via a Connect IQ watch app (`registerSensorDataListener`; gyro needs API 3.3 and varies by watch) [11], or the Health SDK, which streams accelerometer to iOS [12] | Health API | Commercial use of the SDK needs a licence fee or minimum device order [12] | Not worth it now |
| Oura | None found | Cloud API summaries [13] | OAuth | No motion |
| Google Health / Fitbit | None; no accelerometer or gyro data type [14] | Synced data types, webhooks [14] | OAuth | No motion |
| HealthKit | No raw motion sample type | Workouts, HR and other samples | permission | Not a motion source |

Battery: none of the vendor pages above gives figures. Measure on a real watch.

## Recommended architecture

1. Mike on iPhone starts the workout; `startWatchApp` opens MikeWatch, which already runs a strength `HKWorkoutSession` for heart rate.
2. While a set is likely, the watch samples device motion: `CMBatchedSensorManager` where supported (200 Hz, about 1 s latency), else `CMMotionManager` at 50 Hz. Rep counting does not need 800 Hz.
3. Segmentation runs on the watch: low-pass, magnitude or dominant rotation axis, adaptive threshold, minimum rep interval, rest detection. `src/lib/train/motion/repSegmenter.ts` is the reference implementation; port it to Swift and test both on the same fixtures.
4. The watch sends only `SetMotionEvent`s over WatchConnectivity; the phone's `MikeMotion` plugin forwards them as `setMotion`.
5. `useMotionSetAssist` offers a suggestion. The person confirms it. Nothing is logged silently.

### Battery rules
- Sample only with a live workout and set assist on. Stop when the workout ends, pauses or is left idle.
- After a set, stop high-rate sampling; during rest drop to 25 Hz or off, and resume shortly before the rest timer ends.
- Batch, send events only (never samples), coalesce `rep` updates.
- No motion polling on the phone and no background sampling outside the workout session.

### Privacy
Raw samples stay in memory on the measuring device. They are not stored, synced or sent to analytics. Only the set the person confirms is saved, as an ordinary set.

## What exists today

Built (TypeScript, not wired to any screen):
- `src/lib/train/motion/motionTypes.ts`: `MotionSource`, `MotionSample`, `SetMotionEvent`.
- `src/lib/train/motion/repSegmenter.ts`: streaming segmenter. `ax/ay/az` is **total** acceleration (userAcceleration + gravity); feeding userAcceleration alone counts each rep twice.
- `src/lib/train/motion/useMotionSetAssist.ts`: no-op without the plugin.

Its thresholds are tuned on synthetic signals only. Expect real lifts (pauses, slow eccentrics, walking with a swinging arm, re-racking) to need tuning on recordings, and some exercises (leg press, leg curl) barely move the wrist at all. It does not identify the exercise.

Not built (native):
- Watch sampling and Swift segmenter. A new file needs an `project.pbxproj` entry (the project has no synchronized folders), so none was added.
- A `MikeMotion` Capacitor plugin with `startSetAssist`, `stopSetAssist` and the `setMotion` event.
- Messaging: `WCSession.default` has one delegate, and `WatchHeartRate.swift` is it. Send motion events through that channel (same token check), do not add a second delegate.
- The watch app only starts when the heart rate source is Apple Watch, and ends itself if heart rate stops for 2 minutes. Motion-only use needs that relaxed.
- `NSMotionUsageDescription` in the watch `Info.plist` (and the iOS one for iPhone or AirPods), plus localized strings.

## Wiring into Workout.tsx

```tsx
const assist = useMotionSetAssist(setAssistOn && workoutOnScreen);
// assist.liveReps: optional live counter on the current row.
// assist.suggestion: { reps, confidence, source, at }
```

- Add an opt-in "set assist" setting, default off; hide it unless `assist.available`.
- Show the suggestion on the next pending row inside the existing reveal motion: "8 reps?" with Confirm and Dismiss. Confirm writes reps through the same path as ticking a set; both call `assist.dismiss()`.
- Heart rate detection already logs sets (`logDetectedSet`). If it logged a row around `suggestion.at`, offer the reps for that row. Do not add a second set.
- Consider hiding suggestions under about 0.4 confidence.

## Sources
1. https://developer.apple.com/videos/play/wwdc2023/10179
2. https://developer.apple.com/documentation/coremotion/cmbatchedsensormanager
3. https://developer.apple.com/videos/play/wwdc2015/705/
4. https://developer.apple.com/forums/thread/813136
5. https://developer.apple.com/forums/thread/126045
6. https://developer.apple.com/documentation/coremotion/cmheadphonemotionmanager
7. https://github.com/polarofficial/polar-ble-sdk/blob/master/documentation/products/PolarVeritySense.md
8. https://github.com/polarofficial/polar-ble-sdk/blob/master/documentation/products/PolarH10.md
9. https://github.com/polarofficial/polar-ble-sdk
10. https://developer.whoop.com/docs/developing/support
11. https://developer.garmin.com/connect-iq/core-topics/sensors
12. https://developer.garmin.com/health-sdk/overview/
13. https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API
14. https://developers.google.com/health/data-types
