# Ring: Train, and every tile opens (2026-12-25)

Fin, 8:05 AM CT: "Looks super clean now be sure whenever you click into each specific tile it still opens fully like how it does with our current app. Then run same method for redesign training."
Follows [ring-today-and-trends-2026-12-24.md](ring-today-and-trends-2026-12-24.md). Post-App Store work: preview only, local branch only, the shipped app is unchanged.

## Every tile, checked against the shipped app

"Same" means the words on the opened card or page were compared with the shipped app's, light and dark (`qa/canvas/opens.mts`, `tests/e2e/mike-ring.spec.ts`, `tests/e2e/mike-ring-train.spec.ts`), or that the
tile is the shipped part itself.

| Tab | Tile | Opens | Matches |
|---|---|---|---|
| Today | Ring card, or "Score & vitamins" | the Micros page, with the score and the vitamin groups on top | Yes, plus the score |
| Today | Meals, foods, add, more options, water, supplements, streak, workout, glucose, Mark day complete, Edit, profile | what they open today | Yes, shipped parts |
| Today | Date bar | the week, in place of the week strip | New bar (MTG-173) |
| Trends | Macros | Macros card, then "See macros over time" | Yes. **Fixed**, it skipped the card |
| Trends | Score & vitamins | Micros card with the day and score, then every nutrient | Yes. **Fixed**, it skipped the card |
| Trends | Weight | Weight card with 1M to All, Log weight, then history | Yes. **Fixed**, it skipped the card |
| Trends | Sleep | Sleep card, then details. Without Apple Health: the card with Connect | Yes. **Fixed**, it skipped the card |
| Trends | Glucose, for people who turned it on | Glucose card, then details | Yes. **Restored**, it was missing |
| Trends | Lifted | "Training and your body" with its four tabs | Same chart. It is open on the page today; here it is behind this row |
| Trends | Lifts, Consistency, Muscle focus, Log weight | what they open today | Yes, shipped parts |
| Trends | Day bars | that day in the ring above | New; nothing to compare |
| Train | Week card, or "Weekly stats" | Weekly stats, for the week in the bar | Yes |
| Train | Muscles | Muscle map, for the week in the bar | New page (see ring-muscles-and-workout-2026-12-25.md), same levels, sets and shares |
| Train | All workouts, also in the month calendar | History | Yes |
| Train | Start or Resume, Empty workout, Type a workout, Plans & programs, Coach, Train settings | what they open today | Yes |
| Train | Workout bar, undo, import prompt | what they do today | Yes, shipped parts |
| Train | An exercise under "6 exercises", once a program is picked | that exercise's page | New shortcut to a shipped page |

**Changed later the same day:** the start card says "Start workout" and Muscles opens a new page. See [ring-muscles-and-workout-2026-12-25.md](ring-muscles-and-workout-2026-12-25.md).

## Train

- **Bar**: the date capsule, but by week, because nothing on Train changes with a day. The arrows move the week card and the muscles. The middle unfolds the month, where a filled day is lifting and a dot is another
  workout; tapping a week shows it. Coach sits beside it.
- **Week**: a ring of seven slices, Monday first. A slice fills when you lifted that day. It is not a goal. Volume, sets and records stand in the same grid as Today.
- **Start**: always about today, whatever week the bar shows. "5 exercises" unfolds Exercise, Sets × reps and Last. "Last" appears only when one of them has been logged.
- **Muscles and All workouts**: the shipped figures, smaller, with the last workout under them.
- An empty week says 0. The shipped card quietly swaps in last week instead.
- At 390 px, Start ends at 350 px and all three cards fit on the first screen. Today's version needs a scroll.
- Colors are Train's own green. Macro colors stay food only.

## The argument

Three advocates on Opus 5.6 high, two rounds, arguing from the shipped Train. NEXT: lead with the workout and its exercises. WEEK: lead with the week and move the bar by week. KEEP: the same three cards in the new
language. After round 1 the lead wrote MERGE: WEEK's bar and ring, NEXT's exercises folded into the start card, KEEP's calendar inside the bar.

| | MERGE | WEEK | NEXT | KEEP |
|---|---|---|---|---|
| Votes (3 each) | 6 | 3 | 0 | 0 |

- All three agreed: no "3 a week" goal. The number comes from a default program nobody chose. The month cannot vanish, and Start stays on the first screen.
- The one split was the order. WEEK and KEEP want the week first, so the bar sits on the card it moves. NEXT wants Start first, because lifting is what people came for. Week first is built; the other is at
  `/?canvas=ring-start`.

## Work it overlaps (nothing merged)

| Branch | Where it meets this |
|---|---|
| `feat/post-app-store-community-tab-2026-12-24` | Puts section tabs in the Train header. They need a place under the week bar. Also edits nav.tsx and pages.tsx |
| `feat/mike-train-default-workout-2026-12-24` | Replaces the start card and edits TrainHome.tsx and TrainScreen.tsx. Will conflict, and would fix "Day A" being a plan nobody chose |
| `feat/post-launch-strength-ranks-2026-12-23` | Adds a strength card that needs a place on Train or Trends |

## Checks

- `qa/canvas/train.mts` (Train, ten states), `trends.mts` (Trends, now with blood glucose and a check that words never touch a chart), `cards.mts` (Today) and `opens.mts` (what each Trends tile opens): no
  problems, light and dark. All but the last include axe (WCAG 2.2 AA). The
  Train check skips two spoken names on purpose: "Muscle map" is the shipped button's own, and a calendar week says its dates and lifting days.
- 9,426 unit tests passed, 12 skipped, the same as before. 103 browser tests passed (89 before): 10 for Ring Today and Trends (7 before), 11 new for Train, the other 82 unchanged, 1 skipped as before.
- Typecheck, translation check and production build pass. The production build has no preview code, the same CSS size and 232 bytes more JavaScript than at c89f8252.

Not checked: a real iPhone, VoiceOver by ear, other languages (the new words are English only).

## See it

```
npx vite build --mode canvas-preview --outDir <tmp>
npx vite preview --outDir <tmp> --port 5394
```

Open http://localhost:5394 at phone width and pick Train. `Now` in the switch above the tab bar is the shipped app.

## Before it could ship

1. Fin approves Train and its order, and says whether "Training and your body" may live behind Lifted.
2. The date bar ships from its own branch (MTG-173), with its Trends and Train versions added there.
3. Settle the order with the default workout and community branches, since all three change the top of Train.
4. Translate it and check the longest languages.
5. Move it out of the preview behind the normal review, then try it on an iPhone, with VoiceOver and with large text.
