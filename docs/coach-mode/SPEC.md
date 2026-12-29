# Coach mode for Mike — scaffold spec

- **Status** — Revision 3, design only. Fin’s Dec 15 decisions at 11:55 and 11:58 AM CT update the 11:00 AM scope. App work waits for approval of the round 6 PNGs.
- **Date:** 2026-12-15 (r1 `ac577aa6`; r2 `5f5df17e`; r3 is this revision)
- **Figma:** round 3 section `314:8140` (map: `FIGMA-TRAIN.md`); round 6 section `337:11448` for the r3 scope (map: `FIGMA-TRAIN-R5.md`), both on page `245:2` of file `qiuJYDqhPFgJT9stRGG80N`.
- **Branch:** `feat/mike-coach-mode`, branched from `feat/mike-inspicado-screens` at `32a5f05a`.
- **Vault copy:** `AI agents brain/Agents/projects/native-apps/vitamin-tracker/coach-mode/`
- **Code scaffold:** `src/lib/coach/types.ts`, `rules.ts` and `copy.ts`, plus `tests/coach-scaffold.test.ts`. These are types, constants and copy only. Nothing in the app imports them, and the test enforces that.

> **Fin's brief:** "explore how to actually implement into Mike the coach mode of Mike. Potentially that could be a new tab that mimics what Hevy does except have pre loaded splits, workouts, and videos on how to perform each exercise. Coach mode would emphasize lifting heavy over 'toning' and push the user to get better each session. He would produce feedback on where the user could improve and if they are plateauing and recommend to switch out exercises."

### Fin's decisions (2026-12-15, applied in this revision)
1. **Train is a permanent tab** in the bottom bar, always there, not opt-in. Name: "Train".
2. **Free vs premium:** workout tracking and the preloaded workouts and programs are **free for everyone**. **Coach is premium:** progression targets ("Mike's call"), feedback, stall and plateau detection, swap suggestions and diet recommendations.
3. **Demos:** Hevy-style **looping figure animations** ("a bunch of skeletons doing the exercise… over and over"), not full-motion video.
4. **Diet recommendations with Coach on:** suggested meals shown in the meal section, **never put in the diary for the user**. This revives the Blood Buddy suggestion idea.
5. **Storage (confirmed):** Coach and Train data stay **on the device only**, with export. No sync for now and **no new Supabase table planned**. Whether to add sync later is decided from user feedback.

### Fin's scope redesign (2026-12-15, 11:00 AM CT, applied in revision 3)

Where this list differs from anything else in this file, this list wins. Designed in Figma round 6 (section `337:11448`, frame map in `FIGMA-TRAIN-R5.md`, PNGs in `/Users/fin/mike-ads-out/mike/coach-train-r6/`).

1. **The lifting tab takes the Mike tab's spot.** The bar is Today · Trends · Train, plus the separate "+". **"Train" is final**, with a **dumbbell icon**. The old Mike chat moves inside Train as paid Coach. Set rows keep the r3 styling Fin liked (section `314:8140`).
2. **Consistency calendar** at the top of Train: a month grid with worked-out days filled green, today ringed and the month's count ("8 workouts"). It sits above Start workout.
3. **Choose a program** opens a **free program library in collapsible categories**: Quick at home, Full body, HIIT, Powerlifting, Bodybuilding. Programs use our own words only (for example "Living room 15", "Ten-minute reset", "Chair and floor 20", "Full body 3-day"). The r2 programs in §3 live inside these categories. Foundation goes under Full body.
4. **The active workout is full screen.** Swiping down on the grabber, or tapping the chevron, minimizes it to a **"Workout in progress" bubble** above the tab bar on every tab (name, elapsed time and remaining rest while resting). Tapping the bubble restores the workout. This replaces the r2 resume bar. **Discard workout** discards at once and shows a "Workout discarded · Undo" toast, with no confirmation.
5. **A rest timer in every set row.** The right-hand box of each set row holds the rest time and the complete-set check. Tapping the time opens a sheet where the rest is typed (for example 2:30), with "Same rest for every set of <exercise>". Ticking the set turns the box green and starts the countdown, with a thin bar for time left. This replaces the r2 inline rest bar with −15 / +15.
6. **Finish with an unfilled set shows no message.** The logger scrolls to the first unfilled set and highlights it in red: a red tint on the row and a red outline on the empty field.
7. **Completion** — “Workout completed” shows one confetti burst and a front/back view of muscles worked. Fin’s 11:58 AM direction applies with and without records. Use natural body proportions, tapered limbs and shaped muscle regions as in Hevy’s body graph. Keep the figure generic. Show trained muscles in green and inactive areas in neutral grey, with simple contours and no medical detail. Use the same shapes in both themes. With records, Next compares each result with its previous best (§5.3). Otherwise, Done returns to Train.
8. **Paid Coach** is the old Mike chat inside Train, as a chatbot, shown with a new **Coach mascot pose**: the original Sprig face with a coral headband, **holding a dumbbell weight**. It is a new variant; the original Sprig stays everywhere else. Paywall: 7-day free trial, then $5/mo or $30/yr, with honest terms (§2a). Coach can suggest meals in chat, with a "Find <food> in foods" action, but **never logs them**. Coach pushes heavy lifting over "toning".
9. **Quick Log on Today (premium)**, separate from Coach chat but gated the same way. A single compact row under the summary ("Quick Log · Type or say what you ate") opens a notes page. The user types or dictates one line per food or meal, and Mike logs each line when they pause. **Free users see only the locked entry** on Today (one compact row with a lock; tapping it opens the paywall — see the follow-up list below). Each line then shows its parsed foods with meal, amount, macro dots and kcal, and a "Logged 6 foods to Today · Undo" toast. Any food can be tapped to change its amount (typed). Meal comes from the words first ("for lunch"), else the time of day. Parsed foods show **precise macros** (exact kcal and macro grams from the catalogue match, in tabular numbers).
10. **Reward:** 8 workouts plus food logged on 10 days within the same **rolling** 14 days earns **a free week of Premium**, and it **repeats**. It is **unlocked inside Mike**, not through the App Store, with nothing to pay or cancel. People who already pay **keep their plan** and don't see the reward card. The design has a progress card on Train for free users, an explainer sheet, and an unlocked moment. (Follow-up details — rolling window, one-food day, trial excluded, clock changes accepted for v1 — are in the follow-up list below and §13.)

### Fin's follow-up decisions (2026-12-15, 11:55 AM CT, applied in revision 3)

Where this list differs from anything else in this file, this list wins. It closes §13 items A–G (see §13 for the reconciled list).

1. **Train is final**, with a **dumbbell icon**.
2. **Free users get neither Coach chat nor Quick Log. Both are premium.** There is no free daily allowance for either. On Today, free users see one compact **locked Quick Log entry** (a single row with a lock; tapping it opens the paywall). Premium means an active subscription, the 7-day Coach trial, or the reward week.
3. **Quick Log meal:** the words in the line win ("for lunch" → lunch); with no meal words, the time of day decides.
4. **Both Coach chat and Quick Log use a real model: Claude Haiku**, reached through a Tin-style **server proxy**. Fin's Anthropic API key lives **only on the server** — never in the app, bundle, or client config. **No rule-based chat and no rule-based parser**: the old §13 option (1) is rejected. **No Gemini**, ever.
5. **Allowed model data — exhaustive list.** The only personal data that may reach the model through the proxy consists of **calories, macros (protein / carbs / fat), micros, and body weight**. Nothing else. In particular **never sent**: GLP-1 / appetite-support answers or the derived `proteinPriority` flag, workouts (exercises, sets, loads, PRs, programs), identifiers (account, user, device, email, name), raw audio, unrestricted text (diary/chat notes, full chat history), or any other sensitive data. No health analytics either: no values in PostHog, and nothing but the placement name to RevenueCat.
6. **Privacy boundary** — Build a minimal request on the device and enforce the same four-field allowlist again at the proxy (§9). A short text field can still contain sensitive data. Never forward a raw chat message, food note or transcript.
7. **Workouts and PRs stay local.** All progression, PR calculation, stall/plateau and swap logic (§5) runs on the device as pure functions. Workout data is never sent to the proxy or the model, so chat can never quote the user's sets, loads or PRs; workout coaching lines come from the local rules in the logger and review.
8. **PRs (per exercise, both kinds tracked, both may fire):** **heaviest weight** and **highest single-set volume (weight × reps)**. A session can set both. (This replaces the older four-kind list in §5.3; e1RM stays an internal trend metric, not a PR kind.)
9. **Reward rules:** **rolling** 14-day window (not fixed blocks); a qualifying food day needs **at least one logged food**; **8 workouts + 10 food days** in the same rolling window earns a **repeatable** in-app week of Premium; time in the **7-day trial does not count** toward the reward; people who **already pay keep their plan** (no reward card, nothing converted); **device-clock changes are accepted for v1** (no server time check, because nothing is synced — revisit only if sync is ever added).
10. **Workout screens identify the Free or Premium account.** Section 10 lists the features each account can use.
11. **Coach mascot** — A visible forearm and fingers wrap around the dumbbell handle in both themes.
12. **§13 G learn-taste rule is approved** and now lives in `DESIGN.md` §3 (Component & Layout) with its why: Fin likes how the sets look in Figma section `314:8140`.
13. **Lessons applied from the Figma review:** preserve the liked round-3 **set rows** exactly (item 12); keep **Today compact** (Quick Log, locked or not, is one row under the summary — nothing else is added to Today); **precise macros** everywhere a food is shown logged or matched (exact kcal and macro grams, tabular numbers — the name-only rule still applies to *suggestion* shadow rows in §6.5).

