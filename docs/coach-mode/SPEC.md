# Coach mode for Mike — scaffold spec

- **Status:** scaffold for review. Nothing is implemented, and no UI code will be written until Fin approves the Figma PNGs.
- **Date:** 2026-12-15
- **Branch:** `feat/mike-coach-mode`, branched from `feat/mike-inspicado-screens` at `32a5f05a`.
- **Vault copy:** `AI agents brain/Agents/projects/native-apps/vitamin-tracker/coach-mode/`
- **Code scaffold:** `src/lib/coach/types.ts`, `rules.ts` and `copy.ts`, plus `tests/coach-scaffold.test.ts`. These are types, constants and copy only. Nothing in the app imports them, and the test enforces that.

> **Fin's brief:** "explore how to actually implement into Mike the coach mode of Mike. Potentially that could be a new tab that mimics what Hevy does except have pre loaded splits, workouts, and videos on how to perform each exercise. Coach mode would emphasize lifting heavy over 'toning' and push the user to get better each session. He would produce feedback on where the user could improve and if they are plateauing and recommend to switch out exercises."

---

## 1. Summary of recommendations

| Question | Recommendation |
|---|---|
| Where it lives | Coach is an opt-in 4th destination in the floating pill, called **Train**: Today · Train · Trends · Mike. It only appears once Coach mode is switched on, so people who don't lift keep today's 3-item bar. While a session is running, a slim resume bar shows above the pill on every tab. |
| Who coaches | **Mike.** Coach is Mike's voice, and the copy is rule-based and runs on the device. No AI model is involved, because Mike's cloud answers are switched off (`mikeAnswersEnabled() === false`) and workout data is health data. |
| Programs | Six original templates. MVP ships three: **Foundation 2-day**, **Full body 3-day** and **Upper/lower 4-day**. |
| Overload | **Double progression** by default: hold the load until every working set reaches the top of its rep range at 1–2 reps in reserve, then add the smallest real increment. Novice main lifts use linear progression. |
| Plateau | **Stall:** 3 flat exposures, which triggers a 10% reset. **Plateau:** a stall after one reset, or 6 flat exposures, which triggers a swap suggestion. **Regression:** e1RM down 5% over 2 exposures, which triggers a recovery or nutrition check first. Coach checks nutrition before it blames the exercise. |
| Nutrition tie-in | While Coach is on, a protein **floor of 1.6 g/kg/day** is applied inside `estimateNutritionTargets`, which stays the single path for macro targets. A protein nudge appears on training days. A "protein priority" flag from the appetite-support profile raises the default program to Foundation and keeps the nudge on. |
| Exercise videos | **Buy files once and bundle them offline.** The pick is **MoveKit Gym Pack, $329 one-time, 474 exercises**, with Complete at $399 for 697. Prices were double-checked. Get written licence confirmation for in-app offline bundling before paying. Fallbacks are Exercise Animatic ($599 list, $300 sale) and Vital Animations ($49 / $149). Streaming APIs don't fit (see §8). |
| Data | Stored on the device first (`mike:coach:v1`). Phase 2 syncs programs and settings as account documents, and sessions through a new `workout_sessions` table using the same insert-or-compare-and-set pattern as diary entries. That migration needs Fin's approval and must never be applied remotely before then. |
| MVP | Train tab, three programs, about 100 exercises with demos, session logger, rest timer, "Mike's call" next-set targets, PRs, stall/plateau/swap feedback, session summary, on-device storage and export. |

---

## 2. Where Coach lives in Mike's navigation

**Today's bar** (`src/components/navItems.ts`) is a floating glass pill with three destinations, Today (`diary`), Trends (`nutrients`) and Mike (`recommendations`), plus a separate floating "+" for adding food. "You" opens from the avatar. Horizontal swipe moves between every tab (`usePageSwipe`).

