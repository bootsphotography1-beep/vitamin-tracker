# The Today card, argued out: Bar wins, Ring is second (2026-12-24)

Held for after the App Store release. Preview only: a normal build contains none of it, and the default dashboard is unchanged.
No database migration and no backend change. Only the top card on Today changes; the day strip, meals, Edit, Trends and Train stay as they ship.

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

    npm run dev                      # then open http://localhost:5173/?canvas=bar at phone width (under 768 px)

`bar` or `ring` picks one, `off` shows what ships, and the switch at the top left changes between them. Earlier rounds still open by address (`a` to `h`, `j`, `k`). For a built copy with pictures:

    npx vite build --mode canvas-preview --outDir <folder>
    npx vite preview --outDir <folder> --port 5394 --host 127.0.0.1
    node qa/canvas/cards.mts <pictures folder>

## How it would extend (not built)

The language is three rules: say the answer as a sentence, draw one picture where the empty part is what is left, and put Mike at the goal.

- **Trends:** each card opens with its sentence ("1,850 a day, 150 under your goal"), then one chart with a single goal line. Mike's leaves mark the goal on that line, once per screen.
- **Train:** "2 of 4 workouts this week", the same thick bar in ink filling toward Mike. The macro colors stay food only.

## Before one could ship

1. Fin picks Bar or Ring, and says whether left or eaten shows first (Bar) and whether Mike stays in the text color.
2. Decide what happens to the shipped score out of 100 and the vitamins, minerals and electrolytes bars. In both cards they move behind one tap, on the vitamins and minerals screen.
3. Decide what the protein focus setting shows. The preview treats it like tracking without goals.
4. Translate it, and check the longest languages: "g left" under four columns is tight.
5. Move the card out of the preview into Today behind the normal review, then try it on an iPhone, with VoiceOver and with large text.
6. Show it to a few people who have never seen Mike for one second and ask what it said.