**What r3 changes underneath (implementation notes):**
- **Coach chat and Quick Log** use a dedicated Premium path. The general Mike answers switch stays unchanged. §9 defines the only personal data Haiku may receive. No health data goes to analytics, PostHog or RevenueCat.
- **Reward entitlement.** The reward is granted on the device as a 7-day Premium entitlement (in `premiumGate.ts`), not as an App Store offer. Counting runs over on-device workout data and the diary, over a **rolling** 14-day window; trial time is excluded, subscribers keep their plan, and clock changes are accepted for v1 (follow-up item 9). Nothing about it is sent to RevenueCat or analytics beyond the event name.
- **Dictation** requires on-device speech recognition. Keep the audio and transcript local. Offer typing if local dictation is unavailable.
- **Workout data stays on the device** (§9). Train/Coach storage remains on-device only with no new Supabase table; the stateless proxy stores no payloads and carries only the allowed fields above.

---

## 1. Summary of recommendations

| Question | Recommendation |
|---|---|
| Where it lives | **r3 (final):** Train takes the Mike tab's spot for everyone: Today · Trends · Train (dumbbell icon, final name), plus the "+". A running workout minimizes to a "Workout in progress" bubble above the bar. (r2 had a 4th tab and a resume bar.) |
| Free vs premium | **Free Train:** programs, logging, rest timer, demos, "last time" values, PRs, history, manual exercise replace. **Premium Coach:** Mike's call targets, session review and feedback, stall/plateau/regression detection, ranked swap picks, protein floor and nudges, meal suggestions, **Coach chat and Quick Log** (both premium only — free users get neither; Quick Log shows a locked entry on Today). See §2a. |
| Who coaches | **Mike.** Coach is Mike's voice. **r3:** Coach is a chatbot inside Train and Quick Log parses typed/dictated food lines. **Both use real Claude Haiku via a Tin-style server proxy** (Fin's Anthropic key only on the server; no rule-based chat/parser, no Gemini). Only calories, macros, micros and body weight may be sent — never GLP-1 data, workouts, identifiers, raw audio or unrestricted text (§9, §13). Progression, PRs and stall/swap logic stay local pure functions; Mike's general cloud answers stay off (`mikeAnswersEnabled() === false` is untouched — Coach chat is a separate allowlisted path). |
| Programs | Six original templates, all free. MVP ships three: **Foundation 2-day**, **Full body 3-day** and **Upper/lower 4-day**. |
| Overload (premium) | **Double progression** by default: hold the load until every working set reaches the top of its rep range at 1–2 reps in reserve, then add the smallest real increment. Novice main lifts use linear progression. |
| Plateau (premium) | **Stall:** 3 flat exposures, which triggers a 10% reset. **Plateau:** a stall after one reset, or 6 flat exposures, which triggers a swap suggestion. **Regression:** e1RM down 5% over 2 exposures, which triggers a recovery or nutrition check first. Coach checks nutrition before it blames the exercise. |
| Nutrition (premium) | With Coach on, a protein **floor of 1.6 g/kg/day** is applied inside `estimateNutritionTargets`, which stays the single path for macro targets. A protein nudge appears on training days. **Meal suggestions** appear under each meal as "Mike's pick" rows, reusing the Blood Buddy shadow-food pattern, generated locally on the device (§6.5 — not the chat/parser model path). They are only ever added by the user's own tap through normal search (§6). Coach chat can also mention foods, with a "Find in foods" action, and never logs them. |
| Exercise demos | **Looping figure animations**, bought once and bundled offline. Pick: **MoveKit Gym Pack, $329 one-time, 474 exercises**; licence v1.3 explicitly allows offline playback in the app (re-verified). Loop the free sample in WKWebView before buying. Fallbacks: RepDB ($499, 2D) and Exercise Animatic ($300 sale / $599 list). See §8. |
| Data (decided) | Store workouts and PRs locally with export. No account sync or new Supabase table. Only the four personal data categories in §9 can reach Haiku through the stateless proxy. |
| MVP | Free Train (three programs, about 100 exercises with looping demos, logger, rest timer, PRs, history, on-device storage, export) plus premium Coach (Mike's call, review, stall/plateau/swap, protein floor, meal suggestions, **Coach chat and Quick Log via the Haiku proxy**) behind one paywall touchpoint. |

---

## 2. Where Train lives in Mike's navigation (decided)

**Today's bar** (`src/components/navItems.ts`) is a floating glass pill with three destinations, Today (`diary`), Trends (`nutrients`) and Mike (`recommendations`), plus a separate floating "+" for adding food. "You" opens from the avatar. Horizontal swipe moves between every tab (`usePageSwipe`).

**Final navigation** — Today · Trends · Train, with a dumbbell above Train and a separate food “+” button. The paid Coach chat lives in Train. Swiping follows tab order. Disable page swipes while editing a set. Keep 44 pt targets and check Dynamic Type.

Train opens on the consistency calendar, Start workout and Choose a program. Minimize the full-screen workout by dragging down or using the chevron. The “Workout in progress” bubble above the dock restores it on tap. Show the workout name, elapsed time and any remaining rest.

---

## 2a. Free Train and premium Coach (decided)

**Decision (Fin, 2026-12-15; extended 11:55 AM CT):** workout tracking and the preloaded workouts and programs are free for everyone. Coach, the part that thinks for you, is premium — and that now explicitly includes **Coach chat** and **Quick Log**: free users get neither (no free daily allowance for either).

| Capability | Free (everyone, guests included) | Premium Coach |
|---|---|---|
| Train tab, program picker, all preloaded programs (§3) | Yes | Yes |
| Just log a workout, without a program | Yes | Yes |
| Session logger: typed sets, warm-up / working / drop, notes, undo | Yes | Yes |
| Rest timer, minimized workout bubble, background notification | Yes | Yes |
| Exercise library with looping demos and cues | Yes | Yes |
| "Last time" values per set (what you did, as typed) | Yes | Yes |
| PRs (detected and shown), history, simple exercise progress chart | Yes | Yes |
| Manual exercise replace from the library | Yes | Yes |
| On-device storage and export | Yes | Yes |
| **Mike's call:** next-session load and rep targets (§5.2) | Locked | Yes |
| **Session review** and feedback lines (§5.7) | Locked | Yes |
| **Stall, plateau and regression detection**, with reset advice (§5.4) | Locked | Yes |
| **Nutrition-first check** before blaming the exercise (§5.5) | Locked | Yes |
| **Ranked swap picks** with reasons (§5.6) | Locked (manual replace stays free) | Yes |
| **Protein floor** and training-day protein nudge (§6.1) | No | Yes |
| **Meal suggestions** in the meal section (§6.5) | No | Yes |
| **Coach chat** (the chatbot inside Train) | Locked — no free allowance | Yes |
| **Quick Log** (type/dictate food lines on Today) | Locked entry only (one compact row with a lock) | Yes |

**Pain stays free.** "This hurt" always offers the swap sheet and "check in with a professional" to everyone. A safety prompt is never put behind the paywall.

**What free users see in place of Coach** (no nagging, at most one quiet upsell per surface):
- **Logger** — Keep Last time and the typed fields. Show Mike’s call only in the Premium variant. The Free variant goes straight to the set table.
- **Session summary** — The chart, totals and both kinds of records are free. Frames 12–14 omit the paid review and any upsell.
- **Exercise progress:** the chart and PR list are free. The state label ("Progressing" / "Stalled" / "Plateau") is replaced by "Coach tracks plateaus for you", with the second line "7 days free, then $5/mo or $30/yr".
- **Swap sheet:** free shows the library filtered by the same pattern and equipment. The top three ranked picks with reasons are a single locked row, "Coach ranks three swaps for you", with the second line "7 days free, then $5/mo or $30/yr".
- **Today and meal sections:** no locked protein line and no locked meal suggestions, so Today stays calm — with one deliberate exception: the **locked Quick Log entry**, a single compact row under the summary ("Quick Log · Unlock with Premium", with a lock), tappable to the paywall. It never expands for free users and nothing else is added to Today. The Coach chat entry inside Train is likewise locked for free users (Coach intro → paywall), with no highlights/allowance.
- **Access check** — Neither Coach chat nor Quick Log inherits a free allowance or a founding-offer bypass. Verify a subscription, an eligible active trial or an earned week before either feature runs.

**Paywall touchpoint (spec only, no code yet):**
- **Feature id:** add `"coach"` to `PremiumFeature` in `src/lib/premiumGate.ts` (also the upgrade paywall's `trigger`). Coach is all-or-nothing, so it has **no free daily allowance**: `FREE_DAILY_LIMITS.coach = 0`. That zero applies to **both Coach chat and Quick Log** — the old free Ask Mike allowance does not carry over to Coach chat. The gate result is the existing `FeatureGateResult`. Premium here includes the 7-day Coach trial and the reward week (both grant the same `coach` entitlement, so both unlock chat and Quick Log for that week).
- **Where it fires:** only from a tap on one of the locked rows or cards above — including the locked Quick Log entry on Today and the locked Coach chat entry in Train — never on opening Train, starting or finishing a session, or opening a demo.
- **Web:** no paywall surface. Message: "Coach is part of Premium in the iOS app. 7 days free, then $5/mo or $30/yr."
- **Purchase data:** RevenueCat and the purchase analytics get the package and product id only. **Never** send training data, weights, exercise names, protein targets or the protein-priority flag (privacy rule, §9) — and no nutrition values either. The model-allowed fields (calories, macros, micros, body weight) go only to the Coach proxy for chat/Quick Log, never to RevenueCat or analytics.
- **Offer copy** — “Chat with Mike about lifting and meals. Get Quick Log on Today, too.”
- **Trial and price** — The Coach offer includes 7 days free, then $5/month or $30/year. The trial grants access to Coach chat and Quick Log. Mike’s main paywall keeps its existing terms.
- **Trial copy rules:** wherever a Coach surface names a price, it names the trial first and the price after it: "7 days free, then $5/mo or $30/yr". The paywall also says when billing starts and how to avoid being charged. No countdowns and no "limited time" wording.
- **Paywall copy (Figma `342:13089` / `342:13882`, sample day Mon Dec 14, yearly selected):** title "Coach", heading "Lift with Coach"; plan rows "Yearly · $30 / year · Save 50% · About $2.50 / month" and "Monthly · $5 / month"; terms "Free for 7 days, then $30 a year from Dec 21." / "Cancel before then and you won't be charged." / "Renews yearly. Cancel anytime in the App Store."; button "Start 7-day free trial"; links "Terms" and "Privacy". The billing date is the purchase day plus 7, and the terms follow the selected plan ("then $5 a month from ..." for monthly).
- **No trial left:** someone who already used an introductory offer in the subscription group sees the same plans without the trial, the terms "$30 a year, renews until canceled. Cancel anytime in the App Store." and the button "Continue". The second line of the locked rows then reads "$5/mo or $30/yr".
- **Implementation note (nothing changed remotely):** Apple attaches a free-trial introductory offer to a subscription product, not to a paywall. Keeping the main paywall trial-free therefore needs the `coach` placement to sell its own product IDs that carry the 7-day intro offer (same subscription group, same prices), or another offer route. Apple grants an introductory offer once per subscription group per Apple ID. Build 162: Coach sells Mike Premium's RevenueCat packages (`$rc_annual` / `$rc_monthly` in the `default` offering, entitlement `mike_pro`); the trial and prices shown come from the App Store products.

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

**Foundation (example)** is the default for people who have never trained (PwC: 41% of GLP-1 users haven't) and for anyone with the protein-priority flag. The flag is used **locally only** to pick this default — it is never sent to the model proxy (§6.2, §9).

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
| Rest | Per-exercise "Rest Timer: 2min 30s"; bottom sheet with −15 / +15 / Skip | Inline "0:30 REST" rows | Auto rest timer | Type a rest time beside the check for each set. Show the countdown in that box and store its end time locally. |
| How-to | Exercise detail tabs Summary / History / How to / Leaderboard; looping 3D anatomical figure with highlighted muscles + numbered steps | Filmed clip at the top of the set screen; "Downloading gifs to device" setting (offline media) | Instructions | Tap the exercise name to open a **how-to sheet**: looping demo, 3–5 cues, muscles, "Swap exercise". Media bundled for offline use |
| Swap | Replace exercise from the list | "Best Replacements / Your Equipment" sheet with filmed thumbnails | Replace | **Coach's picks first**, each with a reason ("Same muscles, new angle"), then the full library filtered by equipment |
| Finish | "Nice work! This is your 1st workout": Duration 1h 5min · Volume 1,740 kg · Sets 17 → share card + confetti | Summary + share | Summary + PR list | Workout completed, a short confetti burst and a front/back muscle chart. Next opens records when a weight or volume best improves. Otherwise show Done. |

**r3 changes to this table:** the rest timer is a typed rest time in each set row's box beside the check, with a running countdown (not an inline bar with −15 / +15). Finish now shows "Workout completed" with one confetti burst, a body chart and, when there are records, a "New records" screen. Swipe down minimizes the workout to a bubble (Hevy's "Workout in progress" pattern, Inspicado `bf009e87-390d-49da-9899-a1e32a1e9d5f`). Rest per exercise follows Hevy's rest sheet (`1a6e554f-6e4e-47e2-96d7-3130b2761a26`), with typed time.

**What to copy:** Hevy's table density and the "previous" column, Fitbod's per-set targets and replacement sheet, Fitbod's offline media download.

**What not to copy:** all-caps column labels (both apps use them), +/- steppers, confirmation dialogs, confetti-first finish, and a volume number as the headline (it rewards junk volume over heavier sets).

**Naming note:** Hevy's "Hevy Coach" is a trainer-to-client web tool ("a tool for personal trainers and coaches to train their clients"), not an AI coach. Mike's Coach is a different product. "Coach" is a generic word, but the overlap is worth knowing for marketing copy.

**Inspicado references:** Hevy log workout `…/3c0f68f3-69ee-4892-bce4-3939fcce734e`, rest sheet `…/71e7447a-…`, finish `…/db9dd20e-…`, how-to `…/c1d69923-…`, Hevy Coach `…/92043d6a-…`. Fitbod home `…/a0b86920-…`, log set `…/c7f9c3b8-…`, replace `…/d79295e3-…`, reps-and-weight tip `…/385f0888-…`. Full links are in the vault session note.

---

## 5. Progressive overload, PRs and plateaus

**Free vs premium:** PR detection (§5.3) and "last time" values are free. Mike's call (§5.2), stall/plateau/regression (§5.4), the nutrition-first check (§5.5), ranked swaps (§5.6) and the review copy (§5.7) are premium Coach. The pain → swap path is free for everyone (§2a).

All of this runs on the device as pure functions over the person's own log. The contracts are in `src/lib/coach/rules.ts`, and the numbers are product defaults. **Workouts, loads and PRs never leave the device** — Coach chat (Haiku via proxy, §9/§13) receives no workout data and cannot quote sets, loads or PRs; anything workout-specific in chat comes from these local rules, surfaced in the logger/review, not from the model.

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
**Decided (Fin, 2026-12-15, 11:55 AM CT):** two PR kinds are tracked per exercise from working sets, and **both may fire** (in the same session, or one without the other):
- **Heaviest weight** — the highest load lifted for a single working set.
- **Highest single-set volume** — the highest load × reps for one working set.

Compare completed working sets against the previous best of the same exercise and metric. Compare loads in consistent units. A tie does not count. Show each improved metric once, even if several sets break the prior best. A single set can earn both records. For unloaded movements, keep rep history separate from these load-based records.

In frame 13, leg press moves from 90 kg × 10 to 95 kg × 6, a 5 kg weight record. Its volume falls from 900 to 570 kg. The dumbbell Romanian deadlift moves from 20 kg × 10 to 22 kg × 10, raising the volume record from 200 to 220 kg. The lifter previously lifted 22 kg for fewer reps, so the load ties. Records stay on device.
*Supersedes the r2 four-kind list (heaviest load, best e1RM, most reps at a given load, best set volume): e1RM remains an internal trend metric for §5.4 only and is not a PR kind, and "most reps at a given load" is folded into single-set volume (load × reps).*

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
Before calling a stall, Coach reads the last 7 days of the diary **on the device** (this check is local; its inputs are not assembled into a model payload — only the allowed nutrition fields may ever be sent for chat/Quick Log, §9):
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

**Bans** (checked by a test): "tone/toning/toned", nutrient-shortfall labels, "guarantee(d)", "cure", "dose/dosing", "injection", all-caps words, and any medication or brand name. There are no injury promises and no medical claims. Pain always leads to a swap and "check in with a professional", never "push through". The same bans bind **Coach chat** replies (Haiku via proxy): the proxy system prompt carries them and the client re-checks chat output against the ban list before showing it, falling back to a retry action if a reply trips a ban (§9).

---

## 6. Nutrition and appetite-support (GLP-1) mode

Everything in this section except §6.3's training-day row and §6.4 is part of premium Coach (§2a). Coach chat and Quick Log are likewise premium (§2a, follow-up list items 2 and 4–6); their model data scope is calories, macros, micros and body weight only (§9).

### 6.1 Protein
- **Premium.** While Coach is on (Premium plus the Coach switch), a **protein floor of 1.6 g per kg of body weight per day** applies, using the profile weight. It is applied **inside `estimateNutritionTargets`** as a floor on protein grams. Fin's 2026-12-12 rule keeps `macroSplit` and that function as the single source of macro grams, so Coach must not add a second target path. The basis is the protein meta-analysis of Morton et al., *Br J Sports Med* 2018;52:376–384 (a gains plateau around 1.6 g/kg/day). App copy never cites a health outcome, only "Muscle is built from protein."
- **Training days** (a session planned or logged): a protein line on Today ("Training day · 130 g protein target") and a summary nudge when the day's protein is behind.
- Protein uses Fin's protein colour **#5DBB3F** (carbs #4C7DF0, fat #F0604D). **Design conflict:** `PRODUCT.md` still lists older macro tokens (#4169D8 / #B8780E / #CF5F5F). The Figma pass should use Fin's colours, and the tokens file should be updated when the UI is built.

### 6.2 Appetite-support (GLP-1) mode
- Coach **never reads the answers directly**. `glp1Profile.ts` (on the allowlist) computes one neutral boolean, `proteinPriority`, and passes it in `CoachNutritionInput`. That keeps `src/lib/coach/` out of the GLP-1 privacy allowlist (`tests/glp1-privacy.test.tsx` still passes). The flag is **local-only**: the proxy payload builder must never include it (or anything derived from the GLP-1 answers) — it is not on the allowed-fields list (calories, macros, micros, body weight), and the server-side allowlist rejects requests that carry it (§9).
- With `proteinPriority`, Foundation becomes the default program, the protein nudge stays on even on rest days, and Train's empty state says "Lifting helps you keep muscle while you lose weight" (a general fitness statement with no medication reference). The exact wording needs Fin's review against App Store guideline 1.4.1.
- **Never:** dosing, drug or brand names, side-effect talk, medical claims, or language that labels the person by a nutrient shortfall. Nothing about this flag (or the answers behind it) goes to analytics, RevenueCat, the account, or the model provider — the proxy allowlist excludes it by construction, and Coach chat must never infer or mention it.

### 6.3 Today integration
The round 6 Today screen places one compact Quick Log row under the summary. Frame 18 opens notes or dictation for Premium. Frame 23 shows a lock and opens the offer. The user’s words determine the meal first, then local time. Keep training advice on Train and meal suggestions inside the meal cards (§6.5).

### 6.4 Apple Health
Mike already reads a workout **summary** (`appleHealth.ts`, 14 days). Phase 2 can **write** each finished session as an `HKWorkout` (traditional strength training), with permission, through the native plugin. Workout write is a new permission, so the consent copy changes.

### 6.5 Meal suggestions with Coach on (premium, decided in principle)

**Decision (Fin, 2026-12-15):** with Coach on, Mike makes diet recommendations as suggested meals in the meal section. They are never added to the diary for the user. This revives the Blood Buddy shadow-food idea (design log 2026-12-05; `docs/BLOOD_BUDDY_SYNC.md`).

**Coach on** means Premium plus the Coach switch in Train settings (on by default once someone has Premium). Free users and guests never see these rows.

**Where they show**
- On Today, inside each meal card, after the logged entries, as **shadow rows** using the same component as Blood Buddy (`ShadowFoodRows` in `src/components/ShadowFoods.tsx`): dashed outline, the food name at 50% ink, a "×" to dismiss and a "+" to add. No grams, no kcal, no portion (the owner rule of 2026-12-05 for shadow foods applies here too).
- The second line names the source and the reason: "Mike's pick · protein for training day" or "Mike's pick · fits your remaining carbs", at 12 pt Medium, the same size as the Blood Buddy line. It must fit on one line beside the "×" without shrinking the type: about 38 characters at most. Shorten the reason, never the font (Fin, 2026-12-15). Blood Buddy rows keep their own "Blood Buddy · instead of <food>" line and Tide colour. Mike's rows use the protein green #5DBB3F for the "+" ring, so the two sources are easy to tell apart.
- **"+"** opens the normal Add food flow for that meal with search prefilled by the food name. The user picks the portion on the usual portion screen. Once a matching entry is logged in that meal, the row disappears. **"×"** dismisses it for the day, with no confirmation (undo toast).
- **Limits:** at most **1 suggestion per meal and 3 per day**. When Blood Buddy also suggests something for a meal, Blood Buddy's row comes first and Mike's row is dropped if it names the same food.
- **Window:** today only. No suggestions for past days, and none for future days in MVP.

**How they are generated** (on the device, deterministic — this is the local suggestion engine for the shadow rows, **not** Coach chat or Quick Log parsing, and it **sends nothing**; chat/Quick Log use the Haiku proxy under the allowed-fields scope in §9)
- A pure function, `suggestCoachMeals(input)` in `src/lib/coach/` (contract stub only in this scaffold: `SuggestCoachMeals` in `rules.ts`).
- **Inputs:** today's targets from `estimateNutritionTargets` (with the Coach protein floor), today's diary totals (`computeTotals`), the meals already logged, training-day status (a session planned for today or already logged today), the diet pattern and exclusions (`matchesPreferences` / `effectiveExclusionTags`), the person's recent foods, and today's dismissals.
- **Candidates** come from the bundled food catalogue through the existing meal-role helpers (`foodsForRole`, `inferMealSlot` in `src/data/mealRoles.ts`) and the scoring idea already in `computeRecommendations` (`src/lib/recommendations.ts`): which food best covers what is left of today's targets without going over energy. Foods the person has logged in the last 14 days score higher, so suggestions feel familiar.
- **Training day:** the meal after the session (or the next unlogged meal) prefers protein-dense foods, and carbohydrate-rich foods are allowed when carbs remain. **Rest day:** a suggestion appears only when protein is behind the day's pace by at least 20 g. Otherwise nothing shows.
- **Protein priority** (the neutral flag from the appetite-support profile, §6.2): prefers smaller, protein-dense foods. The copy never says why.
- **Guards:** no suggestion until at least one food is logged that day (the meal planner's "an empty diary produces no opportunities" rule); none when less than about 150 kcal of the energy target remains; never a food that fails an exclusion the catalogue can verify (unverifiable candidates are suppressed, as in `mealPlan.ts`); a dismissed food is not suggested again for 7 days.
- **Storage:** suggestions are computed when Today renders and are not stored. Only dismissals are stored, on the device in `CoachStore.dismissedSuggestions`.
- **Feature flag:** a separate flag, `coachMealSuggestionsEnabled()`, independent of `MEAL_IDEAS_ENABLED` (which stays off and governs the older meal-idea screen).

**Limits (no medical advice)**
- Food names only. No portions, grams, calories or "eat X g" instructions on the row.
- Reasons are about targets and training only ("protein for training day", "fits your remaining carbs"). Never a health outcome, a disease, a blood value, a supplement, a medication or a deficiency. The words "deficient", "deficiency", "low in", "lacking" and "need" never appear (the planner's "no deficiency framing and no shortfall ranking" rule).
- Never suggests eating below the energy target, skipping a meal, fasting or cutting a food group.
- Coach suggestions never write to the diary. Only an explicit Quick Log entry starts automatic food logging.
- Analytics: `coach_meal_suggestion_added` / `_dismissed` event names only, with no food name, macro or reason. Nothing about suggestions goes to RevenueCat; suggestion rows are generated locally and never sent to the model (the Haiku proxy is only for Coach chat and Quick Log, under the allowed-fields scope in §9).

**Why the protein floor stays in premium Coach:** the floor (§6.1) exists to support training, and Coach is the training feature. Putting it behind Coach means free users' targets never change without warning, and one premium switch explains the change ("Coach raised your protein target for training"). The meal suggestions also rely on it: they aim at the floor on training days, so the floor and the suggestions must turn on and off together. If Premium lapses, the floor stops and targets go back to the usual calculation, with a one-time note on Today.

---

## 7. Exercise library

- **Catalogue:** about 100 exercises for MVP (enough for three programs plus 2–3 swaps per slot), growing to about 200 in phase 2. It is a bundled static file (`src/data/coachExercises.ts`) using the `Exercise` type: id, name, movement pattern, primary/secondary muscles, equipment, load kind, difficulty, compound flag, and cues.
- **Text data:** written in-house, or seeded from **free-exercise-db JSON**, which is public domain (Unlicense). **Do not ship its JPGs**: the maintainer now warns their copyright is unclear.
- **Pictures:** every exercise has a 3D icon and a 3D loop, found by our exercise id (`public/exercises`, since 2026-12-29). How they are drawn: `native/ios/Exercise3D/Tools/render-icons.md`.

---

## 8. Exercise demos: looping figure animations (style decided)

**Decision (Fin, 2026-12-15):** demos are Hevy-style **looping figure animations**, "a bunch of skeletons doing the exercise… over and over": one simple, consistent figure repeating the rep on a plain background. No full-motion filmed video. Filming and filmed-person libraries (MuscleWiki, Fitness Visuals) are dropped from consideration.

The full sourced comparison (10 vendors, read 2026-12-15, every claim with its URL) is in [`exercise-media-research.md`](exercise-media-research.md), section "r2 · Looping figure animations". MoveKit's licence, prices and style were re-read independently the same day.

**Ranking for the looping-figure style, bundled offline in a paid iOS app**

| # | Vendor | Look | Price as published | Offline bundling in a paid app | Watch-outs |
|---|---|---|---|---|---|
| **1** | **MoveKit** | One faceless grey anatomical figure, no clothing, the same model in all 697 clips, off-white background; loopable MP4 with neutral start and end | **Gym Pack $329** one-time (474 exercises incl. barbell, cable, machine); Starter $199 (175, bodyweight and dumbbell only); Home $269 (384); Complete $399 (697); $4.99 per clip. 12 months of new releases included | **Explicit.** Licence v1.3 (effective 14 Dec 2026) §3: delivering files "to end users' browsers and devices for playback or display within those products, also offline". Unlimited own projects; no attribution clause (re-verified). | No seamless-loop guarantee ("test the repeat in your own player"); pixel size not published ("HD"); users must not be able to download or extract the raw files; no competing clip library, no AI training |
| 2 | RepDB Standard | Consistent **2D illustrated** character, working muscles highlighted, transparent looping WebP (plus MP4 and GIF on white) | **$499** one-time, 728 exercises (571 animated, 157 static holds); female character price not published | **Explicit:** "Bundle images directly into your app builds"; paid products and subscriptions allowed; attribution appreciated, not required | 2D, not a 3D figure; WebP masters are large (use its 512 px MP4s) |
| 3 | Exercise Animatic | Detailed 3D anatomical male and female figures with muscle highlights; 5–30 s loops | Ultimate Bundle **$599** list / **$300 sale** shown 2026-12-15 (promotional); singles listed at $1.00 | Paid and subscription iOS apps expressly allowed; transcoding allowed; **no explicit offline-bundling sentence** | 30-day Dropbox download window; 4K/60 fps files need transcoding |
| – | GymVisual | Grey anatomy figure, muscles highlighted; the closest archetype and the deepest catalogue | Videos $10 each ($6 each from 5); GIFs $3.60 ($0.90 each from 10); no bundle price published | One-person, non-transferable licence; app-bundling sentence **not verifiable** (site blocked automated reading) | Read the live licence by hand before considering |
| – | Vital Animations | Distinctive clothed 3D-style character | Its own pages disagree: $49 / $99 / $149 for 200 male exercises vs $49 / $149 / $299 for 400 / 800+ / 1,500+ | Most explicit EULA sentence: "Store the Assets offline inside your application or system" | Counts and prices **not reliably published**; not the skeleton look |
| – | VFE (Lottie) | 2D vector clothed characters, recolourable | $1.60 per animation; $699 single variation; $1,299 full library | "You may bundle files with an app"; attribution optional | Tiny files, but flat vector, not the Hevy look |
| – | GIF catalogues (ExerciseDB.io, AscendAPI shop, FitExerciseDB) | Figure GIFs | $199–$600 | Varies: ExerciseDB.io allows bundling but only with its data; FitExerciseDB is one app per purchase; AscendAPI publishes no licence text | GIF quality and pacing are weaker for a paid app |

**Recommendation:** **MoveKit Gym Pack, $329 one-time.** It is the only vendor whose figure is the requested style as described on its own site, and its licence now explicitly allows offline playback inside the app. Before paying:
1. ~~Download the free 2-clip sample and test the repeat in WKWebView.~~ **Done 2026-12-15** (local report `/Users/fin/mike-ads-out/mike/coach-train/movekit/REPORT.md`). The sample is a direct ZIP with no account, email or payment. Both clips are H.264 MP4, 1936×1072 at 30 fps, no audio, 0.61 MB (pull-ups, 7.47 s, 1 rep) and 1.97 MB (dumbbell chest fly, 9.43 s, 2 reps). The chest fly loops seamlessly; the pull-up has a small posture snap at the seam (dead hang, about 5 px and a leg-pose change), so every bought clip needs a seam check and some need a trim or short crossfade. Licence v1.3 §2 allows "modifying and editing clips" for the licensee's own use, so trimming, cropping and transcoding are covered (read 2026-12-15, not legal advice). Muted inline `loop` playback works in macOS WKWebView; an on-device iOS check is still open (§12). The clip background is opaque #EEEEEB: it blends on Mike light and reads as a bright tile on Mike dark, so the how-to sheet shows it as a rounded light "stage" tile in both themes.
2. Save a PDF of licence v1.3 with the receipt, because the terms changed recently (the r1 read did not find the offline sentence that v1.3 now contains).
3. Bundle only the clips Mike uses (about 100), transcoded to phone size (roughly 720p H.264), and never expose raw file URLs or a download option (§3 condition).

**Fallbacks:** RepDB Standard ($499) if a 2D illustrated look is acceptable, which gives the cleanest bundling terms and transparent backgrounds. Exercise Animatic ($300 sale / $599 list) for a 3D anatomical look, after written confirmation that offline bundling is allowed.

**Bundle size:** about 100 clips at around 0.5–1 MB each adds roughly 50–100 MB to the app (estimate). At native size the two sample clips are 0.61 MB and 1.97 MB, which extrapolates to roughly 60–200 MB for 100 clips, so plan the 720p transcode (and possibly a centre crop toward 4:3 for the portrait sheet) and measure on the real files. Phase 2 option: ship about 30 and download the rest on first use into the app's container, which stays offline afterwards and is covered by MoveKit §3.

---

## 9. Data model and on-device storage (decided)

**Decision (Fin, 2026-12-15; follow-up 11:55 AM CT):** Coach and Train data stay **on the device only**. There is no account sync for now, and **no new Supabase table is planned**. Whether to add sync later will be decided from user feedback. The single new network path is the **stateless Coach/Quick Log proxy** for Claude Haiku (below): it is not storage — the proxy keeps no payloads, writes no Coach data anywhere, and receives only the allowed fields. Workout and PR data in particular never leave the device. Export stays.

**Types:** `src/lib/coach/types.ts`: `Exercise`, `Program`, `ProgramDay`, `ExerciseSlot`, `Enrollment`, `WorkoutSession`, `SessionExercise`, `LoggedSet`, `TypedLoad`, `PersonalRecord`, `Exposure`, `NextTarget`, `CoachFeedback`, `SwapCandidate`, `CoachSettings`, `CoachMealSuggestion`, `CoachNutritionInput` and `CoachStore`.

**How it fits Mike's architecture**
- **Store:** one `localStorage` envelope, `mike:coach:v1` (`CoachStore`). Guests get Train too, with no account wall, matching Mike's guest-first rule. At about 2 KB per session, a year of 4 sessions a week is about 400 KB, well inside WKWebView's localStorage. If history grows past about 2 MB, move sessions to IndexedDB behind the same store API.
- **On the device by default, opt-in account copy:** sessions keep `updatedAt`, `editVersion` and `deletedAt`. Nothing leaves the device until the person turns on "Save workouts to your account" in Train settings (`src/lib/train/workoutSync.ts`, tables in `20261222010000_workout_sync.sql`). No `account_documents` kinds are used.
- **Units:** `TypedLoad { amount, unit }` is stored as typed and never converted for display (the diary's rule from 2026-12-14). kg is derived for maths only.
- **Rest timer:** stored as an `endAt` timestamp, not a running JS interval (WKWebView pauses timers in the background), plus a local notification through the existing `nativeNotifications`, subject to the person's notification permission.
- **Unfinished session recovery:** reuse the diary's durable draft pattern, so a session survives app kill or relaunch, surfaced via the minimized "Workout in progress" bubble (r3).
- **Export (MVP):** `dataExport.ts` gains sessions, PRs and enrolment as CSV and JSON. "Erase data" and delete-account clear `mike:coach:v1`.
- **Losing the phone:** with no sync, a lost phone or a reinstall loses workout history unless the device backup restores it. Whether WKWebView localStorage is included in the iOS device backup must be tested on a device before any copy mentions it. Train settings show a quiet "Export your workouts" row, and the copy never promises cloud safety.
- **Coach model proxy — chat and Quick Log only (decided, Fin, 2026-12-15 11:55 AM CT).** Both features use **real Claude Haiku** through a Tin-style server proxy. Fin's Anthropic API key lives **only on the server** (environment/secret store there; never in the app bundle, client config, or repo). The client calls our own proxy endpoint; the proxy calls the Anthropic API. **No rule-based chat, no rule-based parser, no Gemini.** Local deterministic logic (§5 progression/PR/stall/swap, §6.5 suggestion rows) is untouched and sends nothing.
  - **Only four kinds of personal data may reach Haiku** — calories, macros, micros and body weight. Send only the values needed. Never send workouts, PRs, exercise names from a log, GLP-1 information or flags, health history, identifiers, audio, diary entries or chat transcripts. Do not attach any health values to analytics, PostHog or RevenueCat.
  - **Input boundary for implementation review** — Haiku must generate Coach replies and interpret Quick Log entries. Raw user text is outside the four categories, even if truncated. Keep dictation, meal assignment, time of day and personal details local. A possible privacy design uses generic instructions and opaque placeholders for private spans, with the mappings kept on device. Never forward the original wording or silently expand the allowlist. Before implementation, validate whether this preserves enough meaning for free-form chat and meal parsing. If a request cannot be represented safely, block it locally and preserve the draft. No rules engine substitutes for Haiku.
  - **Server re-validation (defense in depth).** The proxy independently validates the request against the same allowlist schema: unknown or banned fields (workout, GLP-1/flag, identifier, audio, oversized/unrestricted text) cause a **reject**, not a pass-through. The proxy rate-limits per entitlement, requires a valid Premium/Coach entitlement check, logs only event names and status codes (never payload content or replies), and stores nothing. The Anthropic key is used only server-side for Haiku calls.
  - **Outputs** — Treat model results as untrusted. Resolve Quick Log suggestions to local food records, validate amounts, assign the meal from explicit words first and local time second, then log with editable amounts and Undo. Check Coach replies against §5.7. Coach can suggest food and never adds it. Haiku has no write access to diaries, workouts or targets.
  - **Failure** — On an unsafe request, network failure or invalid response, keep the draft local, show a retry action and offer manual Add food for Quick Log. Never fabricate a Coach answer or log a partial result.
- **Privacy (workouts/PRs):** workout data and PRs stay local — they **never** go to PostHog (only screen-view and event names with no values, for example `coach_session_finished` with no weights, reps or exercise names), never to RevenueCat attributes, and **never to the model proxy** (§5.7/§5.3). Add Coach's outbound-check files (including the proxy payload builder) to a scan like `glp1-privacy.test.tsx` when the build starts; the scan must prove workouts, GLP-1 data, identifiers, raw audio and unrestricted text cannot reach PostHog, RevenueCat or the proxy.

---

## 10. Screen list for the Figma pass

**Round 6** updates section `337:11448` in place. The list below describes access. Frame names and workout headers identify the account shown. A Premium workout still uses the same free logger, timer, bubble and records. See [the frame map](FIGMA-TRAIN-R5.md) for both themes.

1. **[Free]** Train · Free: calendar, Start workout, Choose a program, reward progress card.
2. **[Premium]** Train with a Coach note in place of the reward card.
3. **[Free]** Reward explainer sheet.
4. **[Free]** Reward unlocked.
5. **[Free]** Program library (collapsible categories).
6. **[Free + Premium parts]** Running rest timer, shown with Premium “Mike’s call” targets.
7. **[Free]** Workout · free, end of list, Discard workout.
8. **[Free]** Rest time sheet (typed).
9. **[Free]** Minimized bubble on Today.
10. **[Free]** Discarded · Undo toast.
11. **[Free]** Finish with an unfilled set (red highlight, no message).
12. **[Free + Premium parts]** Workout completed (confetti, body chart, records row, Next; premium review locked for free).
13. **[Free]** New records (both PR kinds — heaviest weight and single-set volume — shown per exercise).
14. **[Free]** Completed, no records (Done).
15. **[Premium]** Coach chat (paid; locked entry + paywall for free users, no allowance).
16. **[Free]** Coach intro (free) — the locked-entry landing that leads to the paywall.
17. **[Free]** Premium offer for Coach chat and Quick Log, including renewal terms.
18. **[Free + Premium parts]** Today with the Quick Log row (single compact row; locked for free, unlocked for Premium).
19. **[Premium]** Quick Log typing and on-device dictation. Show explicit meal names and an example inferred from time.
20. **[Premium]** Quick Log logged (precise macros; Undo).
21. Coach pose boards show Mike gripping the bar with a closed hand and visible forearm.
22. Motion notes include reduced motion.
23. **[Free]** Today with the locked Quick Log row. Tapping it opens the offer in 17.

Set rows on every logger screen keep the liked round-3 style (§13 G, `DESIGN.md` §3).

**r2 list (kept for the screens r6 did not redo):**

Design rules: sentence case (no all-caps labels), few pills, typed amounts instead of +/- steppers, no delete or discard confirmations (undo instead), macro colours protein #5DBB3F / carbs #4C7DF0 / fat #F0604D, fonts from Open Foundry (https://open-foundry.com), light and dark, Dynamic Type up to AX XL, 44 pt targets. Each premium screen needs a free variant (§2a).

1. **[Free — superseded by r3]** **Tab bar:** r3 is Today · Trends · Train (dumbbell icon, final) plus the "+", light and dark, largest Dynamic Type. (The r1 Coach opt-in screen is removed: Train is always there.)
2. **[Free]** **Train first open / program picker:** short setup (goal: strength / muscle / just start; days per week; session length; equipment), Mike's pick on top with a one-line reason, the others, and "Just log a workout".
3. **[Free]** **Program detail:** week view, days, exercises, "Start this program".
4. **[Free + Premium parts]** **Train home:** today's session card, this week's sessions, recent PRs, "Browse exercises". Premium adds Mike's latest note; free shows nothing in that slot.
5. **[Free + Premium parts]** **Session preview:** exercises, Start. Premium shows Mike's call per exercise.
6. **[Free + Premium parts]** **Active logger** (key screen): exercise cards, set table (set · last time · weight · reps · ✓), add set, notes, Finish, and the keyboard-up state. **Premium:** the target line. **Free:** one muted locked row, "Mike's call is part of Coach", on the first exercise only.
7. **[Free — superseded by r3]** **Rest timer:** r3 is the typed rest time in each set row's box with a running countdown; the background notification. (r2 inline bar with −15 / +15 is replaced.)
8. **[Free — superseded by r3]** **Minimized workout bubble** over other tabs (replaces the r2 resume bar).
9. **[Free]** **How-to sheet:** looping figure demo, cues, muscles, "Swap exercise".
10. **[Free + Premium parts]** **Swap sheet:** premium shows Coach's 3 picks with reasons, then the library filtered by equipment. Free shows the filtered library and one locked row.
11. **[Free]** **Set actions:** warm-up / working / drop, "This hurt" → swap (free for everyone), delete with undo.
12. **[Free + Premium parts]** **Session summary:** PRs (heaviest weight and highest single-set volume) and totals for everyone. Premium: Mike's review ("next time" calls) and the protein nudge. Free: one "See Coach" card.
13. **[Free + Premium parts]** **Exercise progress:** e1RM trend chart, PR list and history for everyone. Premium adds the state label ("Progressing" / "Stalled" / "Plateau").
14. **[Premium]** **Plateau card / swap recommendation**: why, what to try, for how long, keep or come back.
15. **[Free]** **Exercise library:** search, filters (muscle, equipment).
16. **[Free + Premium parts]** **Today line:** training-day row (everyone), the protein target (premium), and the single compact Quick Log row (locked for free, unlocked for premium).
17. **[Premium]** **Meal suggestion rows**: a "Mike's pick" shadow row inside a meal card, beside a Blood Buddy row; the prefilled search after "+"; the dismissed state with undo toast. Light and dark. (Generated locally, §6.5.)
18. **[Free + Premium parts]** **Train settings:** unit, increments (plates, dumbbell steps, machine steps), equipment, excluded exercises, rest sound, "Export your workouts". Premium adds the Coach switch (covers targets, review, protein floor, meal suggestions, Coach chat and Quick Log).
19. **[Premium]** **Coach paywall touchpoint:** what a tap on a locked row opens (the `coach` placement), and the web message.
20. **[Free + Premium parts]** **Empty and edge states:** no program, first session, offline media missing, no diary data for the nutrition check, no meal suggestion today, proxy/model unavailable (safe manual fallback, §9).

---

## 11. Phased build plan

| Phase | Scope | Exit check |
|---|---|---|
| **0 · Scaffold** (this) | Spec, types, rules, copy, guard test | Fin reviews the spec; Figma PNGs approved |
| **1 · MVP** | **Free Train:** permanent Train tab (Today · Trends · Train, dumbbell icon) + full-screen workout with minimized bubble; programs 1–3 and "just log"; about 100-exercise catalogue with licensed bundled looping demos; logger with typed sets (liked round-3 set rows preserved), warm-up/working types, undo; typed rest timer in each set row + notification; "last time" values; PRs (heaviest weight and highest single-set volume, both kinds, calculated locally); history; simple exercise progress; pain → swap; on-device store, draft recovery, export. **Premium Coach:** `coach` premium feature + placement (zero free allowance); Mike's call (double/linear); session review; stall → reset; plateau → swap; ranked swaps; nutrition-first check; protein floor inside `estimateNutritionTargets`; protein target in the existing summary; meal suggestion rows (§6.5, local); **Coach chat and Quick Log via Claude Haiku through the stateless server proxy** (key server-only; allowed fields only — calories, macros, micros, body weight; local minimization + server allowlist; safe manual fallback; free users get neither, Quick Log shows a locked entry on Today). **Both:** privacy scan test | Unit tests for every rule in §5 and §6.5 (fixtures for stall, plateau, regression, gaps, deloads, unit rounding, both PR kinds, suggestion caps, exclusions, empty diary, rolling-14-day reward with trial excluded); gate tests for free vs premium (Coach chat and Quick Log locked for free, every other premium surface hidden or locked for free, pain → swap always free); **payload allowlist tests** (no workout, GLP-1/flag, identifier, raw-audio or unrestricted-text field can be built or accepted by the proxy; proxy rejects unknown fields; fallback fires on reject/timeout/invalid output); Release-simulator pass with the keyboard up; axe clean light and dark; no analytics values |
| **2 · Depth** | Programs 4–6; custom routine editor; supersets; Apple Health workout write; local Coach notes surfaced in the chat thread (still no workout data to the model); about 200 exercises; on-demand media download; meal suggestions for tomorrow | Fin's review |
| **3 · Polish** | Live Activity / Dynamic Island rest timer; Watch logging; richer charts; any widening of the chat/Quick Log model scope beyond calories/macros/micros/body weight only with a new Fin decision and privacy updates (the Haiku proxy itself is MVP, not phase 3) | Fin's call |
| **Later, only if user feedback asks for it** | Account sync of Train data. That would need a new design and Fin's approval of any Supabase change; none is planned (§9) | Fin's call |

**MVP cut rationale:** progression, PRs and plateau/swap are cheap pure logic and are the reason Coach exists, so they ship in MVP even though plateau feedback only appears after weeks of data. Meal suggestions reuse the existing shadow-food rows and the catalogue scoring, so they are cheap too. Coach chat and Quick Log ship in MVP as decided (2026-12-15, 11:55 AM CT) through the stateless Haiku proxy, kept in scope by the allowed-fields list and the manual fallback (§9) rather than by building a local parser. The editor and integrations are what make workout apps large, so they wait. Sync is out of scope.

---

## 12. Risks

1. **Scope creep.** Train could turn Mike into a gym app. Mitigation: three programs, no social feed, no leaderboard, no custom editor in MVP.
2. **Media licence drift.** MoveKit's licence changed on 14 Dec 2026 (v1.3). Keep the PDF of the version bought. Hosted APIs would break offline use and stop working if a subscription lapses.
3. **Safety and liability.** Load advice can be read as instruction. Mitigation: conservative calibration sessions, pain → swap + "check in with a professional" for everyone, no "push through", no injury promises, and a one-time "Lift within your limits" note on Train's first open. Have Fin and legal review the copy.
4. **App Store 1.4.1 / health claims.** No medical claims and no medication references in Coach or meal suggestions; the appetite-support empty-state copy needs review.
5. **Health-data privacy.** Workout logs plus diet data are sensitive. Workouts/PRs never leave the device and never reach analytics, RevenueCat or the model. The only model-bound data is the allowed-fields snapshot (calories, macros, micros, body weight) built locally field-by-field and re-validated by the proxy (§9); GLP-1 data, identifiers, raw audio and unrestricted text are excluded by construction, and the static privacy scan must cover the payload builder and proxy schema.
6. **Nutrition target drift.** A second protein path would break Today's bars. Mitigation: floor applied inside `estimateNutritionTargets` only, with a test. Premium lapse must restore the usual targets cleanly.
7. **Tab bar and gestures.** r3 replaces the Mike tab with Train (final name, dumbbell icon) rather than adding a 4th item, which changes the bar and the all-tab swipe for every user, lifters or not, and removes the old Mike tab landing. The logger's horizontal set gestures must not fight page swipe.
8. **WKWebView limits.** Background timers pause, the keyboard covers inputs (2026-12-11 feedback), and looping video needs `playsinline` muted loops. Test on a device.
9. **Bundle size.** 50–100 MB of clips; measure, and consider on-demand download.
10. **Free vs premium feel.** Locked rows can read as nagging. Mitigation: one locked row per surface, never on safety prompts. Today is the single deliberate exception to "nothing locked on Today": one compact locked Quick Log row (decided), which must stay one row and never expand for free users.
11. **Bad data.** Typos (800 kg) would poison PRs. Validate against plausible ranges per load kind, using the same idea as `nutritionPlausibility.ts`.
12. **Lost history.** With on-device storage only, a lost phone or reinstall can lose workouts. Mitigation: export, a quiet export row in settings, and a device test of backup behaviour before any copy mentions it.
13. **Suggestion quality.** A poor or repeated meal suggestion feels spammy. Mitigation: caps (1 per meal, 3 per day), dismissals remembered for 7 days, preference and exclusion checks, nothing on an empty diary.
14. **Naming.** "Hevy Coach" exists (a trainer tool). "Coach" is generic, but avoid "Hevy-like" in marketing.
15. **Competitor research gap.** Strong was not verifiable on Inspicado and Mobbin needs a paid plan, and the Fitbod capture is from 2022. Re-check before final design if Fin wants Strong specifically.
16. **Server proxy and model.** The Anthropic key (server-only), proxy abuse/cost, and model mistakes are new surfaces. Mitigation: key only on the server, entitlement check + rate limits at the proxy, stateless/no-content logging, output validated against the bundled catalogue (IDs, bounded amounts, meal enum, copy bans) with precise macros shown for user edit/Undo, and the safe manual fallback on any reject, timeout or invalid output (§9). No Gemini.

---

## 13. Decisions and open items for Fin

**Decided on 2026-12-15 (no longer open):** Train is a permanent tab named "Train"; tracking and preloaded programs are free and Coach is premium; demos are looping figure animations; meal suggestions appear in the meal section and are never auto-logged; storage is on-device only with export, with no sync and no new table (sync to be reconsidered from user feedback). Coach gets a 7-day free trial, then $5/mo or $30/yr, and Mike's main paywall keeps no trial; the meal suggestion line is shortened to fit at 12 pt; MoveKit is not bought yet (Fin, 2026-12-15 10:10 AM CT).

**Fin closed revision 3 items A–G on Dec 15 at 11:55 AM CT.**
- **A. Tab name — decided: "Train" is final, dumbbell icon.**
- **B. Coach chat and Quick Log engine — decided: real Claude Haiku via a Tin-style server proxy**, with Fin's Anthropic key **only on the server**. **No rule-based chat/parser, no Gemini.** Only **calories, macros, micros and body weight** may be sent to the model; never GLP-1 data (including the `proteinPriority` flag), workouts, identifiers, raw audio, unrestricted text, or other sensitive data. Local minimization (field-by-field allowlist payload, on-device transcription, no raw user input) plus server re-validation, with a safe manual fallback (Add food search or retry) — full description in §9. Workouts and PR calculation stay local (§5).
- **C. Free chat allowance — decided: free users lose chat entirely.** Free users get **neither Coach chat nor Quick Log**; both are premium with no free daily allowance. Quick Log shows free users one compact locked entry on Today.
- **D. Reward rules — decided:** **rolling** 14-day window; a food day needs **at least one logged food**; **8 workouts + 10 food days** in the same rolling window earns a **repeatable** in-app week; **trial time excluded** (does not count toward the reward); **subscribers keep their plan** (no reward card); **device-clock changes accepted for v1**.
- **E. Records (PRs) — decided:** per exercise, **heaviest weight OR highest single-set volume (weight × reps) — both kinds tracked, both may fire** (§5.3). Calculated locally.
- **F. Quick Log meal — decided: words first** ("for lunch" → lunch), **else time of day**.
- **G. Learn-taste rule — approved and applied:** "Logger set rows keep the round 3 style: a soft green tint on completed rows, typed weight and reps fields 40 pt high, a Last time column, and a green done box on the right." Why, in Fin's words: he likes how the sets look in section `314:8140`. It now lives in `DESIGN.md` §3 (Component & Layout) with that why, and the liked set rows are preserved in §10.

**Also decided in the same follow-up:** workout screens are labelled **Free / Premium** (§10); the **Coach mascot holds a weight** (dumbbell pose); Coach chat and Quick Log sit **inside the existing Premium** (subscription, trial, or reward week) rather than a separate tier; lessons applied — preserve the liked set rows, keep Today compact, precise macros (§6.3, §9).

**Still open from r2**
1. **Demo purchase (Fin, 2026-12-15: don't buy yet):** approve MoveKit Gym Pack ($329 one-time) after the free sample passes the loop test in WKWebView? Fallbacks: RepDB Standard ($499, 2D) or Exercise Animatic ($300 sale / $599 list, 3D, offline wording to confirm).
2. **Protein floor:** 1.6 g/kg/day for premium Coach users raises existing targets for those users. OK, and OK that targets go back to the usual ones if Premium lapses?
3. **Meal suggestion shape:** single foods by name only (matching the Blood Buddy rule, recommended), or whole-meal combinations? And are the caps (1 per meal, 3 per day) right?
4. **Coach switch:** should premium users have a Coach on/off switch (recommended, on by default), or is Coach always on with Premium?
5. **Additional Coach previews** — The free logger and summary omit upsells in round 6. The locked Quick Log row on Today is decided.
6. **MVP programs:** Foundation, Full body 3 and Upper/lower 4?
7. **Coach in chat:** should local Coach notes (§5 rules) also appear in the chat thread (phase 2)? Chat itself never receives workout data (§9).
8. **Appetite-support copy:** approve the empty-state line and that the protein-priority flag sets Foundation as the default program (flag stays local-only, §6.2).
9. **Strong research:** OK to skip, or provide another source (Inspicado doesn't index it; Mobbin needs a paid plan)?
10. **Proxy hosting (implementation, not product scope):** where the stateless Haiku proxy runs and how its entitlement check is verified — decided only that the key lives server-side, the proxy stores nothing, and the allowed-fields scope above is enforced both on device and server (§9).

## 14. Implementation status (Dec 15, feat/mike-coach-mode)

- **Built:** Train tab (dumbbell, replaces the Mike tab's spot), programs, logger with typed sets, rest timer, minimize-to-bubble, PRs (heaviest weight; most volume as best set **or** session total, shown as "Most volume" / "Most session volume"), consistency calendar, completion and records, reward progress and unlock, Coach intro, paywall and locked states, Quick Log entry and locked row, local meal suggestions (never auto-logged). Workouts and PRs stay on the device.
- **Paywall products (Build 162).** The Coach offer buys RevenueCat's `default` offering packages (`$rc_annual` → `mike_premium_yearly`, `$rc_monthly` → `mike_premium_monthly`), which grant `mike_pro`. Prices and the trial come from the App Store; the placeholder product ids are gone.
- **Haiku is off.** The client (`src/lib/coach/haiku.ts`) and the proxy contract (`services/coach/`, `docs/coach-mode/PROXY.md`) enforce the four-category allowlist (calories, macros, micros, body weight; no GLP-1 data) on the device and again in the contract. No proxy is deployed and no key exists anywhere in the repo. Coach chat and Quick Log show "coming soon" and keep drafts on the device until Fin provides a key and the proxy is hosted.
- **Demos:** original offline movement illustrations stand in until a licensed demo pack is approved (§13, open item 1).
