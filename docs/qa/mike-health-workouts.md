# Mike on iPhone · Apple Health workouts

## What a WHOOP user can expect

In the base build, Apple Health can inform Mike’s activity estimate. Train only shows sessions logged in Mike. For a lifting history, use **Start workout** while training or **Type a workout** afterward. A typed line such as `Bench press 60kg 3x8` gives Mike the exercise, load, sets and reps.

In this patch, allow WHOOP to write Workouts and Mike to read Workouts. Allow Heart Rate and Active Energy for optional metrics. Once the session appears in Health, return to Mike or tap **Refresh** in Train. Leave the summary as it is, tap **Add sets & reps**, or select the same-day session when reviewing a typed workout. A separate log is appropriate only for a different session.

### Evidence and limits

- [WHOOP’s Apple Health integration](https://support.whoop.com/s/article/Apple-Health-Integration) lists workouts, active energy and activity heart rate. [Kida Studios quotes the export list](https://www.kidastudios.com/apps/70-bpm/guides/whoop-apple-health-heart-rate.html). Treat availability as conditional on the activity, permissions and a completed sync. No guaranteed sampling interval, export delay or one-to-one sport mapping was verified.
- [Apple’s workout object](https://developer.apple.com/documentation/healthkit/hkworkout) provides the activity type, start/end and measured duration. [Workout statistics](https://developer.apple.com/documentation/healthkit/hkworkout/statistics(for:)) and [active energy](https://developer.apple.com/documentation/healthkit/hkworkout/totalenergyburned) can be absent. A missing value stays blank. Daily calories are never added to a workout or counted again toward the nutrition target.
- [WHOOP Heart Rate Broadcast](https://support.whoop.com/s/article/Heart-Rate-Broadcast) is a separate live Bluetooth feature. Direct pairing with Mike has not been verified. During an active Mike draft, the optional detector accepts a Watch, a compatible Bluetooth monitor or timely new HealthKit samples. It rejects readings over 15 seconds old and resets across gaps over 12 seconds. Recovery after a rise can mark the pending working set. Reps and weight come from entries or accepted hints.
- A [WHOOP community member quoting support](https://www.community.whoop.com/t/api-for-strength-trainer/10517/8) reports Strength Trainer details in workout events. No reliable schema for those details was verified. Mike does not read vendor-specific workout events or replay historical heart rate through the set detector.

## Implementation map

| Area | Files and behavior |
| --- | --- |
| iOS read | [MikeHealthPlugin.swift](../../native/ios/App/App/MikeHealthPlugin.swift) exposes up to 100 completed sessions from the last 30 days. Missing statistics can use quantities from the same writer and interval. Unknown activity types display as Workout. |
| Permission controls | [appleHealth.ts](../../src/lib/appleHealth.ts), [appleHealthReads.ts](../../src/lib/appleHealthReads.ts), [AppleHealthSettings.tsx](../../src/components/more/AppleHealthSettings.tsx), [PreferencesScreen.tsx](../../src/components/PreferencesScreen.tsx) gate imports on the iOS bridge, connection and workout switch. Active energy has its own switch. The activity estimate remains separate. |
| Data and refresh | [useHealthWorkouts.ts](../../src/components/train/useHealthWorkouts.ts), [healthWorkouts.ts](../../src/lib/train/healthWorkouts.ts), [TrainingContext.tsx](../../src/components/train/TrainingContext.tsx) refresh on launch, foreground, preference changes and manual request. Match by UUID, then by overlap of at least 70% of the longer timed interval. Keep the Mike entry and its edits. Summary-only rows are in memory. Explicitly saved lifts retain the session identifier, type, date, timing and entered exercises. The tracker name, heart rate and calories remain outside the saved lift. |
| Mobile surfaces | [TrainScreen](../../src/components/train/TrainScreen.tsx), [HealthWorkouts](../../src/components/train/HealthWorkouts.tsx), [PastLifts](../../src/components/train/PastLifts.tsx), [TrainSettings](../../src/components/train/TrainSettings.tsx), [DiaryScreen](../../src/components/DiaryScreen.tsx), [TodayWidgets](../../src/components/today/TodayWidgets.tsx) show recent imports, history, the selected day and weekly workout totals. Today respects the Workout widget visibility setting. Only saved lifts enter strength stats. |
| Logging | [EditSession](../../src/components/train/EditSession.tsx), [LocalLog](../../src/components/train/LocalLog.tsx), [Completion](../../src/components/train/Completion.tsx), [types](../../src/lib/train/types.ts), [stats](../../src/lib/train/stats.ts) support optional attachments, edit and undo, typed linking, and duration excluding pauses. |
| Motion | [healthWorkouts.css](../../src/components/train/healthWorkouts.css), [train.css](../../src/components/train/train.css), [history.css](../../src/components/train/history.css), [localLog.css](../../src/components/train/localLog.css), [picker.css](../../src/components/train/picker.css), [workout.css](../../src/components/train/workout.css) use eased transitions and the existing sheet and menu presence handling. |
| Tests | [Train and Today](../../tests/train-health-workouts.test.tsx), [read preferences](../../tests/more-you-model.test.ts), [iOS settings](../../tests/more-you-screens.test.tsx) |

## Pending iPhone verification

1. Build the native target with Xcode and install on a HealthKit-capable iPhone without a paired Watch. Use an actual WHOOP workout and compare source, time, duration, type, energy and heart rate with Health. Check the fallback when HR and energy were written separately.
2. Deny Workouts, then allow it in Health. Verify the empty state avoids asserting denial. Disable Heart Rate and Active Energy separately, then turn off Mike’s Workouts switch. Verify saved lifts survive and imported metrics disappear.
3. Record a timed Mike lift and a tracker session together. Confirm one workout after returning to Mike, refreshing twice and relaunching. Verify back-to-back sessions remain distinct.
4. Attach exercises, enter reps, add another set, save and edit. Check Undo, an existing minimized workout, and a typed same-day attachment. Verify one workout on Today, measured duration and no added calorie credit.
5. Check the exercise picker, filters, dismissal with the keyboard open and Reduced Motion on device. Confirm no tracker data is required for manual logging.

## Bluetooth pairing on iPhone

The [Train footer and scanner](../../src/components/train/WearableConnect.tsx) and [Train settings](../../src/components/train/TrainSettings.tsx) use the same [heart rate connection](../../src/components/train/useHeartRate.ts). The [native plugin](../../native/ios/App/App/MikeHeartStrapPlugin.swift) looks for standard Bluetooth heart rate service 180D and subscribes to characteristic 2A37. The [automated tests](../../tests/train-heart-rate.test.tsx) simulate native events. Verify these steps with a real wearable before claiming support for a particular model.

1. On a fresh install, open Train, leave without scrolling down, then return. Confirm the introductory card sits above Train settings. Viewing at least 75% of the card keeps it in place for this visit and selects the quiet footer for the next visit. Browsing must not ask for Bluetooth permission.
2. Tap **Connect via Bluetooth**. Check the system permission prompt and deny access. Confirm Mike explains how to allow it. Re-enable access, try Bluetooth off and on, then scan without a wearable. Check that the empty state arrives 20 seconds after scanning actually starts.
3. Enable HR Broadcast on WHOOP or use a compatible monitor. Check that the pulse animation accompanies scanning, device names update without duplicate rows and a device only shows as connected after subscribing. Test reduced motion and a long device name.
4. Start a Mike workout, choose an exercise, and compare set detections and undo with actual work and rest. Test canceling a different pairing attempt while using Apple Health or Apple Watch. Verify disconnect, reconnect and a workout continuing after the sheet closes.

### Fitbit

Mike reads a Fitbit over standard Bluetooth heart rate only. There is no Fitbit or Google Health account link, so no OAuth scope, token or server is involved, and a Fitbit that syncs to its own app is not yet sharing with Mike.

1. In Google Health, open the band and turn on **Share heart rate** and **Always visible**. On a Charge 6, start sharing from the band and accept its prompt. Close other apps that use the band.
2. Pair in Mike, start a workout and confirm **Heart rate live** within a few seconds. Leave it for five minutes and confirm it does not fall back to **Waiting for heart rate**.
3. Turn sharing off. Within about 20 seconds Mike stops claiming live detection: it shows **No heart rate from your wearable** or **Connecting to wearable…**. Turn sharing on and confirm readings return without pairing again.
4. Do three sets with full rests and compare the detected sets. Note the model and roughly how often the band sends readings; a band slower than one reading every 12 seconds shows a live rate but cannot detect sets.

### Locked phone and connection drops

For a Bluetooth monitor, native code detects sets in the foreground and background, so there is one detector to test. [HeartStrapEngine.swift](../../native/ios/App/App/HeartStrapEngine.swift) keeps the connection, [WorkoutSetRecorder.swift](../../native/ios/App/App/WorkoutSetRecorder.swift) stores detected sets until Train has merged them, and [HeartRateDetector.swift](../../native/ios/App/App/HeartRateDetector.swift) must match [heartRateDetector.ts](../../src/lib/train/heartRateDetector.ts). After changing either detector, run `node scripts/heart-rate-vectors.mjs`, the Vitest suite and, on a Mac, `native/ios/HeartRateTests/run.sh`. Workouts are still started and finished by hand. Apple Watch and Apple Health detection still needs Mike in the foreground.

1. Start a workout with a connected monitor and leave the phone alone. The screen stays awake. Finish the workout, or turn detection off, and confirm it locks normally again.
2. Lock the phone, do three sets with 90-second rests, then three with 180-second rests. Each rest alert arrives once. Unlock: every set is ticked once, at the time the effort ended, and Undo restores a row without it returning.
3. While locked, start the next set before the rest is over. The set still counts and the old rest alert does not arrive.
4. During a workout, turn Bluetooth off and on, then walk out of range and back. The monitor reconnects without a tap and the gap does not log a set.
5. With the phone locked, have iOS end the app for memory (not a swipe in the app switcher). Confirm it relaunches for the monitor and later sets are kept. Swiping Mike away stops detection until it is opened again.
6. Finish or discard a workout, lock the phone and confirm the monitor disconnects.
