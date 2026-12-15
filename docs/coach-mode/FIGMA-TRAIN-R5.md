# Train round 5: lifting tab, Coach and Quick log (Figma map)

- **Scope:** Fin's scope redesign of 2026-12-15, 11:00 AM CT (SPEC.md, revision 3). Design only: no app code changed.
- **File:** `qiuJYDqhPFgJT9stRGG80N`, page `245:2`. **Section:** `337:11448`, "13   Train r5 · Lifting tab, Coach and Quick log", beside round 3 (`314:8140`, left untouched).
- **Exports:** `/Users/fin/mike-ads-out/mike/coach-train-r5/`: 40 screen PNGs at 402×874, plus the mascot boards, `22-motion-notes.png`, `contact-sheet.png` (the whole section) and `screens.json` (every node id and link).
- **Type and tokens:** Inter (kept from round 3; no new fonts, so Open Foundry was not needed). Mike's colours, food icons, status bar, toggle and dock come from the existing components. The macro dots use #5DBB3F / #4C7DF0 / #F0604D.
- **New component:** Coach mascot pose, `337:11451` (light) and `337:11515` (dark). It is the original Sprig face with a coral headband (#EF5B4C) and a dumbbell. Sprig itself (`248:18` / `248:231`) is unchanged.

| # | Frame | Light | Dark | PNG stem | Fin's item |
|---|---|---|---|---|---|
| 01 | Train · Free | `338:11548` | `338:12251` | `01-train-free` | 1, 2, 3, 10 |
| 02 | Train · Coach | `338:11701` | `338:12403` | `02-train-coach` | 1, 2, 8 |
| 03 | Reward progress (sheet) | `338:11874` | `338:12575` | `03-reward-progress` | 10 |
| 04 | Reward unlocked | `338:12049` | `338:12749` | `04-reward-unlocked` | 10 |
| 05 | Program library | `338:12155` | `338:12854` | `05-program-library` | 3 |
| 06 | Workout · Rest running | `339:11968` | `339:12876` | `06-workout-rest-running` | 4, 5 |
| 07 | Workout · Free · Discard | `339:12171` | `339:13078` | `07-workout-free-discard` | 4 |
| 08 | Rest timer · Set it | `339:12263` | `339:13169` | `08-rest-timer-set` | 5 |
| 09 | Minimized · Today | `339:12503` | `339:13408` | `09-minimized-today` | 4 |
| 10 | Discarded · Undo | `341:12522` | `341:13314` | `10-discarded-undo` | 4 |
| 11 | Finish · Unfilled set | `341:12680` | `341:13471` | `11-finish-unfilled-set` | 6 |
| 12 | Workout completed | `341:12834` | `341:13624` | `12-workout-completed` | 7 |
| 13 | New records | `341:12949` | `341:13738` | `13-new-records` | 7 |
| 14 | Completed · No records | `341:13034` | `341:13822` | `14-completed-no-records` | 7 |
| 15 | Coach chat · Coach | `341:13133` | `341:13920` | `15-coach-chat` | 8 |
| 16 | Coach · Free | `342:13014` | `342:13808` | `16-coach-free` | 8, 10 |
| 17 | Coach paywall | `342:13089` | `342:13882` | `17-coach-paywall` | 8 |
| 18 | Today · Quick log entry | `342:13218` | `342:14010` | `18-today-quick-log-entry` | 9 |
| 19 | Quick log · Typing | `342:13593` | `342:14384` | `19-quick-log-typing` | 9 |
| 20 | Quick log · Logged | `342:13705` | `342:14495` | `20-quick-log-logged` | 9 |
| 21 | Coach mascot pose board | `337:11482` | `337:11546` | `21-coach-mascot-pose` | 8 |
| 22 | Motion notes board | `342:14671` | — | `22-motion-notes` | 4, 5, 7, 10 |

## Sample story

Monday Dec 14, 2026. Full body A from Full body 3-day: leg press 95 kg × 6 (last time 90 × 10), machine chest press 40 kg × 9, dumbbell RDL 22 kg × 10 (last time 20 × 10). December workouts on the 1st, 2nd, 4th, 6th, 8th, 9th, 11th and 13th. Reward window Dec 3–16: 6 of 8 workouts and 9 of 10 food days, 3 days left. Once unlocked, Coach is free until Wed, Dec 23. The paywall trial bills from Dec 21. Quick log adds lunch (salmon, white rice, avocado), a snack (berry smoothie) and dinner (baked potato, beef chili), all new foods next to Today's existing breakfast.

## Research (Inspicado, no sign-in needed)

- Hevy rest timer sheet `1a6e554f-6e4e-47e2-96d7-3130b2761a26` (rest set per exercise): led to the typed rest sheet, with "same rest for every set".
- Hevy "Workout in Progress · Resume / Discard" bar `bf009e87-390d-49da-9899-a1e32a1e9d5f`: led to the bubble. Mike's version drops Hevy's discard confirmation and uses Undo.
- Hevy empty log with Discard Workout `a96f5ccd-6682-4358-9402-0ae3a70f3ac9`, and Explore Routines `c3143e37-c87b-431f-80ad-87637ce62d7b`: led to the collapsible library.
- Hevy muscle-distribution body map `86efd7f0-76d0-4934-a354-e72a388850a0`: led to the simpler front and back chart.
- Cal AI "Describe what you ate" with voice log `e363d6fb-4e38-49e3-996d-b3b6a9c5b67f`: led to Quick log as a notes page with dictation.
- Strava trial upsell `708c082e-03cc-44ca-9876-4ec9b32c3869`: an example of what not to copy (all-caps label).

## Emil Kowalski skills used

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
- **learn-taste:** a set-row rule was drawn from Fin's liked feedback. It is proposed in SPEC §13 G, not written to DESIGN.md, because the skill writes only approved rules.
- **prototype:** not run. This round is a static Figma pass and the skill builds live coded variants. It is the next step if Fin wants to compare bubble or Quick log directions in a browser.

## Review history

1. **Opus 5.5 (high effort) visual review of all 40 PNGs:** PASS WITH FIXES, with 5 must-fixes.
   - The RDL card on 11 was empty.
   - The RDL numbers on 13 disagreed with 07.
   - "Foundation · Day B is next" matched no program in the library.
   - Quick log re-logged Today's breakfast.
   - The Quick log subtitle crowded the mic.

   All five were fixed. 9 of the 13 should-fixes were also done:
   - Leg press rest is 2:30 after the sheet.
   - "Arms" was added to the body chart caption.
   - Copy on 14 no longer promises Coach.
   - The earn link on 16 now shows both counts.
   - The library clears the tab bar.
   - "95 kg" uses non-breaking spaces in chat.
   - The Coach note card fits its text.
   - The motion notes now agree with the screens.
   - Quick log rows have macro dots and a Done button.

   Left as open notes:
   - The workout screens show no free-versus-paid marker.
   - The Coach mascot's dumbbell reads as floating.
   - The dark toggle is a lime green; it is the file's existing component.
   - Paywall card spacing is unchanged from round 3.
2. **A fresh Opus 5.5 (high) re-check:** all 5 must-fixes were FIXED. It found one regression: the new RDL rows were blank. They now show three completed sets at 22 kg × 10. It also found that 19 and 20 had lost their status bar (restored), and suggested "Day A today" in place of "Day B is next" (done). The orchestrator checked the last fixes on screenshots and re-exported the PNGs.
