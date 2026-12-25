# The Today card, argued out (2026-12-24)

**Outcome: Fin picked Ring, without the face. See [ring-today-and-trends-2026-12-24.md](ring-today-and-trends-2026-12-24.md). The Ring described below is the one from before that pick.**

Held for after the App Store release. Preview only: a normal build contains none of it, and the default dashboard is unchanged.
No database migration and no backend change.

Two arguments so far. The second one is current: **the card shows what you have had, not what is left**, and it stands under the new date capsule. The first one, about "left", is kept below as the record.

# Second argument: what you have had today

Fin, 10:09 PM CT: "Come up with different variations for this. Instead of showing 'left' show what they've had for the day." So calories eaten lead, grams eaten stand beside their goals, and
nothing on any card says what remains. The gap to the goal is still visible in the picture, thin and grey, because the goal needs a place; it carries no number and no word.

## Ranking

**1. Bar** (160 px). Food is the only thick thing on the card, and its length is the calories: 75% looks like 75%. Mike waits at the goal at the end of a thin line. At the goal the food touches him, he laughs and a check appears;
past it, food comes out behind him. Fastest of the four to read, because it is one sentence and one length. Weakest point: an uneven macro is written ("34/160 g"), not drawn.

**2. Ring** (152 px, the shortest). Mike wears the day. The ring fills round him and closes at the goal, and he turns from an outline to solid. Best at being recognized as Mike in a thumbnail, and its three rows are the easiest to
scan. Weakest point: angles read slower than lengths, and past the goal a stem grows round the outside, which takes a moment to learn.

**3. Rider** (168 px). Mike stands on everything you have eaten and walks to a flag that says "Goal 2,000", then "Goal met", then stands behind him. The clearest story, and the best empty morning: he is at the start, nothing is
missing. Weakest point: more pieces than Bar for the same fact, and far over the goal the flag slides back as the scale shrinks.

**4. Lanes** (164 px). Protein, carbs and fat each in a lane that ends at its own goal. The only one where you see that protein is behind before reading. Weakest point: Mike only stands there; cover him and it could be another app.
It is in the switch because it answers a different question, not because it nearly won.

**Killed: Blocks and Meals.** Both designers conceded in writing.

- **Blocks** printed "Protein 114 g" on the colors themselves. At 250 calories the whole meal is 36 px wide, narrower than the word "Protein", so the words had to move from day to day, and on a low carb day two printed over each other.
  With fixed words it became Bar with extra wiring.
- **Meals** stacked the day by meals as a hill with Mike on top. Steps were running totals but read as meal sizes: a 367 calorie snack looked bigger than a 784 calorie lunch. The meal list right below already tells this story. Its words "in 3 meals"
  were the part everyone liked; there is no room for them beside the calories.

## What "had" did to Bar

| Moment | Last time ("left") | Now ("had") |
|---|---|---|
| Nothing eaten | "2,000 calories left", full grey bar | "Nothing eaten yet", a thin line to Mike. No big zero, no empty bar |
| On the way | Grey block was the message | Food is the message; the way to Mike is a thin line |
| Goal reached | "0 calories left" | Food touches Mike, he laughs, check beside "Goal 2,000". From 2,000 exactly, never at 1,999 |
| A few bites past | "80 calories over" | Still reached. Nothing is taken back |
| Far over | "1,128 calories over" | "3,128 calories eaten", food behind Mike. No warning, no red, he keeps laughing |

"Reached" starts at the goal and "past" starts 5% beyond it, one rule for all four (`arrival` in `src/components/canvas/stack.ts`).

## Who argued

| Role | Model, effort | Job |
|---|---|---|
| Bar, Rider, Blocks, Meals, Lanes, Ring | six Opus 5.6, high, one per variation, the same six in all three rounds | propose, attack the other five, defend or concede |
| Judge | Opus 5.6, high | rules, twelve common test days, verdict, building the four that survived |

No other model took part and no cheap sketches were used this time.

