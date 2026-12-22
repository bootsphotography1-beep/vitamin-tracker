# Mike workout sensors and history imports

## Which signals can Mike use?

For a WHOOP and iPhone, enable **HR Broadcast** in WHOOP, then choose **Train → Settings → Detect sets from heart rate → Bluetooth wearable** and connect. That setting also enables the existing automatic set detector. Review any set it marks, including the weight and rep count.

| Device or source | Available to Mike | Limits |
| --- | --- | --- |
| [WHOOP](https://developer.whoop.com/docs/developing/support/) | Direct BLE heart rate when HR Broadcast is on. The [workout API](https://developer.whoop.com/docs/developing/user-data/workout/) describes workout summaries and zone durations. | No supported raw wrist motion stream found through either interface. A sync after the workout cannot drive the live display. |
| [Fitbit Air](https://support.google.com/googlehealth/answer/14236705?hl=en) | Bluetooth Heart Rate Profile sharing with compatible apps and equipment. | The [hardware specifications](https://store.google.com/us/product/google_fitbit_air_specs?hl=en-US) list a gyro and accelerometer. Heart rate sharing exposes neither raw sensor. No documented live IMU feed for Mike was found. |
| Apple Health on iPhone | Recent timestamped heart rate samples with access granted. | Delivery depends on the source and may lag. Historical samples do not establish a live feed. |
| Apple Watch running MikeWatch | HealthKit workout heart rate and, where available, [Core Motion device motion](https://developer.apple.com/documentation/coremotion/cmmotionmanager) with [rotation rate](https://developer.apple.com/documentation/coremotion/cmdevicemotion/rotationrate). | The wearer starts and ends a counting window on the watch. The estimated count stays on the watch for review. It never overwrites a logged set. |

### Heart rate quality

The [Bluetooth Heart Rate Service](https://www.bluetooth.com/specifications/specs/heart-rate-service-1-0/) uses service 180D and measurement 2A37. Flags describe rate width, optional sensor contact, energy expended and beat intervals. There is no gyroscope channel or measurement timestamp in this packet. The phone uses arrival time and retains the existing burst and gap gate. A heart rate rise and recovery can suggest an effort. It cannot identify individual repetitions or prove that a particular lift happened.

Mike checks the 8-bit or little-endian 16-bit rate, validates optional field lengths and uses a 30–220 bpm acceptance range. These are app limits, not medical thresholds. Explicit lost contact breaks the current effort. A device without contact detection can still report a rate. The header clears on loss, disconnect, errors or after 15 seconds from the sample timestamp, including after foregrounding. Live readings stay in memory. The native strap recorder remains the only set detector for an armed native workout.

### Wrist estimate

MikeWatch requests 25 Hz fused rotation rates during a manually started set. It projects angular velocity onto the starting axis, integrates over actual sample times and counts a substantial excursion followed by a return. It rejects very short excursions, implausible speeds and gaps over 200 ms. A return stroke cannot start a second count while it continues along the same axis. These are provisional thresholds. They can miss a stationary wrist, a short movement or a changing axis, and unrelated repeated wrist movements can add counts. No accuracy percentage was measured.

### Public implementations reviewed

The following repositories were checked at the linked revisions, including their licenses. Mike's implementation is original. No source, trained weights or motion traces from these repositories were included.

| Reference | License | What it helped assess |
| --- | --- | --- |
| [OneRep](https://github.com/advaithmalka/OneRep/tree/1ea2bb2e0/StrengthTracker/Shared/Services/Motion) | [MIT](https://github.com/advaithmalka/OneRep/blob/1ea2bb2e0/LICENSE) | Rotation vectors, exercise-specific detectors and separation of set boundaries from rep counting. |
| [WristCoach](https://github.com/aniketdivecha/gstack-lift-coach-watchos/blob/e6b313f5e/WristCoach/Core/RepDetector.swift) | [MIT](https://github.com/aniketdivecha/gstack-lift-coach-watchos/blob/e6b313f5e/LICENSE) | Phase timing, debounce and the value of per-movement calibration. |
| [PedalHUD](https://github.com/davidmokos/PedalHUD/blob/f13760a7d/Apps/PedalHUDMac/Services/Bluetooth/HeartRateBluetoothClient.swift) | [MIT](https://github.com/davidmokos/PedalHUD/blob/f13760a7d/LICENSE) | Standard 2A37 decoding and disconnect handling. |

## Export checks

Mike accepts English CSV headers up to 10 MB. The preview shows dates, counts, examples and excluded rows before confirmation. These checks used public files in memory. Repository tests use invented rows. No export data or external parser implementation from these fixtures was copied into Mike.

| Input inspected | First pass | Second pass |
| --- | --- | --- |
| [Hevy workout_data.csv](https://github.com/mouadja02/Hevy-Coach/blob/main/workout_data.csv), MIT | 17 workouts, 330 sets | 0 added |
| [Hevy sample-workouts.csv](https://github.com/hossein-jazayeri/hevy2fit/blob/main/data/sample-workouts.csv), no license identified | 2 workouts, 13 sets | 0 added |
| [Cronometer Servings](https://github.com/Gemma-Collins/CGM/blob/HEAD/tests/fixtures/cronometer_servings.csv), no license identified | 6 entries | 0 added |
| [Cronometer Daily Summary with groups](https://github.com/tupakkatapa/kaloriina/blob/HEAD/tests/fixtures/dailysummary.csv), GPL-3.0 | 2 entries | 0 added |
| [Cronometer Daily Summary without groups](https://github.com/tupakkatapa/kaloriina/blob/HEAD/tests/fixtures/dailysummary-nogroup.csv), GPL-3.0 | 2 entries | 0 added |

Hevy rows use title, start_time, end_time, exercise_title, set_index, set_type, weight_kg or weight_lb, and reps. English local times such as “30 Jun 2025, 19:56” and “Jan 5, 2026, 6:30 AM” are supported. Mike groups by local start minute, skips matching starts and excludes timed work without positive reps. This can merge two workouts started in the same minute. Unmatched lifts keep their names in history. Supersets, distance, duration-only sets and RPE are outside this import.

Cronometer Servings uses Day, Food Name and per-portion nutrients. Daily Summary uses Date with an optional Group. Both need Energy (kcal), Protein (g), Carbs (g) and Fat (g) headers. Recognized micronutrients are included, with vitamin D converted from IU at 40 IU per microgram. When given Consumed, Remaining and Total, Mike uses Consumed. Otherwise it prefers a daily Total over meal groups. Daily summaries contain no food breakdown. Use Servings to see individual foods in the Today macro list. Identical portions within a file can both be real. To prevent repeat imports and double counting, Mike only adds empty diary dates and skips the entire day if it already has entries. Newly imported nutrition is excluded from automatic writes back to Apple Health.

## Physical checks still needed

1. Build the iPhone and watch targets in Xcode. Verify motion and Bluetooth permission denial, watch deployment and reconnects on actual devices.
2. Pair a WHOOP and, separately, a Fitbit Air. Compare the header with the transmitting device while scrolling. Stop broadcast, lose contact, lock and unlock, then reconnect. Confirm a missing signal shows dashes and a recovery across a disconnect never logs a set.
3. Count repetitions manually for multiple sets on both wrists at varying tempos. Include curls, stationary-wrist leg work, pauses and unrelated movements. Record missed and extra reps by exercise. Compare auto-logged sets separately against manual set boundaries before tuning any thresholds.
4. On iPhone, check haptics, both tab directions, cancelled and completed Profile swipes, diagonal nutrient back, week drags, Today expansion and the Files picker with real exports.
