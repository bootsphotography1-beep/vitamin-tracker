# Train round 6: lifting tab, Coach and Quick Log (Figma map)

- **Scope:** Fin's scope redesign of 2026-12-15, 11:00 AM CT (SPEC.md, revision 3), plus Fin's follow-up decisions of 2026-12-15, 11:55 AM CT (SPEC.md follow-up list, which wins where it differs), plus Fin's 11:58 AM CT direction for the completion body chart. Design only: no app code changed.
- **Filename:** retained from round 5 (`FIGMA-TRAIN-R5.md`); this map now describes round 6.
- **File:** `qiuJYDqhPFgJT9stRGG80N`, page `245:2`. **Section:** `337:11448`, now named "13   Train r6 · Lifting tab, Coach and Quick Log", beside round 3 (`314:8140`, left untouched).
- **Exports:** `/Users/fin/mike-ads-out/mike/coach-train-r6/`: 42 mobile-screen PNGs at 402×874 (21 screens × light/dark: 01–20 and the new 23), plus 3 board PNGs (21 light/dark and 22), `contact-sheet.png` (the whole section) and `screens.json` (every node id and link).
- **Type and tokens:** Inter (kept from round 3; no new fonts, so Open Foundry was not needed). Mike's colours, food icons, status bar, toggle and dock come from the existing components. The macro dots use #5DBB3F / #4C7DF0 / #F0604D, and logged or matched foods show precise macros (exact kcal and macro grams, tabular numbers).
- **New component:** Coach mascot pose, `337:11451` (light) and `337:11515` (dark): the original Sprig face with a coral headband (#EF5B4C), holding a dumbbell with a hand gripping the bar. Sprig itself (`248:18` / `248:231`) is unchanged.
- **All existing frame IDs and PNG filenames are retained.** The only new mobile screen is 23. Screens 12 and 14 keep their frame IDs; their front/back silhouette nodes are new (see the note under the table).

| # | Frame | Light | Dark | PNG stem | Tier shown in r6 | Fin's item |
|---|---|---|---|---|---|---|
| 01 | Train · Free | `338:11548` | `338:12251` | `01-train-free` | Free | 1, 2, 3, 10 |
| 02 | Train · Premium | `338:11701` | `338:12403` | `02-train-coach` | Premium | 1, 2, 8 |
| 03 | Reward progress (sheet) | `338:11874` | `338:12575` | `03-reward-progress` | Free | 10 |
| 04 | Reward unlocked | `338:12049` | `338:12749` | `04-reward-unlocked` | Free | 10 |
| 05 | Program library | `338:12155` | `338:12854` | `05-program-library` | Free | 3 |
| 06 | Workout · Rest running | `339:11968` | `339:12876` | `06-workout-rest-running` | Premium | 4, 5 |
| 07 | Workout · Free · Discard | `339:12171` | `339:13078` | `07-workout-free-discard` | Free | 4 |
| 08 | Rest timer · Set it | `339:12263` | `339:13169` | `08-rest-timer-set` | Premium | 5 |
| 09 | Minimized · Today | `339:12503` | `339:13408` | `09-minimized-today` | Premium | 4 |
| 10 | Discarded · Undo | `341:12522` | `341:13314` | `10-discarded-undo` | Free | 4 |
| 11 | Finish · Unfilled set | `341:12680` | `341:13471` | `11-finish-unfilled-set` | Free | 6 |
| 12 | Workout completed | `341:12834` | `341:13624` | `12-workout-completed` | Free | 7 |
| 13 | New records | `341:12949` | `341:13738` | `13-new-records` | Free | 7 |
| 14 | Completed · No records | `341:13034` | `341:13822` | `14-completed-no-records` | Free | 7 |
| 15 | Coach chat · Premium | `341:13133` | `341:13920` | `15-coach-chat` | Premium | 8 |
| 16 | Coach · Free | `342:13014` | `342:13808` | `16-coach-free` | Free | 8, 10 |
| 17 | Coach paywall | `342:13089` | `342:13882` | `17-coach-paywall` | Free offer | 8 |
| 18 | Today · Quick Log entry | `342:13218` | `342:14010` | `18-today-quick-log-entry` | Premium | 9 |
| 19 | Quick Log · Typing | `342:13593` | `342:14384` | `19-quick-log-typing` | Premium | 9 |
| 20 | Quick Log · Logged | `342:13705` | `342:14495` | `20-quick-log-logged` | Premium | 9 |
| 21 | Coach mascot pose board | `337:11482` | `337:11546` | `21-coach-mascot-pose` | Board | 8 |
| 22 | Motion notes board | `342:14671` | — | `22-motion-notes` | Board | 4, 5, 7, 10 |
| 23 | Today · Quick Log locked · Free | `349:13692` | `349:14052` | `23-today-quick-log-locked` | Free (locked) | 9 |

Notes on the table:

- **Tier shown in r6** is the variant drawn in the r6 frame. Entitlement stays as in SPEC §2a/§10: the rest timer (08) and the minimized bubble (09) are free features, drawn here in a Premium session/Today context; 06 is drawn as the Premium logger and 12 as the Free completion (SPEC lists both as Free + Premium parts); 18 is drawn unlocked for Premium and is paired with the new locked Free entry on 23. Workout headers and the frame labels distinguish Free and Premium sessions.
- **Front/back silhouettes on 12 and 14 are new nodes inside the retained frames** (Fin, 11:58 AM CT): generic, realistic front and back silhouettes with shaped muscles filled green where worked, neutral inactive regions, and no medical detail or round blobs.
  - 12 (Workout completed): light front `351:14002`, back `351:14025`; dark front `351:14048`, back `351:14071`.
  - 14 (Completed · No records): light front `351:14094`, back `351:14117`; dark front `351:14140`, back `351:14163`.

## 11:55 decisions applied in r6

Applied per the updated SPEC.md (revision 3, follow-up list). Where the follow-up list differs from older SPEC text, it wins.

- **Train is final**, with a dumbbell icon; the bar is Today · Trends · Train plus "+".
- **Free users get neither Coach chat nor Quick Log; both are Premium,** with no free daily allowance. On Today, free users see one compact locked Quick Log entry (23, one row with a lock; tapping it opens the paywall). Premium means an active subscription, the 7-day Coach trial, or the reward week. 18 shows the unlocked Premium entry.
- **Quick Log meal:** the words in the line win ("for lunch" → lunch); with no meal words, the time of day decides.
- **Real model, no rule-based substitute:** Coach chat and Quick Log use Claude Haiku via a Tin-style server proxy, with Fin's Anthropic key only on the server. No rule-based chat or parser, and no Gemini.
- **Model context** — Only calories, macros, micros and body weight may reach Haiku. Keep raw input, workout history, identifiers and all GLP-1 data local. Apply the same allowlist at the proxy. Validate the privacy design in SPEC §9 before implementation.
- **PRs stay local and have two kinds** (both tracked, both may fire, compared per kind): heaviest weight, and highest single-set volume (weight × reps). See the sample story below.
- **Reward:** rolling 14-day window; a qualifying food day needs at least one logged food; 8 workouts + 10 food days in the same rolling window earns a repeatable in-app week of Premium; trial time does not count; people who already pay keep their plan; device-clock changes are accepted for v1.
- **Coach grip** — The light and dark Coach masters include forearm and grip layers `352:14002` and `352:14022`. Board 21 shows each at 96 and 154 pt.
- **§13 G learn-taste rule is approved** and now lives in `DESIGN.md` §3: logger set rows keep the liked round-3 style (section `314:8140`).
- **Lessons applied:** preserve the liked round-3 set rows exactly; keep Today compact (Quick Log, locked on 23 or unlocked on 18, is one row under the summary — nothing else is added to Today); precise macros everywhere a food is shown logged or matched; macro colours #5DBB3F / #4C7DF0 / #F0604D.

## Sample story

Monday Dec 14, 2026. Full body A from Full body 3-day: leg press 95 kg × 6 (last time 90 × 10), machine chest press 40 kg × 9, dumbbell RDL 22 kg × 10 (last time 20 × 10). December workouts on the 1st, 2nd, 4th, 6th, 8th, 9th, 11th and 13th.

Reward sample (rolling window): Dec 1–14 holds 8 workouts and 9 food days. The reward unlocks after food day 10 in the same rolling 14 days, with the free Premium week running until Dec 21. The paywall trial (frame 17) bills from Dec 21 for a Dec 14 start.

New records (frame 13), one PR of each kind:

- **Leg press — heaviest weight:** 95 kg × 6 beats the previous heaviest weight of 90 kg. It is not a volume record: 95 × 6 = 570 against 90 × 10 = 900.
- **Dumbbell RDL — highest single-set volume:** 22 kg × 10 = 220 kg·reps beats 20 kg × 10 = 200 kg·reps. It is not a weight record: 22 kg had already been lifted previously with fewer reps.

Quick Log adds lunch (salmon, white rice, avocado), a snack (berry smoothie) and dinner (baked potato, beef chili), all new foods next to Today's existing breakfast (frame 18 is the Premium entry; frame 23 is the locked Free entry). Coach chat (frame 15) works only within the limited model context above: it does not quote workout sets, loads or PRs.

## Research (Inspicado, no sign-in needed)

- Hevy rest timer sheet `1a6e554f-6e4e-47e2-96d7-3130b2761a26` (rest set per exercise): led to the typed rest sheet, with "same rest for every set".
- Hevy "Workout in Progress · Resume / Discard" bar `bf009e87-390d-49da-9899-a1e32a1e9d5f`: led to the bubble. Mike's version drops Hevy's discard confirmation and uses Undo.
- Hevy empty log with Discard Workout `a96f5ccd-6682-4358-9402-0ae3a70f3ac9`, and Explore Routines `c3143e37-c87b-431f-80ad-87637ce62d7b`: led to the collapsible library.
- [Hevy Statistics · last 7 days body graph](https://inspicado.com/reference/cf2a2ec4-b4c9-4a33-96b3-c316e7165a3b/d5223b16-da91-4066-bcfe-9dc9001444a9) `d5223b16-da91-4066-bcfe-9dc9001444a9` (Inspicado resource `2504940080688361`): visual reference for the front/back body chart on 12 and 14.
- [Fitbod Muscle Recovery](https://inspicado.com/reference/3bdabe9b-9287-43ff-9758-82b6558538a9/67d5dd00-b769-4789-b6de-a74c7cc8a00b) `67d5dd00-b769-4789-b6de-a74c7cc8a00b` (Inspicado resource `2263013735036472`): second visual reference for the front/back body chart on 12 and 14.
- Correction to r5: Hevy muscle-distribution body map `86efd7f0-76d0-4934-a354-e72a388850a0`, cited in round 5, was on recheck only a menu, not a body map. It is not the source for the r6 silhouettes; the two references above are.
- Cal AI "Describe what you ate" with voice log `e363d6fb-4e38-49e3-996d-b3b6a9c5b67f`: led to Quick Log as a notes page with dictation.
- Strava trial upsell `708c082e-03cc-44ca-9876-4ec9b32c3869`: an example of what not to copy (all-caps label).

## Emil Kowalski skills used (r5, carried into r6 except where superseded above)

- **ask-emil** routed the motion questions to review-animations and gestures, and the build questions to pick-ui-library.
- **review-animations**, with STANDARDS.md and **gestures**, set the motion spec on board 22 for:
  - Minimize to bubble: tracks the finger 1:1, settles with a velocity-seeded spring, can be interrupted, never starts from scale(0).
  - Rest countdown: no digit animation, since it changes every second; the bar uses a linear scaleX.
  - Confetti: one burst under 1.2 s, then a 30 ms stagger on the body chart.
  - Reward unlock: scale 0.9 to 1 with the existing pop curve.
  - Toasts: Sonner-style, 400 ms ease, transitions.
  - Unfilled-set scroll: 300 ms in-out, then a 160 ms red fade.
  - Reduce Motion keeps only the fades.
- **pick-ui-library:** Sonner for the Undo toasts and Base UI Drawer for the rest and reward sheets (the app is React in Capacitor). Confetti has no curated pick; a small canvas burst is flagged as off-list.
- **learn-taste:** a set-row rule was drawn from Fin's liked feedback. In r5 it was only proposed (SPEC §13 G); it is now approved (11:55 decision 12) and lives in `DESIGN.md` §3, and the liked set rows are preserved in r6.
- **prototype:** not run. This round is a static Figma pass and the skill builds live coded variants. It is the next step if Fin wants to compare bubble or Quick Log directions in a browser.

## Round 6 visual checks

Astra high reviewed all 45 PNGs and requested fixes on 09, 11 and four light captions. The corrected exports show elapsed and rest time above the dock, keep food macros clear of the bubble, and scroll the incomplete set into view above the home indicator. The cancellation and logging captions now measure 6.33∶1 on white and 4.66∶1 in dark mode. The free intro includes both reward counts. The dock fade begins below the last visible macro line.

A fresh Astra high review passed all 12 rechecked states in both themes, including the two completion outcomes, both record calculations, the grip and the locked and unlocked Today entries. The final contact sheet measures 6028 × 4693 px. These checks cover static screens. Entitlements, gestures, proxy requests and automatic logging remain unimplemented.

## Review history — r5 (historical)

The following findings describe the earlier round 5 PNGs.

1. **Opus 5.5 (high effort) visual review of all 40 PNGs:** PASS WITH FIXES, with 5 must-fixes.
   - The RDL card on 11 was empty.
   - The RDL numbers on 13 disagreed with 07.
   - "Foundation · Day B is next" matched no program in the library.
   - Quick Log re-logged Today's breakfast.
   - The Quick Log subtitle crowded the mic.

   All five were fixed. 9 of the 13 should-fixes were also done:
   - Leg press rest is 2:30 after the sheet.
   - "Arms" was added to the body chart caption.
   - Copy on 14 no longer promises Coach.
   - The earn link on 16 now shows both counts.
   - The library clears the tab bar.
   - "95 kg" uses non-breaking spaces in chat.
   - The Coach note card fits its text.
   - The motion notes now agree with the screens.
   - Quick Log rows have macro dots and a Done button.

   Left as open notes in r5:
   - The workout screens show no free-versus-paid marker.
   - The Coach mascot's dumbbell reads as floating.
   - The dark toggle is a lime green; it is the file's existing component.
   - Paywall card spacing is unchanged from round 3.
2. **A fresh Opus 5.5 (high) re-check (r5):** all 5 must-fixes were FIXED. It found one regression: the new RDL rows were blank. They now show three completed sets at 22 kg × 10. It also found that 19 and 20 had lost their status bar (restored), and suggested "Day A today" in place of "Day B is next" (done). The orchestrator checked the last fixes on screenshots and re-exported the PNGs.
