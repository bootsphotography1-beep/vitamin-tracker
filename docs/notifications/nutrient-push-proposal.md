# Nutrient nudges: low-nutrient notifications (proposal)

Status: design and proposal only, for Fin's review. No app or notification code has been written.
Date: 2026-12-11 · Base: `t3/mike-v7-build` at `e2fb44ec` (build 150) · Figma: `qiuJYDqhPFgJT9stRGG80N`, page "v7", section "Nutrient notifications".

**Verdict: local notifications only.** Mike works out every nudge on the iPhone from the user's own diary and schedules it with `UNUserNotificationCenter`. No server push, no APNs token and no nutrient data leave the device.

## 1. Which nutrients

Mike tracks 34 nutrients (`src/data/nutrients.ts`). Omega-3 isn't one of them. Nudges cover a short list where a low week is both common and easy to fix with food.

| Group | Nutrients | Why |
|---|---|---|
| On by default (10) | Protein, fiber, vitamin D, calcium, potassium, magnesium, iron, folate, vitamin B12, vitamin C | The gap engine already watches eight of these (`lib/recommendations.ts`: calcium, iron, C, magnesium, B12, D, folate, fiber). Potassium joins because the US Dietary Guidelines list calcium, potassium, fiber and vitamin D as the common shortfalls. Protein joins because small GLP-1 appetites make it the most useful nudge, and the GLP-1 meal lines already lead with protein. |
| Off by default, user can add (5) | Zinc, vitamin A, vitamin E, vitamin K, choline | These are real but less common shortfalls. E, K and choline also have patchy food data, so they would often read as unknown. |
| Never nudged | Sodium, calories, fat, carbs, iodine, chromium, molybdenum, biotin, fluoride, chloride, niacin, other B vitamins, phosphorus, copper, manganese, selenium | Sodium is a limit, not a target. Calorie or macro nudges would pressure small appetites. The rest have sparse food data or are rarely low. |

**Targets:** each nutrient uses the active reference table (DRI when age and sex are set, otherwise FDA Daily Value). Without age and sex, **iron, potassium and calcium are skipped**. Their DVs (18 mg, 4,700 mg, 1,300 mg) sit well above many adults' DRI (iron 8 mg for men and women over 50, potassium 2,600 to 3,400 mg), so the DV would call people low when they aren't.

## 2. What counts as low

| Rule | Value |
|---|---|
| Look-back | The last 7 full days. Today is excluded. Intake targets are meant to average out over days, so one low day means nothing. |
| Logged day | Food in at least 2 meal slots, at any amount. There's no calorie minimum, so a small-appetite day still counts. |
| Enough data | At least 4 logged days in the 7. Below that, Mike never says "low". It may send a log nudge instead (see below). |
| Counted days per nutrient | A logged day counts for a nutrient only if every food that day reports it. This is the existing completeness rule in `lib/nutrition.ts`. A nutrient needs at least 3 counted days, otherwise it's skipped silently. Unknown is never low. |
| Low | The average over counted days is **under 65% of target**, and the nutrient was **under 75% on at least 3 counted days** (or on all of them when there are exactly 3). These are the same 65/75 thresholds as the in-app 7-day vitamin check (`lib/supplementSuggestions.ts`), so the nudge and the app never disagree. |
| Today (partial day) | Today can never make someone low. It can only cancel a nudge: if today's logged amount already reaches 75% of target by send time, that nutrient is dropped. |
| Ranking | Lowest average first. A single-nutrient nudge names one nutrient. A summary names up to 3 when 3 or more qualify on the same day, and is always used for weekly. |
| Rest rule | The same nutrient isn't named again within 5 days. After 3 mentions in 21 days with no improvement, it rests for 14 days. This stops nagging about something the user can't or won't change, such as B12 on a vegan diet or protein on a small appetite. |
| Logging gaps | With fewer than 4 logged days, Mike sends at most one log nudge per 7 days. It goes out only if the user logged something in the last 14 days, so lapsed users aren't chased, and never when GLP-1 meal check-ins are on, because those already prompt logging. |
| Nothing low | **No notification.** Silence is the reward. In the app, Today already says "Nothing measured is low. Nice." |

## 3. Timing

- **Default send time: 5:30 PM local.** That's late enough that breakfast and lunch are logged, and early enough that the food idea can shape dinner. Users can pick any time from 7:00 AM to 9:00 PM in 15-minute steps.
- **Weekly summary:** Sunday at the user's send time. If the GLP-1 weekly check-in is on (Sunday 6:00 PM), that check-in carries the summary and the nudge is skipped.
- **Quiet hours: 9:30 PM to 7:00 AM by default.** This reuses the existing `quietFrom`/`quietUntil` in `lib/reminderSchedule.ts`, one setting for all Mike notifications. The send time can't be set inside quiet hours. If a time-zone change puts it there, that day is skipped rather than moved.
- **Delivery style:** interruption level `active` (shows on the Lock Screen) with no sound and no badge, never time-sensitive. Focus modes are respected by iOS. Thread id `mike-nutrients`, so nudges stack together.