Votes in round 2 (3, 2 and 1 points for each designer's top three): Bar 14, Ring 10, Rider 9, Blocks 2, Lanes 1, Meals 0. After round 3, asked which card they back if theirs dies: Bar four times (Ring, Lanes, Meals, Blocks), Ring once
(from Rider), Rider once (from Bar).

| | The hit that landed in round 2 | What changed in round 3 |
|---|---|---|
| Bar | The check came at 1,960 and vanished at 2,077. "34 g" hid that protein was far behind. The grey block still meant "left" | Reached at 2,000 and it stays. Goals beside every gram. Grey block became a thin line |
| Ring | Past the goal was a puzzle of two nested arcs. Mike was a pale outline | One ring always; past the goal a stem grows outside it. Bold outline, solid at the goal |
| Rider | Color covered 63% on a 75% day, because Mike's body took part of the scale. The flag jumped at 2,101 | Mike rides on top, so 75% is 75%. The flag holds still to about 2,850 and carries its own words |
| Lanes | At 1,850 of 2,000 two lanes burst past Mike, so the day looked over. 176 px | Each lane ends at its own goal, with a mark where the goal was. Mike marks nothing. 164 px |

Four of the other five asked to kill Lanes as first drawn. The judge kept the revised one because the contradiction they named is gone.

**What the judge changed while building:** one reached rule for all four; "no goal" instead of "no goal set"; the shipped raised surface on all four; layouts for small phones and large text; food that reports no macros is drawn in the text color
instead of guessed; a day ahead says "calories", not "calories eaten".

## The new top bar

The date capsule from MTG-173, commit `d0718374` ("Put Today's date in a capsule at the top") on `feat/mike-glassmorphism-depth-2026-12-24`, with the one later change to it (the 12 px gap, `cb7de505`). It lives in
`src/components/canvas/DateCapsule.tsx` and `src/styles/canvas/date-capsule.css`, so the shipped header, AppShell and date strip are untouched.

**What had to come with it:** the bar is 64 px high instead of 58, because the capsule does not fit otherwise; the profile button grows to 48 px and gets the same raised edge, so the three pieces match; the week strip under the old
title is hidden, because the capsule unfolds to the same week.
**Not brought:** the 4 px spacing pass (`077629d7`), the glass previews (`b9777854`) and everything else on that branch.
**Other "top bar" candidates, not used:** the glass bar (`a86d7084`) is the bottom bar and already in main; the food search header (`feat/mike-food-log-chrome-redesign-2026-12-22`) belongs to logging food; the unified week bar
(`73f4c3f2`) is the strip that ships today, which this replaces.

Capsule and card together: the capsule ends at 56 px, the card starts at 76, and the first meal starts between 280 and 296 px instead of 452 in the app that ships.

## Against Fin's criteria

| | Bar | Ring | Rider | Lanes | Ships now |
|---|---|---|---|---|---|
| Height | 160 px | 152 px | 168 px | 164 px | 196 px |
| First meal starts at (390 x 844, new top bar) | 288 px | 280 px | 296 px | 292 px | 452 px (324 under the new top bar) |
| Smallest text | 15 px | 15 px | 15 px | 15 px | 11 px |
| Leads with | 1,498 calories eaten | same | same | same | 1,498, "502 left" under it |
| Macro colors | `#5DBB3F` `#4C7DF0` `#F0604D`, exact | same | same | same | same |

## Checks

`qa/canvas/cards.mts` opens the real app on seven days (nothing yet, breakfast only, usual, uneven macros, goal reached, far over, no goals) in light and dark: weakest text contrast 6.9:1, smallest tap target 44 px, nothing past the card's edge at
390, 375 or 320 px, or at 390 and 320 with text 30% larger, nothing moving under Reduce Motion, no axe findings (WCAG 2.2 AA). `tests/e2e/mike-today-eaten.spec.ts` holds the pictures to the numbers and tests the capsule.

Full run: 9,426 unit tests passed and 12 skipped (9,419 and 12 before this round), 82 browser tests passed (47 of them the shipped app's own), typecheck, translation check and production build pass. The production build has no
preview code in it, and its styles are the same size as the base.

Known and left alone: protein green against white or grey is under 3:1. The color is locked, and every amount is also written.
Not checked: a real iPhone, VoiceOver by ear, other languages (the preview's own words are English only), or strangers looking for one second.

## See them

    npm run dev                      # then open http://localhost:5173/?canvas=bar at phone width (under 768 px)

`bar`, `ring`, `rider` or `lanes` picks one, `top` shows the shipped card under the new top bar, `off` shows what ships. The switch above the tab bar changes between Now and the four. The "left" cards open as `bar-left` and `ring-left`, earlier rounds
as `a` to `h`, `j`, `k`. For a built copy with pictures:

    npx vite build --mode canvas-preview --outDir <folder>
    npx vite preview --outDir <folder> --port 5394 --host 127.0.0.1
    node qa/canvas/cards.mts <pictures folder>

## Before one could ship

1. Fin picks one of the four. Still open from the first argument: Bar or Ring as the final direction, and whether the score out of 100 and the vitamins, minerals and electrolytes bars may move behind a tap.
2. The capsule ships from its own branch (MTG-173), not from the copy here.
3. Decide what the protein focus setting shows. The preview treats it like tracking without a calorie goal.
4. Translate it and check the longest languages.
5. Move the card out of the preview into Today behind the normal review, then try it on an iPhone, with VoiceOver and with large text.
6. Show it to a few people who have never seen Mike for one second and ask what it said.

# First argument: what is left (kept as the record)

## Who argued

| Role | Model, effort | Job |
|---|---|---|
| Bar, Ring, Table, Fruit, Week | five Opus 5.6, high, one per direction, the same five in all three rounds | propose, attack the other four, defend or concede |
| Judge | Opus 5.6, high | rules, common test days, verdict, building the two that survived |
| First sketches | Muse Ember 1.1 free, high (Table, Bar, Fruit); DeepSeek V4.1 Flash free, high (Ring, Week) | replaced before the argument. Fruit had finished, Table, Bar and Ring left partial drafts, Week had none. The advocates could look at them; none of them argued |

The advocates started from what ships today and from every earlier preview (A to K and the MTG-175 ones). The rules: at most 180 px tall (what ships is 196), nothing under 15 px,
the shipped macro colors and no new accent, understood in about a second, and recognizable as Mike without costing any reading.

## The five directions

| | The idea | Round 1 | Round 3 |
|---|---|---|---|
| **Bar** | Food fills one thick bar toward Mike | 172 px | 168 px |
| **Ring** | One ring for the day, answer inside, two leaves on top | 163 px, 13 px text | 164 px, 15 px text |
| **Table** | Three rows of "46 g left", Mike's stem standing at the goal | 175 px | 174 px |
| **Fruit** | Mike himself fills up | 181 px | 167 px |
| **Week** | Today's bar beside the last six days | 182 px | 158 px |

All five, without seeing each other's work, reached for the two leaves from the app icon. That made the leaves the signature.

## Round 2: what they said about each other

| Direction | Votes from the other four | The hit that landed |
|---|---|---|
| Bar | three firsts, one second | The color ran through Mike's face at about 1,780 to 1,930 calories, where good days end. A macro over its goal just looked like more blue. No vitamins |
| Table | two firsts, two seconds | Nothing leads: eight numbers, the answer only 20 px, no goal written, "eaten" never labelled |
| Ring | two seconds, two said drop it | Its pitch said "the grey is what remains", which was false: 24% of the ring was grey with 5.5% of the day left |
| Fruit | all four said kill it | Mint and lime are new accent colors. It looked full with 110 calories left. Two big numbers competed |
| Week | all four said kill it | Macro goals gone. Six grey bars 7 px apart say very little. The leaves crossed the goal line too early |

## Round 3: what changed

- **Bar** moved Mike off the scale to stand at the goal, wrote "left" or "over" under each macro, and brought vitamins and minerals back. It refused to drop the face. It backed Table if it lost.
- **Ring** admitted the grey was wrong and rebuilt it: color is calories eaten, grey is calories left, always. It backed Table.
- **Table** gave the answer the first line and swapped four sprouts for one stem at the goal. It backed Bar.
- **Fruit** conceded every point: ink instead of mint, true area, a face that dodges the level. It backed Bar.
- **Week** gained the macro words and became the shortest card. It held that the past days earn their place. It backed Bar.

Final backing: Bar 3, Table 2.

## Verdict

**1. Bar.** The answer is one line you read like a sentence, "502 calories left". Under it is one picture with one rule: grey is what is left. Mike stands at the goal, so the thing you remember
is also the thing that tells you where the goal is. Past the goal the food comes out behind him, so over never looks like full.

**2. Ring.** Bolder at thumbnail size, every goal written out, and the same shape as the food rows below it. It comes second because a ring is what most food apps show, and because Fin said
earlier not to feel the need to use the dial.

**Killed:**

- **Table**, against two votes that put it first. It was the most exact card on uneven days. But at thumbnail size it is the plainest of the five, and a stem crossing three lines has to be explained
  first. Its best part, "46 g left" and "46 g over" in words, lives on in Bar.
- **Week.** Today's card should answer today. The past days took the best space to say "normal", and they already have a home in Trends.
- **Fruit.** The most Mike of all, but a level in a round shape is a rough reading, and full looks the same at the goal and 1,100 over. You see a sticker first and your day second. Its face lives on in Bar.

**What the judge changed while building them:** the part past the goal keeps the macro colors; "Vitamins" became "Nutrients", since the 28 count minerals too; a tap anywhere on Bar swaps left for eaten and is
remembered, because grams eaten were its one missing number; Mike's face is in the text color, not his icon greens, because green already means protein.

## Against Fin's criteria

| Criterion | Bar | Ring | What ships now |
|---|---|---|---|
| Compact | 168 px | 164 px | 196 px |
| First meal starts at (390 x 844 phone) | 424 px | 421 px | 452 px |
| Easy to read: smallest text | 15 px | 15 px | 11 px |
| Easy to read: main number | 34 px, "502 calories left" | 32 px, "502 calories left" | 1,498, with "502 left" small under it |
| Words on the card | 21 | 30 | 35 |
| Understood in about a second | One sentence, one bar. Not tested with people | Answer inside its picture. Not tested with people | Three pictures and two scores to sort out |
| Recognizably Mike | His face at the goal | His leaves on the ring | Nothing of him |
| Macro colors | `#5DBB3F` `#4C7DF0` `#F0604D`, exact | same | same |

## Checks

`qa/canvas/cards.mts` opens the real app on five days (usual, uneven, over, nothing logged, no goals) in light and dark: weakest text contrast 6.9:1, smallest tap target 51 px, nothing past the card's
edge at 390 px, at 320 px, or at either with text 30% larger, nothing moving under Reduce Motion, no axe findings (WCAG 2.2 AA). Looking at the pictures found two things the script had missed, both fixed and now
checked: large text ran over the ring, and "1,128 calories over" ran off a 320 px card.

Known and left alone: the protein green against white or the grey track is under 3:1. The color is locked, and every amount is also written in words.

Not checked: a real iPhone, VoiceOver by ear, other languages (the preview is English only), or strangers looking at it for one second.

## See them

They now open as `?canvas=bar-left` and `?canvas=ring-left`; see the commands above.

## How it would extend (not built)

The language is three rules: say the answer as a sentence, draw one picture where the empty part is what is left, and put Mike at the goal.

- **Trends:** each card opens with its sentence ("1,850 a day, 150 under your goal"), then one chart with a single goal line. Mike's leaves mark the goal on that line, once per screen.
- **Train:** "2 of 4 workouts this week", the same thick bar in ink filling toward Mike. The macro colors stay food only.
