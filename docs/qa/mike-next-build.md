# Mike next build verification

## Local audit

**Verdict** — Ready for an iOS verification pass. The Windows run exercised React in touch-enabled Chrome with synthetic data. Native picker presentation, image recognition accuracy, Bluetooth, HealthKit delivery and WebKit frame pacing still need Apple hardware or Simulator coverage.

The app screens below are React views hosted in a Capacitor WKWebView by `MikeBridgeViewController`. Swift handles the camera, Photos picker, HealthKit and Bluetooth. Only the widget surfaces below use SwiftUI.

| Before | After | Why |
| --- | --- | --- |
| Suggestions lost their contents as soon as the query cleared | `InlineReveal` keeps the last frame, disables interaction on close and reverses during interruption | The closing transition has content to animate. The browser test checks both directions and reduced motion. |
| The HR prompt hid weight and reps at 320 px | Hint text and long strap names wrap. Settings expand below the toggle. | The user can see the entire proposed set before accepting it. |
| Refresh could collapse the list of connections | Refresh keeps the last successful list visible while waiting. Preview and import use inline transitions. | A refresh no longer jumps back to setup. |
| Quick entries could show time spent reviewing as exercise time | Completion shows set count. History labels untimed sessions “Quick log” and stats exclude their duration. | Reviewing an entry is not timed exercise. |
| A second meal save could trigger a tab-change notice | Saves include the confirmed grams, amount and unit together | A subsequent read no longer needs to migrate the new row. |
| A score-ring test exceeded the engine's argument limit | The test measures the maximum halo size one frame at a time | Preserves the no-glow assertion with bounded memory. |

Chrome scenarios cover 320 × 568 light with motion, 390 × 844 dark with Reduce Motion and 320 × 640 for the HR waveform and agent exchange. The test checks horizontal overflow, navigation, storage, picker denial/cancel/empty states, pending workout retries, share consent and revocation. Fixtures intercept external requests. These checks do not measure dropped frames in WebKit.

The final Windows run passed the production web build, 7,498 app tests, 200 worker tests, 17 consent tests and four Playwright scenarios. Twelve app tests were skipped. The local worker dry run measured 1,548 KiB gzip against the 3 MiB budget. Vite reported a large-chunk warning. The plist and all three plugin registrations passed static checks. Xcode has not compiled this combined branch yet.

## Reproduce the checks

From the repository root with Node 22 or newer, install the locked dependencies and use synthetic accounts only.

```sh
npm ci
npm ci --prefix services/mike-mcp --ignore-scripts
npm run build
npx vitest run --maxWorkers=5 --minWorkers=1
npm run check --prefix services/mike-mcp
npx vitest run --config services/mike-mcp/src/ui/vitest.config.ts
VITE_AGENT_MCP_URL=https://mcp.test.invalid npx playwright test mike-next-log
```

Use installed Playwright Chromium or add `E2E_CHANNEL=chrome` for installed Google Chrome. The reserved test URL enables the grant fixture. The worker tests separately cover OAuth consent, scopes, owner checks, diary read/write, encrypted queueing, replay, budgets and revoke.

## Grok Build Cloud Mac

Use the local branch `feat/mike-next-build-logging-mcp` with its base commits intact. With the root dependencies installed, run the following commands locally on the Mac. Use the App scheme in Debug. Do not archive or distribute.

```sh
cd native
npm ci
npm run bundle:build
npm run bundle:verify
npx cap sync ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
open ios/App/App.xcodeproj
```

Pick a small iPhone and a current notched iPhone. Run a clean install and an upgrade with an existing draft. Test light and dark, Reduce Motion, large text, VoiceOver, keyboard open and closed, interrupted transitions, repeated taps, background/foreground, offline, and back navigation. Inspect the safe areas, last scrollable row, primary action and focus restoration. Use slow animations for visual inspection and normal speed for touch response.

1. **Today → Quick Log** — `QuickEntry`, `TrainOverlays`, `LocalLog`, `InlineReveal`, `WhenControl`. Select a suggestion, change a multi-food entry, try an unknown food, adjust grams, deselect all, change the meal, day and time, then cancel or confirm. Check the Today landing highlight, nutrient ring, edit/undo, Today → Trends → Train and the ordinary Add Food path. A second save must produce only the chosen rows.
2. **Photo** — `MikeFoodVisionPlugin`, `MikeFoodVisionPickerCoordinator`, `MikeAppleVisionAnalyzer`, `LocalLog`. Use Photos with a synthetic image, deny camera, cancel and reopen, try a non-food picture and a large rotated image. Check preview, labels, unchecked low-confidence guesses, grams, Save and Back. Confirm no photo, labels or raw text enter storage, analytics or network payloads. Test Vision foreground segmentation on iOS 17+ and saliency fallback where available. Portions are estimates.
3. **Train → Type a workout** — `TrainScreen` / `Hub`, `LocalLog`, `WorkoutPreview`, `Completion`, `PastLiftsPage`, `SessionPage`, `EditSessionPage`, `WeeklyStatsPage`. Test mixed units, bodyweight, ambiguous exercise, invalid set range, Back, Cancel, double confirm, records, history, edit and relaunch. Existing active drafts must survive. Quick entries must contribute sets and volume without adding invented minutes.
4. **Train → Settings → Detect sets from heart rate** — Start with detection off and confirm manual logging works. Choose Apple Watch with Mike installed on a paired watch running watchOS 9 or later. Start a workout, allow Health access on the watch and verify its live pulse and the phone’s “Heart rate live” status. Keep Mike in the foreground on the phone. Add two exercises and tap the heart beside the second. Check that a sustained rise followed by recovery logs exactly one working set there and starts rest. Verify Undo restores the row and stops its timer. Edit a detected set, minimize, reopen and finish. Missing weight or reps must stay blank until entered. Verify manual checks, signal loss, rest, switching sources and sustained elevation cannot double-log. Finish or discard and confirm the watch stops. Test strap notifications separately. Apple Health alone depends on timely synced samples. In a Vite development build, `?mockHeartRate=1` simulates that stream for UI checks.
5. **Profile → Connect an agent** — `PreferencesScreen`, `ConnectedAgentsScreen`, `ConnectionCard`, `ConnectedAgentCard`, `PermissionsCard`, `AgentWorkouts`, `RevokeButton` and worker `renderConsentPage`. Check missing config, signed-out and existing premium routing. With an approved test endpoint configured via `VITE_AGENT_MCP_URL`, copy only the public /mcp URL, sign in as the same account, decline or allow, then refresh. Test diary-only and separately checked workout permissions. Confirm `get_day` / `log_meal` with synthetic food. Preview and share, call `get_workout`, stop sharing, queue with `log_workout`, dismiss or approve once, retry after lost acknowledgement and revoke. Old grants require reconnection for new permissions. The local worker changes require a separately approved rollout before live verification.
6. **SwiftUI widgets** — `MikeWidgetsBundle`, `MikeTodayWidget` / `TodayWidgetView` and `MikeMealCheckInWidget` / `MikeMealCheckInView`. Verify refresh after a confirmed meal, deep links and unchanged placeholder, light and dark states.

**Real iPhone required** — Test live camera capture, denied and granted HealthKit access, Watch sample cadence, Bluetooth scan/pair/disconnect/reconnect, loss of signal and audio/haptic rest feedback. A simulator waveform cannot establish real-world detection precision.

**Privacy and scope** — Keep Train history local. Only an expressly shared summary and a pending suggestion are exchanged per grant. The encrypted vault retains the last 64 reviewed request IDs to reject replays. Revocation clears that grant. No production service, database or release action is part of these checks.