## 4. Frequency cap

| Setting | Cap |
|---|---|
| A few times a week (default) | At most 3 in any 7 days, never two days in a row |
| Daily | At most 1 a day |
| Weekly summary | 1 a week |

These rules apply to every setting:

- At most one nudge a day.
- The same nutrient waits at least 5 days before it's named again.
- Log nudges count toward the cap.
- **Skip today's nudge** in any of these cases:
  - The user already opened Gaps, Charts or that nutrient's detail today.
  - A log since the plan lifted the nutrient past 75%.
  - A GLP-1 meal check-in is due within 90 minutes.
  - Two other Mike notifications are already due that day.
  - The app is open at fire time. The banner is suppressed in `willPresent`.
- **Back-off:** if 3 nudges in a row get no tap and no app open within 24 hours, cadence drops to weekly. Settings shows one line saying so, and the user can change it back.
- **Natural stop:** only one nudge is ever pending, and it's planned from the last app session. Someone who stops opening Mike gets at most one more nudge, then nothing.

## 5. Copy

All copy is sentence case, with no dosing, no brand names and no "deficient". There are no numbers on the Lock Screen and no exclamation marks. Food ideas come from foods the user has logged before that are good sources, then a per-diet list, so a vegan never sees "salmon". The examples assume an omnivore. Buddy voices (Cap upbeat, Sprig gentle, Ringo focused) can reword these later under the `glp1Copy.ts` rules.

| # | Nutrient | Title | Body |
|---|---|---|---|
| 1 | Magnesium | Magnesium has been on the low side | A handful of nuts or seeds, or some beans with dinner, would add a little. |
| 2 | Vitamin D | Vitamin D could use a little help | It's been low most days this week. Eggs, salmon or a fortified milk are easy ways to add some. |
| 3 | Fiber | A little more fiber this week? | Berries, oats or beans add fiber without needing a big plate. |
| 4 | Protein | Protein has been a bit light | Small meals count. Greek yogurt, eggs or tofu fit a lot of protein into a few bites. |
| 5 | Calcium | Calcium has been running low | Yogurt, cheese, tofu or leafy greens at your next meal would all help. |
| 6 | Iron | Iron has been on the low side | Beans, lentils, spinach or lean red meat are simple ways to add some this week. |
| 7 | Vitamin B12 | B12 has been low this week | Eggs, dairy, fish or a fortified cereal are easy places to find it. |
| 8 | Potassium | Potassium could use a top-up | Potatoes, beans, bananas or yogurt are easy adds. Just an idea for your next meal. |
| 9 | Folate | A little more folate? | Leafy greens, beans or avocado are gentle ways to add some this week. |
| 10 | Vitamin C | Vitamin C has dipped this week | Citrus, berries, peppers or kiwi add some in just a few bites. |
| S | Summary (2 to 3) | A few nutrients to look at | Magnesium, fiber and vitamin D have been on the low side this week. Tap for easy food ideas. |
| W | Weekly summary | Your week in nutrients | Most things looked steady. Magnesium and fiber ran a little low. Tap to see ideas. |
| L | Log nudge | Want a clearer picture? | Log a couple of meals over the next few days and I'll point out anything worth a look. |
| P | Private Lock Screen | Mike | You have a gentle nutrient note. Open Mike when you're ready. |
| – | Nothing low | (no notification) | |

## 6. Technical approach (for the later code thread)

1. **Planner (TypeScript, pure):** `planNutrientNudge(diary, targets, settings, history, now)` returns zero or one request. It reuses `lib/nutrition.ts` completeness, the active reference table and the 65/75 rule. It's unit-tested with fixed diaries: small-appetite days, partial today, missing food data, DV vs DRI, quiet hours and DST.
2. **When it runs:** app launch, return to foreground, after every log, edit or delete, after a settings change, and on a time-zone change. Each run replaces the single pending request (prefix `mike-nutrient-`) with a `UNCalendarNotificationTrigger` for the next eligible slot.
3. **No background refresh in v1.** The planner lives in the WebView, which `BGAppRefreshTask` can't run reliably, and porting it to Swift would duplicate the logic. Past days don't change unless the user logs, which reruns the planner, so a pending nudge stays accurate.
4. **Native:** extend `MikeNotificationsPlugin.swift` with `syncNutrientNudges` and `clearNutrientNudges`, a new category `MIKE_NUTRIENT` and its own id prefix. It keeps the existing serial mutation queue and private-copy fallback.
5. **Permission:** reuse `requestNotificationAccess`. Ask only after "Turn on nudges" in the explainer, never at first launch.
   - Offer the explainer once the user has 4 logged days and opens Today or Charts, or when they flip the switch in Settings.
   - Show it at most twice, at least 14 days apart, then only from Settings.
   - If access is already granted (GLP-1 reminders), skip the system prompt.
   - If access is denied, Settings shows the recovery card and **Open Settings** (`UIApplication.openNotificationSettingsURLString`).
