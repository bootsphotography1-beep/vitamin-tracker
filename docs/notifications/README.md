# Nutrient nudges

Mike schedules a single local check-in for **today**. The iPhone uses the existing MikeNotifications plugin. A browser needs an open Mike tab. There is no server push, APNs registration or diary upload.

## How it works

- `evaluateDailyNutrients` in `src/lib/lowNutrients.ts` sums today's non-demo diary entries with the same food resolver and portion scaling as Today. Every logged food must report a nutrient for it to qualify. An explicit zero counts. An unknown value does not.
- Protein, carbohydrate and fat follow Today’s macro targets, including the chosen split and any active Coach protein minimum. Track-only mode omits these three. Fiber and micronutrients use the selected adult DRI table or general Daily Values. Iron, calcium and potassium require a personal DRI table.
- `planNutrientNudge` in `src/lib/nutrientNudges.ts` ranks eligible gaps by the fraction of the target still open and names up to two with their remaining amounts. A tie follows the order in Settings. Turning names off hides both names and amounts. There is no request for a blank day, missing data across all selected nutrients, or completed targets.
- The default time is 5:30 PM local. Choose from 4 to 9 PM in 15-minute steps. An older, earlier time stays saved and paused until changed. The weekly option checks Sunday’s diary on Sunday only. A missed or blocked slot never rolls over. The existing frequency caps, five-day wait between mentions, longer rest after three mentions without improvement, and skips for recent insight views and conflicting reminders still apply.
- `src/state/NutrientNudgeContext.tsx` recalculates after diary, food, profile, permission and preference changes, on launch, and when the app resumes. The stable daily opaque ID lets an edit replace the alert. Browser timers are cancelled on changes and recheck consent at delivery. iOS serializes replacements and clears only the `mike-nutrient-` prefix. It can deliver a scheduled alert with Mike closed. A new day needs a new evaluation on the device.
- Tapping `mike://gaps?note=<opaque id>` opens the current daily gaps with the named nutrients highlighted when still relevant. Charts, older notifications and the in-app vitamin check keep the seven-day analysis described in the [original proposal](nutrient-push-proposal.md).

New installs start with all 17 nutrients selected and nudges off. Existing saved selections are preserved, so people can add carbs and fat in Settings.

GLP-1 mode uses the daily cadence at the chosen send time. The weekly check-in can occur on the same day. The one-per-day cap, quiet hours, nutrient rest and other eligibility checks still apply. If Mike is open at send time, iOS suppresses the banner and the due nudge still counts toward the cap. Weekly back-off and the chosen frequency apply outside GLP-1 mode.

Quiet hours are one setting for every Mike notification. They are the reminder schedule's `quietFrom`/`quietUntil`. Before a schedule exists they are kept in `bloom:reminders:v1` as `quietHours`, with a default of 9:30 PM to 7:00 AM.

### When the explainer shows

The first-run slide previews the saved meal and requests permission only on **Enable notifications**. **Not now** leaves alerts off. The later explainer shows on Today or Charts once there are 4 logged days in the last 7. It shows at most twice, at least 14 days apart, and after that only from Settings. iOS asks for permission only after **Turn on nudges**. If notifications are already allowed (for example by GLP-1 reminders), the switch in Settings turns nudges on directly. If they are denied, Settings shows the recovery card with **Open Settings**.

### Privacy

- No nudge module imports analytics, RevenueCat, the AI services or sync. `tests/nutrient-nudges-privacy.test.ts` enforces this.
- Only `id`, `fireAt`, `title` and `body` cross the bridge.
- The Gaps sheet is not a route. Its rows open the nutrient detail with `privateSource`, so no nutrient id reaches the URL or `$pageview`.

## Testing locally

### Unit tests

```sh
npx vitest run tests/web-nutrient-notifications.test.ts tests/low-nutrients.test.ts tests/nutrient-nudges-planner.test.ts \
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

2. Launch Mike once so WebKit creates its storage, then quit it. Seed today’s diary and seven prior days with the local fixture.

   ```sh
   DB=$(find ~/Library/Developer/CoreSimulator/Devices/$(xcrun simctl list devices booted -j | python3 -c 'import json,sys;print([d["udid"] for r in json.load(sys.stdin)["devices"].values() for d in r if d["state"]=="Booted"][0])')/data/Containers/Data/Application -name localstorage.sqlite3 -path '*com.bootsphotography.Mike*' | head -1)
   python3 qa/nudge-sim-seed.py "$DB" explainer   # nudges off: opening Today offers the explainer
   python3 qa/nudge-sim-seed.py "$DB" on          # nudges on, with a sent note for mike://gaps
   python3 qa/nudge-sim-seed.py "$DB" on 20       # also: the planned nudge fires 20 seconds after launch
   ```

3. The fixture contains a legacy weekly note. Open its Gaps sheet with `xcrun simctl openurl booted "mike://gaps?note=n00000000000000a1"`.

4. With notification permission granted, run the `20` fixture between 4 PM and 8:59 PM local, launch Mike, then go to the Home Screen or lock the simulator within 20 seconds. Tap the delivered alert to check today’s gaps. The nudge is not shown while Mike is open, by design. The debug key is `mike:qa:nudge-fire-in-seconds` (a whole number from 5 to 3600). It only moves the fire time. The copy, note id and every rule stay the same.

5. With the normal `on` fixture, edit a portion and check the preview in More › Notifications. Verify one pending request. Delete today's entries, fill the selected targets or disable nudges and verify no pending nutrient request remains.

6. To reset, delete `mike:nutrient-nudges:v1` and `mike:qa:nudge-fire-in-seconds` (or reinstall).
