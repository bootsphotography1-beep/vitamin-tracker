# Nutrient nudges

Local notifications that name a nutrient that has been low for a few days, with an easy food idea. Everything is worked out on the iPhone from the person's own diary. No server push, no APNs token, and nothing goes to analytics. The approved design is [nutrient-push-proposal.md](nutrient-push-proposal.md). Fin's decisions (2026-12-11) override it where they differ: nutrient names show on the Lock Screen by default, 5:30 PM is the default send time, a tap opens the Gaps sheet, and the in-app 7-day vitamin check uses the same 7-day rule.

## How it works

| Piece | File | What it does |
|---|---|---|
| The 7-day rule | `src/lib/lowNutrients.ts` | `evaluateSevenDayLowNutrients` is the one "what is low" rule. It looks at the last 7 full days with today excluded. A logged day has food in 2 or more meal slots. It needs 4 logged days, and a nutrient needs 3 complete-data days. Low means an average under 65% of target and under 75% on 3 or more counted days. Iron, calcium and potassium are skipped without age and sex. Today can only cancel. |
| In-app vitamin check | `src/lib/supplementSuggestions.ts` | Calls the same evaluator, so the app and a nudge always agree. |
| Planner | `src/lib/nutrientNudges.ts` | `planNutrientNudge(lows, settings, history, now, context)` is pure and returns zero or one request. It covers ranking, single, summary, weekly and log nudges, the 5-day and 14-day rest rules, frequency caps, quiet hours, the skip rules, back-off and diet-aware copy. Settings and history live in `mike:nutrient-nudges:v1` on the device. |
| Runtime | `src/state/NutrientNudgeContext.tsx` | Reruns the planner on launch, on return to the foreground, after every log, edit or delete, after a settings change and on a time-zone change. Each run replaces the single pending iOS request. There is no background refresh in v1. |
| Native | `native/ios/App/App/MikeNotificationsPlugin.swift` | `syncNutrientNudges`, `clearNutrientNudges` and `openNotificationSettings`. Category `MIKE_NUTRIENT`, id prefix `mike-nutrient-`, thread `mike-nutrients`, interruption level active, no sound, no badge. The payload is the copy plus `mike://gaps?note=<opaque id>`. |
| Deep link | `native/ios/App/App/SceneDelegate.swift`, `src/App.tsx` | `mike://gaps?note=<id>` opens the Gaps sheet over Today. The id maps to the named nutrients in local storage only. A nudge never shows as a banner while Mike is open. |
| UI | `src/components/nudges/` | `NudgeExplainerSheet` (Figma 04), `NotificationSettings` (07, and 06 when denied) under More › Notifications, `GapsSheet` (08), and `NudgeHost`, which shows the sheets over any screen. |

All 15 nutrients start selected. The on-device migration selects zinc, vitamin A, vitamin E, vitamin K and choline for existing users and preserves the selection of the other ten.

GLP-1 mode uses the daily cadence at the chosen send time. The weekly check-in can occur on the same day. The one-per-day cap, quiet hours, nutrient rest and other eligibility checks still apply. If Mike is open at send time, iOS suppresses the banner and the due nudge still counts toward the cap. Weekly back-off and the chosen frequency apply outside GLP-1 mode.

Quiet hours are one setting for every Mike notification. They are the reminder schedule's `quietFrom`/`quietUntil`. Before a schedule exists they are kept in `bloom:reminders:v1` as `quietHours`, with a default of 9:30 PM to 7:00 AM.

### When the explainer shows

The explainer shows on Today or Charts once there are 4 logged days in the last 7. It shows at most twice, at least 14 days apart, and after that only from Settings. iOS asks for permission only after **Turn on nudges**. If notifications are already allowed (for example by GLP-1 reminders), the switch in Settings turns nudges on directly. If they are denied, Settings shows the recovery card with **Open Settings**.

### Privacy

- No nudge module imports analytics, RevenueCat, the AI services or sync. `tests/nutrient-nudges-privacy.test.ts` enforces this.
- Only `id`, `fireAt`, `title` and `body` cross the bridge.
- The Gaps sheet is not a route. Its rows open the nutrient detail with `privateSource`, so no nutrient id reaches the URL or `$pageview`.

## Testing locally

### Unit tests

```sh
npx vitest run tests/low-nutrients.test.ts tests/nutrient-nudges-planner.test.ts \
  tests/supplement-suggestions.test.ts tests/nutrient-nudges-ui.test.tsx tests/nutrient-nudges-privacy.test.ts
```

The planner takes `now` and the zone as arguments, so to "simulate now" in a test, pass a different `nowMs` or `context.timeZone`. The planner tests cover DST in both directions and a time-zone change.

### On the iOS simulator

1. Build and install as usual, with no `VITE_` variables set:

   ```sh
   cd native && npm run bundle:build && npx cap copy ios
   xcodebuild -project ios/App/App.xcodeproj -scheme App -sdk iphonesimulator \
     -destination 'platform=iOS Simulator,name=iPhone 17e' -derivedDataPath /tmp/mike-dd build
   xcrun simctl install booted /tmp/mike-dd/Build/Products/Debug-iphonesimulator/App.app
   ```

2. Launch Mike once so WebKit creates its storage, then quit it. Seed 7 logged days that are low in magnesium, fiber and vitamin D:

   ```sh
   DB=$(find ~/Library/Developer/CoreSimulator/Devices/$(xcrun simctl list devices booted -j | python3 -c 'import json,sys;print([d["udid"] for r in json.load(sys.stdin)["devices"].values() for d in r if d["state"]=="Booted"][0])')/data/Containers/Data/Application -name localstorage.sqlite3 -path '*com.bootsphotography.Mike*' | head -1)
   python3 qa/nudge-sim-seed.py "$DB" explainer   # nudges off: opening Today offers the explainer
   python3 qa/nudge-sim-seed.py "$DB" on          # nudges on, with a sent note for mike://gaps
   python3 qa/nudge-sim-seed.py "$DB" on 20       # also: the planned nudge fires 20 seconds after launch
   ```

3. Open the Gaps sheet as a notification tap would: `xcrun simctl openurl booted "mike://gaps?note=n00000000000000a1"`.

4. To see a delivered notification, use the `20` form above, launch Mike, then go to the Home Screen or lock the simulator within 20 seconds. The nudge is not shown while Mike is open, by design. The debug key is `mike:qa:nudge-fire-in-seconds` (a whole number from 5 to 3600). It only moves the fire time. The copy, note id and every rule stay the same.

5. To reset, delete `mike:nutrient-nudges:v1` and `mike:qa:nudge-fire-in-seconds` (or reinstall).