6. **Deep link:** `userInfo.deepLink = "mike://gaps?note=<opaque id>"`. The id maps to a local record of which nutrients were named, so nutrient names stay out of the payload, in line with the allowlist ethic in `lib/notificationPayload.ts`. `SceneDelegate` accepts host `gaps` (today only `log` is accepted), and the JS opens the Gaps sheet with those rows highlighted.
7. **Lock Screen privacy:** "Show nutrient names" (default on, see open questions). When it's off, the private copy (P) is used.
8. **What a server push would add, and why we skip it:**
   - It could reach people who haven't opened Mike in days, recompute from synced diaries without the app, and A/B test copy.
   - It would need a server reading diary and target data to decide health-related content, plus an APNs token tying that to a person.
   - It would create exactly the re-engagement pushes this feature is meant to avoid.
   - **No part of this feature needs it.**

## 7. Privacy

- Everything stays on the iPhone: the diary, targets, which nutrients are low, the nudge copy, the send history and the settings (local storage next to `bloom:reminders:v1`).
- Local notifications are scheduled and delivered by iOS on the device. Apple's push service is not involved.
- **Nothing goes to analytics.** No PostHog, RevenueCat, Gemini or any other service receives nutrient names or ids, percentages, counts, notification copy, open or tap events, or GLP-1 status. v1 adds no analytics events for nudges at all. Back-off uses on-device counters only.
- The landing sheet must not emit a nutrient id in `$pageview` or `screen_exited`. See open questions about the existing nutrient detail page doing this.

## Open questions for Fin

1. Should **Lock Screen nutrient names** default on (more useful), or follow the existing meal check-in default of private copy?
2. Should we **align the in-app 7-day vitamin check** with this 7-day window? Today it uses 14 days, 7 logged days and 5 counted days, and the two should match.
3. Is a new **Gaps sheet** OK as the landing? The phone has no Gaps screen today, only the widget and the nutrient detail.
4. Should we add **notification actions** ("Show ideas", "Stop for this nutrient")? They're left out of v1 for simplicity.
5. Is **5:30 PM** right as the default, or should it be a morning planning nudge?
6. The existing nutrient detail page sends a `nutrient` id with `$pageview`/`screen_exited` to PostHog. Should that stop too? It's health-adjacent.
7. The app icon still has the gold "+" (the design log already lists this as open). The frames use the icon as shipped.
8. Should omega-3 be added to tracking later?

## Designs

The designs are in Figma file `qiuJYDqhPFgJT9stRGG80N`, page "v7", section "Nutrient notifications" ([105:2](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=105-2)). PNGs are exported at 2x to `~/mike-designs/nutrient-push/figma/` on the Mac.

| # | Frame | Dark | Light |
|---|---|---|---|
| 01 | Lock Screen, single nutrient | [107:16](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=107-16) | [107:78](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=107-78) |
| 02 | Lock Screen, summary | [107:47](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=107-47) | [107:109](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=107-109) |
| 03 | Banner on the Home Screen | [107:142](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=107-142) | [107:227](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=107-227) |
| 04 | Pre-permission explainer sheet | [108:108](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=108-108) | [108:262](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=108-262) |
| 05 | iOS permission prompt | [108:416](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=108-416) | [108:566](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=108-566) |
| 06 | Denied, recover via Settings | [109:349](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=109-349) | [109:610](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=109-610) |
| 07 | Notification settings (full scroll) | [109:168](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=109-168) | [109:429](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=109-429) |
| 08 | Landing: Gaps sheet with named nutrients outlined | [110:336](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=110-336) | [110:525](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=110-525) |
| 09 | Spec notes | [110:714](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=110-714) | |

The section also holds local components ([105:3](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=105-3)):

- `NN/Notification`, with Title, Body and Time props
- `NN/App icon`, cloned from v7 frame 11, as shipped
- `NN/Switch`
- `NN/Chip`
- `NN/Radio`
- Satoshi 600 title outlines made from the app's own `Satoshi-Variable.woff2`