| Option | For | Against | Verdict |
|---|---|---|---|
| **A. 4th tab "Train", opt-in** | A workout is a dense, glanceable table used between sets, so it needs its own home. This matches Hevy and Fitbod, which both put the workout on its own tab. People who don't lift never see it. | Four items in the pill means the glass layout and the swipe order must be redesigned. | **Recommended** |
| B. Inside the Mike tab (Chat / Coach switch) | "Coach is Mike" is literal, and the bar stays the same. | The Mike tab is a chat thread. Logging sets inside a chat is slow, the two modes fight for the keyboard, and a second level of navigation is hidden. | No |
| C. A Today card that opens a full-screen session | Smallest change. | Program, history and library have no home, and Today is already full (Fin moved Weight and Sleep off it on 2026-12-12). | Only as the Today integration (§6.3) |

**Details of the recommendation**

- **Order:** Today · Train · Trends · Mike. Train is a daily action like Today, while Trends and Mike are reflective. Swipe order follows the bar.
- **Switching on:** from More > Coach, from a one-line "Want Mike to coach your lifting?" row on Trends, or from onboarding later (phase 2). Switching off hides the tab and keeps the data.
- **During a session:** the "+" still logs food. A resume bar (exercise name, set count, rest countdown) sits above the pill on other tabs, as Hevy does. Tapping it returns to the logger.
- **Mike tab:** Coach's latest note can appear as a Mike message (phase 2, Fin to decide), so Coach and chat stay one voice.

---

## 3. Preloaded splits and programs

All names and structures are original and generic. No branded program names are used.

| # | Program | Days/wk | Level | Session | Equipment | Progression | MVP |
|---|---|---|---|---|---|---|---|
| 1 | **Foundation** | 2 | New to lifting | ~40 min | Machines + dumbbells | Double, 6–10 reps | ✅ |
| 2 | **Full body 3** | 3 | Beginner → novice | ~50 min | Barbell, dumbbells, cable | Linear on main lifts (5–8), double on accessories | ✅ |
| 3 | **Upper / lower 4** | 4 | Intermediate | ~60 min | Full gym | Double, with a top set on the main lift | ✅ |
| 4 | Push · pull · legs | 3 or 6 | Intermediate | ~60 min | Full gym | Double | Phase 2 |
| 5 | Strength 3 | 3 | Intermediate | ~60 min | Barbell | Top set 3–5 + back-offs at −10% | Phase 2 |
| 6 | Dumbbell only 3 | 3 | Any | ~45 min | Dumbbells + bench | Double | Phase 2 |

**Foundation (example)** is the default for people who have never trained (PwC: 41% of GLP-1 users haven't) and for anyone with the protein-priority flag.

- **Day A:** leg press 3×6–10 · machine chest press 3×6–10 · seated cable row 3×8–12 · dumbbell Romanian deadlift 3×8–10 · plank 3×30–45 s
- **Day B:** goblet squat 3×6–10 · lat pulldown 3×8–12 · seated dumbbell shoulder press 3×6–10 · hip thrust (machine or barbell) 3×8–10 · cable crunch 3×10–15

**Heavy, not "toning".** Main lifts default to 3–8 reps and nothing defaults above 15 (`DEFAULT_REP_RANGES`). Working sets aim for 1–2 reps in reserve. When someone picks "tone up" or "look toned" as a goal, Coach maps it to muscle with this copy: "Toned is muscle you can see. Heavier sets in the 5–10 range build it." A working set 3 or more reps past the top of its range triggers "too light, add weight next set".

Program data will be a bundled static file (`src/data/coachPrograms.ts`, phase 1), not remote content.

---

## 4. Session logging flow, compared with Hevy, Strong and Fitbod

**Research:** Inspicado MCP, read 2026-12-15, no sign-in needed. Hevy edition `2e8aa5bb` (screens published 2025-10-13, 295 screens, 40 flows). Fitbod edition `78b57dd0` (published 2022-06-07, 216 screens, 51 flows; **this capture is older, so the current app may differ**). **Strong is not in Inspicado's catalogue** (searched by name and by text). The Mobbin MCP fallback returned "requires a paid plan", so the Strong column below comes from general product knowledge and is **unverified**.

| Step | Hevy (Inspicado) | Fitbod (Inspicado, 2022) | Strong (unverified) | **Mike Coach proposal** |
|---|---|---|---|---|
| Start | Workout tab → routine → Start | Workout tab generates the day from muscle "recovery %" (e.g. "Chest, Back, Quadriceps, Abs · 100%") → "Start Workout" | Template → Start | Train shows **today's session from the program** with "Mike's call" targets → Start |
| Header | "Log Workout", timer icon, blue **Finish**; stats Duration / Volume / Sets | Filmed video hero per exercise | Timer + Finish | Exercise name + set progress; Finish stays visible; no volume vanity stat at the top |
| Set rows | Table with columns `SET · PREVIOUS · KG · REPS · ✓`; warm-up row "W"; typed inputs; "Add Set" | One exercise per screen; big numerals "10 REPS / 20 POUNDS"; rest rows between sets; "LOG SET" | Table with Previous column, typed inputs, check | Hevy's dense table, in **sentence case** ("Set · Last time · Weight · Reps"), **typed** weight and reps (no steppers), plus a **target line** per set ("Mike: 82.5 kg × 6–8"). Tick to complete, swipe to delete with undo |
| Targets | Previous values only | "Typical for your health profile… After a few workouts Fitbod learns your capacity" | Previous only | **Mike's call** (§5) with the reason one tap away ("Every set hit 8 last time") |
| Rest | Per-exercise "Rest Timer: 2min 30s"; bottom sheet with −15 / +15 / Skip | Inline "0:30 REST" rows | Auto rest timer | **Inline bar** above the keyboard area with −15 / +15 / Skip; timestamp-based plus a local notification, so it survives the app going to the background |
| How-to | Exercise detail tabs Summary / History / How to / Leaderboard; looping 3D anatomical figure with highlighted muscles + numbered steps | Filmed clip at the top of the set screen; "Downloading gifs to device" setting (offline media) | Instructions | Tap the exercise name to open a **how-to sheet**: looping demo, 3–5 cues, muscles, "Swap exercise". Media bundled for offline use |
| Swap | Replace exercise from the list | "Best Replacements / Your Equipment" sheet with filmed thumbnails | Replace | **Coach's picks first**, each with a reason ("Same muscles, new angle"), then the full library filtered by equipment |
| Finish | "Nice work! This is your 1st workout": Duration 1h 5min · Volume 1,740 kg · Sets 17 → share card + confetti | Summary + share | Summary + PR list | **Mike's review first**: PRs, then "next time" calls, then a protein nudge if relevant. No confetti; share is secondary |

**What to copy:** Hevy's table density and the "previous" column, Fitbod's per-set targets and replacement sheet, Fitbod's offline media download.

**What not to copy:** all-caps column labels (both apps use them), +/- steppers, confirmation dialogs, confetti-first finish, and a volume number as the headline (it rewards junk volume over heavier sets).

**Naming note:** Hevy's "Hevy Coach" is a trainer-to-client web tool ("a tool for personal trainers and coaches to train their clients"), not an AI coach. Mike's Coach is a different product. "Coach" is a generic word, but the overlap is worth knowing for marketing copy.

**Inspicado references:** Hevy log workout `…/3c0f68f3-69ee-4892-bce4-3939fcce734e`, rest sheet `…/71e7447a-…`, finish `…/db9dd20e-…`, how-to `…/c1d69923-…`, Hevy Coach `…/92043d6a-…`. Fitbod home `…/a0b86920-…`, log set `…/c7f9c3b8-…`, replace `…/d79295e3-…`, reps-and-weight tip `…/385f0888-…`. Full links are in the vault session note.

---

## 5. Progressive overload, PRs and plateaus

All of this runs on the device as pure functions over the person's own log. The contracts are in `src/lib/coach/rules.ts`, and the numbers are product defaults.

### 5.1 Terms
- **Working set:** kind `working`, completed. Warm-ups never count.
- **Exposure:** one session's working sets for one exercise (`Exposure`). An exposure is ignored when less than 50% of its planned sets were done, or when it was a deload.
- **e1RM:** Epley, `load × (1 + reps / 30)`, using only sets of 12 reps or fewer. It is used for trend detection, not shown as a "max".

### 5.2 Next-session target ("Mike's call")
```
first exposure      → "Work up to a set of {min} at about 2 reps left." Coach learns from it.
double progression  → every working set ≥ top of range at RIR ≤ target?  → add one increment, reps back to min
                      otherwise                                           → same load, +1 rep on the weakest set
linear (novice main)→ all sets done at target reps?                       → add one increment
                      missed 2 sessions in a row                          → reset (5.4)
pain flag last time → hold load, offer a swap; never add load on that exercise next time
too light           → any set ≥ max + 3 reps → suggest an increment for the next set, right away
```
Increments default to kg: upper barbell +2.5, lower barbell +5, dumbbell +2, machine +5; lb: 5 / 10 / 5 / 10. They are editable to match the gym's real plates and stacks. Loads always round to a real increment in the person's unit, and stay as typed.

### 5.3 Personal records
Four kinds are tracked per exercise from working sets: **heaviest load**, **best e1RM**, **most reps at a given load**, and **best set volume** (load × reps). A PR fires once per kind per session, using the best set. Bodyweight exercises use reps, or added load for weighted variations. A PR is shown in the logger as a quiet inline mark and in the summary as the first line.

### 5.4 Stall, plateau and regression
| State | Rule (defaults in `PLATEAU_RULES`) | Coach action |
|---|---|---|
| Building | Fewer than 4 exposures | Says nothing about trend |
| Progressing | Any PR, added load or added reps in the window | Next-target calls only |
| **Stalled** | 3 consecutive flat exposures (top-set e1RM gain under 1%, no PR, no added load or reps) | Run the nutrition check (5.5). Then **reset**: drop about 10% (rounded to an increment) and rebuild. Count 1 reset |
| **Plateau** | Stalled again with at least 1 reset used, or 6 flat exposures | **Suggest a swap** (5.6) for 4 weeks, then offer to bring the original lift back |
| **Regressing** | Top-set e1RM down 5% or more across 2 exposures | Nutrition and recovery check first; hold the load. No swap |
| Window reset | A gap of more than 14 days | Trend restarts (time off is not a plateau) |

### 5.5 Nutrition-first check (Mike's advantage over Hevy and Fitbod)
Before calling a stall, Coach reads the last 7 days of the diary **on the device**:
- protein under target on 4 or more days → `protein-nudge` copy leads, and the reset is still offered;
- energy under 70% of target on 4 or more days → a food-first line ("Hard to add weight on very little food. Your calories ran well under target most of this week.");
- no diary data → skip the check silently (never assume).

### 5.6 Swap logic
1. **Hard filters:** equipment the person has; not on their excluded list; not flagged for pain in the last 14 days; not the same exercise.
2. **Score** (`SWAP_WEIGHTS`): same movement pattern +40, same primary muscle +30, equipment available +20, a different implement (barbell → dumbbell, free weight → machine) +10, not done in the last 28 days +10, same difficulty or easier +5.
3. Show the top 3 with reasons. The first session on a swap is a **calibration exposure** ("work up to a set at about 2 reps left"). Coach never guesses a load from a conversion ratio.
4. The swap applies to the program slot for 4 weeks. Then Coach asks: "Bring back bench press, or keep incline dumbbell press?"

### 5.7 Coach copy (`src/lib/coach/copy.ts`)
Lines are short, use sentence case and the person's own numbers, and push heavier sets. Examples:
- "New best on squat: 100 kg × 6. That beats your last top set by 2.5 kg."
- "Every set of bench hit 8. Next time, go up to 82.5 kg."
- "Bench has held at 80 kg for 3 sessions. Drop to 72.5 kg and build back up over the next few sessions."
- "Bench hasn't moved in 6 sessions, even after a reset. Try incline dumbbell press for the next four weeks, then come back to it."
- "Protein was under your target on 4 of the last 7 days. Muscle is built from it: aim for 130 g today."
- "You flagged lunges. Skip them today and try split squats instead. If pain keeps coming back, check in with a professional."

**Bans** (checked by a test): "tone/toning/toned", "deficient/deficiency", "guarantee(d)", "cure", "dose/dosing", "injection", all-caps words, and any medication or brand name. There are no injury promises and no medical claims. Pain always leads to a swap and "check in with a professional", never "push through".

---

## 6. Nutrition and appetite-support (GLP-1) mode

### 6.1 Protein
- While Coach is on, a **protein floor of 1.6 g per kg of body weight per day** applies, using the profile weight. It is applied **inside `estimateNutritionTargets`** as a floor on protein grams. Fin's 2026-12-12 rule keeps `macroSplit` and that function as the single source of macro grams, so Coach must not add a second target path. The basis is the protein meta-analysis of Morton et al., *Br J Sports Med* 2018;52:376–384 (a gains plateau around 1.6 g/kg/day). App copy never cites a health outcome, only "Muscle is built from protein."
- **Training days** (a session planned or logged): a protein line on Today ("Training day · 130 g protein target") and a summary nudge when the day's protein is behind.
- Protein uses Fin's protein colour **#5DBB3F** (carbs #4C7DF0, fat #F0604D). **Design conflict:** `PRODUCT.md` still lists older macro tokens (#4169D8 / #B8780E / #CF5F5F). The Figma pass should use Fin's colours, and the tokens file should be updated when the UI is built.

### 6.2 Appetite-support (GLP-1) mode
- Coach **never reads the answers directly**. `glp1Profile.ts` (on the allowlist) computes one neutral boolean, `proteinPriority`, and passes it in `CoachNutritionInput`. That keeps `src/lib/coach/` out of the GLP-1 privacy allowlist (`tests/glp1-privacy.test.tsx` still passes).
- With `proteinPriority`, Foundation becomes the default program, the protein nudge stays on even on rest days, and Train's empty state says "Lifting helps you keep muscle while you lose weight" (a general fitness statement with no medication reference). The exact wording needs Fin's review against App Store guideline 1.4.1.
- **Never:** dosing, drug or brand names, side-effect talk, medical claims, or the word "deficient". Nothing about this flag goes to analytics, Superwall, the account or any AI service.

### 6.3 Today integration
One compact line under the summary on training days ("Upper A today · 5 exercises · 55 min"), which opens Train. Nothing else moves on Today.

### 6.4 Apple Health
Mike already reads a workout **summary** (`appleHealth.ts`, 14 days). Phase 2 can **write** each finished session as an `HKWorkout` (traditional strength training), with permission, through the native plugin. Workout write is a new permission, so the consent copy changes.

---

## 7. Exercise library

- **Catalogue:** about 100 exercises for MVP (enough for three programs plus 2–3 swaps per slot), growing to about 200 in phase 2. It is a bundled static file (`src/data/coachExercises.ts`) using the `Exercise` type: id, name, movement pattern, primary/secondary muscles, equipment, load kind, difficulty, compound flag, cues, and media.
- **Text data:** written in-house, or seeded from **free-exercise-db JSON**, which is public domain (Unlicense). **Do not ship its JPGs**: the maintainer now warns their copyright is unclear.
- **Media:** keyed by our exercise id, with the vendor id and the licence record stored for audits (`ExerciseMedia`).

---

## 8. How-to videos: filming, licensing or animation

The full sourced comparison is in [`exercise-media-research.md`](exercise-media-research.md). It was written by a helper on 2026-12-15, and every price there carries its URL. MoveKit's prices and terms were re-read independently the same day.

| Route | Cost as published | Offline in a paid app? | Notes |
|---|---|---|---|
| **MoveKit Gym Pack** (3D, one consistent faceless figure, MP4 + poster + JSON) | **$329** one-time, 474 exercises; Complete **$399** for 697; $4.99 per clip — movekit.com/pricing (re-verified) | The helper read explicit self-host and serve permission. The independent re-read found "use in mobile and web applications" and "commercial products that generate revenue" but **no explicit offline or bundling sentence** → **get written confirmation before buying** | 12 months of new releases included; bans resale, competing libraries and AI training |
| Exercise Animatic (3D, up to 4K) | Ultimate Bundle **$599** list / **$300** sale as shown on 2026-12-15 | Paid and subscription iOS apps explicitly allowed; transcoding allowed (re-verified). Bundling not stated explicitly → confirm | 2,600+ clips; manual fulfilment; heavy files |
| Vital Animations (1080p MP4) | Gym **$49** (400, male) / Gym Pro **$149** (800+, male + female) / Complete **$299** | EULA reportedly allows "Store the Assets offline inside your application" (not re-verified) | Cheapest. Check quality with the free pack |
| RepDB Standard (2D illustrated) | **$499** (+$99 female add-on) | Explicitly allowed per the helper (not re-verified) | Different art style |
| ExerciseDB.io dataset (GIFs) | **$199** / **$599** | Bundling allowed per its FAQ | GIF only; 1,394 exercises |
| MuscleWiki API (filmed, front + side, male + female) | $10 → $199.99/month | **No**: media is streaming only, with mandatory attribution and branding | Best filmed coverage, wrong licence for offline use |
| WorkoutX / YMove / AscendAPI V2 (hosted) | $19–$349/month | No, or Scale-tier cache only; rights end when the subscription ends | Monthly dependency |
| **Film our own** | One published UK exercise-library package: **£2,500 + VAT** for up to 100 clips (half day), **£3,250 + VAT** for up to 300 (full day). A trainer or demonstrator buyout rate is **not published**. | Ours | Brand-specific; later investment |
| Commission 3D | Freelancer listings **$20–$150 per clip**; studio custom work "from $7,000"; no standard price published | If contracted | Only for gaps or a proprietary character |

**Recommendation:** buy MoveKit Gym ($329) once the licence is confirmed in writing for bundled offline playback in a paid iOS app. Bundle only the clips Mike uses, transcoded to phone size (roughly 720p H.264, 3–5 s loops). If MoveKit can't confirm, Vital Animations Gym Pro ($149) is the low-cost fallback after a quality check, and Exercise Animatic is the wide-catalogue fallback. Filming Mike's own demos becomes a later brand investment, if one is wanted.

**Bundle size:** about 100 clips at around 0.5–1 MB each adds roughly 50–100 MB to the app (estimate; measure on the real files). Phase 2 option: ship about 30 and download the rest on first use into the app's container. That is still offline after the download, and still within the licence if it permits app storage.

---

## 9. Data model and on-device / sync plan

**Types:** `src/lib/coach/types.ts`: `Exercise`, `ExerciseMedia`, `Program`, `ProgramDay`, `ExerciseSlot`, `Enrollment`, `WorkoutSession`, `SessionExercise`, `LoggedSet`, `TypedLoad`, `PersonalRecord`, `Exposure`, `NextTarget`, `CoachFeedback`, `SwapCandidate`, `CoachSettings`, `CoachNutritionInput` and `CoachStore`.

**How it fits Mike's architecture**
- **Phase 1 (on the device):** one `localStorage` envelope, `mike:coach:v1` (`CoachStore`). Guests get Coach too, with no account wall, matching Mike's guest-first rule. At about 2 KB per session, a year of 4 sessions a week is about 400 KB, well inside WKWebView's localStorage. If history grows past about 2 MB, move sessions to IndexedDB behind the same store API.
- **Units:** `TypedLoad { amount, unit }` is stored as typed and never converted for display (the diary's rule from 2026-12-14). kg is derived for maths only.
- **Rest timer:** stored as an `endAt` timestamp, not a running JS interval (WKWebView pauses timers in the background), plus a local notification through the existing `nativeNotifications`, subject to the person's notification permission.
- **Unfinished session recovery:** reuse the diary's durable draft pattern, so a session survives app kill or relaunch, with a resume bar.
- **Export:** `dataExport.ts` gains sessions as CSV/JSON (phase 1). Delete-account erases them.
- **Phase 2 (account sync, Fin's approval needed):**
  - **Settings and enrollment** become new `account_documents` kinds (`coach_settings` object, `coach_programs` list) using the existing three-way item merge and provenance rules (`src/lib/sync/documents.ts`). No new table is needed.
  - **Sessions** go in a new table, `workout_sessions` (`owner_id`, `client_session_id` unique, `local_date`, `body jsonb`, `updated_at`, `edit_version`, `deleted_at`), with owner-only RLS. Pushes use insert-if-absent plus a compare-and-set PATCH on `edit_version`, exactly like `diary_entries` (sync `types.ts` facts 1–2). Soft delete only.
  - The migration file is written and held, **never applied remotely** without Fin. Per the standing rule, Grokius is told before it runs.
- **Privacy:** workout data never goes to PostHog (only screen-view and event names with no values, for example `coach_session_finished` with no weights, reps or exercise names), and never to Superwall attributes or any AI service. Add Coach's outbound-check files to a scan like `glp1-privacy.test.tsx` when the build starts.

---

## 10. Screen list for the Figma pass

Design rules: sentence case (no all-caps labels), few pills, typed amounts instead of +/- steppers, no delete or discard confirmations (undo instead), macro colours protein #5DBB3F / carbs #4C7DF0 / fat #F0604D, fonts from Open Foundry (https://open-foundry.com), light and dark, Dynamic Type up to AX XL, 44 pt targets.

1. **Coach opt-in:** "Want Mike to coach your lifting?" Goal (strength / muscle / just start), experience, days per week, session length, equipment.
2. **Program picker:** Mike's pick on top with a one-line reason, then the others.
3. **Program detail:** week view, days, exercises, "Start this program".
4. **Train home:** today's session card, Mike's latest note, this week's sessions, recent PRs, "Browse exercises".
5. **Session preview:** exercises with Mike's call per exercise, Start.
6. **Active logger** (key screen): exercise cards, set table (set · last time · weight · reps · ✓), target line, add set, notes, Finish. Also the keyboard-up state.
7. **Rest bar:** inline countdown, −15 / +15 / Skip; the background notification.
8. **Resume bar** over other tabs.
9. **How-to sheet:** looping demo, cues, muscles, "Swap exercise".
10. **Swap sheet:** Coach's 3 picks with reasons, then the library filtered by equipment.
11. **Set actions:** warm-up / working / drop, "This hurt" → swap, delete with undo.
12. **Session summary:** PRs, Mike's review ("next time" calls), protein nudge, Done (share is secondary).
13. **Exercise progress:** e1RM trend chart, PR list, state label ("Progressing" / "Stalled" / "Plateau"), history.
14. **Plateau card / swap recommendation:** why, what to try, for how long, keep or come back.
15. **Exercise library:** search, filters (muscle, equipment).
16. **Today line:** training-day row and protein target.
17. **Coach settings:** on/off, unit, increments (plates, dumbbell steps, machine steps), equipment, excluded exercises, rest sound.
18. **Empty and edge states:** no program, first session, offline media missing, no diary data for the nutrition check.
19. **Paywall touchpoint** (only if Fin gates Coach).

---

## 11. Phased build plan

| Phase | Scope | Exit check |
|---|---|---|
| **0 · Scaffold** (this) | Spec, types, rules, copy, guard test | Fin reviews the spec; Figma PNGs approved |
| **1 · MVP** | Opt-in Train tab + resume bar; programs 1–3; about 100-exercise catalogue with licensed bundled demos; logger with typed sets, warm-up/working types, undo; rest bar + notification; Mike's call (double/linear); PRs; stall → reset; plateau → swap; pain → swap; nutrition-first check; summary; exercise progress (simple); protein floor inside `estimateNutritionTargets`; Today line; on-device store, draft recovery, export; privacy scan test | Unit tests for every rule in §5 (fixtures for stall, plateau, regression, gaps, deloads, unit rounding); Release-simulator pass with the keyboard up; axe clean light and dark; no analytics values |
| **2 · Depth** | Programs 4–6; custom routine editor; supersets; account sync (documents + `workout_sessions`, after migration approval); Apple Health workout write; Coach notes in the Mike chat thread; about 200 exercises; on-demand media download | Two-device sync tests; RLS tests |
| **3 · Polish** | Live Activity / Dynamic Island rest timer; Watch logging; richer charts; filmed hero demos if wanted; AI coaching answers only if Mike's answers are switched on, with consent and with the privacy updates `mikeFeatures.ts` lists | Fin's call |

**MVP cut rationale:** progression, PRs and plateau/swap are cheap pure logic and are the reason Coach exists, so they ship in MVP even though plateau feedback only appears after weeks of data. Sync, the editor and integrations are what make workout apps large, so they wait.

---

## 12. Risks

1. **Scope creep.** Coach could turn Mike into a gym app. Mitigation: opt-in tab, three programs, no social feed, no leaderboard.
2. **Media licence ambiguity.** MoveKit's offline wording was not confirmed in an independent read, so get written confirmation before purchase. Hosted APIs would break offline use and stop working if the subscription lapses.
3. **Safety and liability.** Load advice can be read as instruction. Mitigation: conservative calibration sessions, pain → swap + "check in with a professional", no "push through", no injury promises, and a one-time "Lift within your limits" note at opt-in. Have Fin and legal review the copy.
4. **App Store 1.4.1 / health claims.** No medical claims and no medication references in Coach; the appetite-support empty-state copy needs review.
5. **Health-data privacy.** Workout logs plus diet data are sensitive. Keep them out of analytics, Superwall and AI services, and extend the static privacy scan to Coach.
6. **Nutrition target drift.** A second protein path would break Today's bars. Mitigation: floor applied inside `estimateNutritionTargets` only, with a test.
7. **Tab bar and gestures.** A 4th pill item changes the glass layout and the all-tab swipe. The logger's horizontal set swipes must not fight page swipe.
8. **WKWebView limits.** Background timers pause, the keyboard covers inputs (2026-12-11 feedback), and video autoplay or looping needs `playsinline` muted loops. Test on a device.
9. **Bundle size.** 50–100 MB of clips; measure, and consider on-demand download.
10. **Paywall timing.** The hard paywall starts at the end of the founding offer (`paywallDateGate.ts`). Whether Coach is gated is Fin's call before the build.
11. **Bad data.** Typos (800 kg) would poison PRs. Validate against plausible ranges per load kind, using the same idea as `nutritionPlausibility.ts`.
12. **Naming.** "Hevy Coach" exists (a trainer tool). "Coach" is generic, but avoid "Hevy-like" in marketing.
13. **Competitor research gap.** Strong was not verifiable on Inspicado and Mobbin needs a paid plan, and the Fitbod capture is from 2022. Re-check before final design if Fin wants Strong specifically.

---

## 13. Open decisions for Fin

1. **Tab placement:** opt-in 4th tab "Train" (recommended), or Coach inside the Mike tab?
2. **Name:** "Train" for the tab and "Coach mode" for the setting, or something else?
3. **Paywall:** is Coach free, premium, or free logging with premium Coach feedback?
4. **Video budget and pick:** approve MoveKit Gym ($329), pending written offline-licence confirmation, or a fallback (Vital Gym Pro $149 / Exercise Animatic $300–$599)?
5. **Protein floor:** apply 1.6 g/kg/day while Coach is on? This changes existing targets for those users.
6. **MVP programs:** Foundation, Full body 3 and Upper/lower 4?
7. **Coach in chat:** should Coach notes also appear in the Mike chat thread (phase 2)?
8. **Sync timing:** on the device only for MVP (recommended), or sync in MVP, which needs the `workout_sessions` migration approved?
9. **Appetite-support copy:** approve the empty-state line and that the protein-priority flag sets Foundation as the default program.
10. **Strong research:** OK to skip, or provide another source (Inspicado doesn't index it; Mobbin needs a paid plan)?
