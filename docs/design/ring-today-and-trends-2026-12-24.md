# Ring: Today and Trends (2026-12-24)

Fin picked Ring from the four cards in [today-card-debate-2026-12-24.md](today-card-debate-2026-12-24.md): no face, even spacing beside the ring, the right numbers bold, keep the new date bar, then the
same for Trends. The score out of 100 and the vitamin bars may sit behind a tap (Fin, 11:43 PM CT). Post-App Store work: preview only, local branch only, the shipped app is unchanged.

## Today

- The face and leaves are gone. Calories stand in the ring where the face was: "1,498 calories of 2,000".
- Beside it, one grid: name, amount, goal. Rows are 28 px apart, amounts end at one edge and goals at another.
- Two weights. 700 for amounts only, 500 for the words. Goals are quieter. Main number 30 px, amounts 18 px, words 15 px.
- "Score & vitamins" is a filled button with an arrow, 48 px to touch.
- At the goal: "goal met" in bold and a closed ring. Past it: "past goal", and a line across the ring marks where the goal was.
- 156 px tall at 390 and 375 px wide (what ships is 196). At 320 px or with text 30% larger the grid goes under the ring.

## Behind the tap

The shipped Micros page listed every vitamin and mineral, but the score and the group bars existed only on the shipped Today card. The preview puts them on top of that page: the score in a ring, then
vitamins, minerals and electrolytes with a segment for each nutrient. The page's own list follows, unchanged.

## Trends

- The same date bar, without Edit. The big title went; VoiceOver still reads it.
- 7 days, 30 days or 12 weeks sets both cards.
- **Average day** is Today's card for an average day, with the days it is made of under it on one scale with the goal. Tap or slide over a day and the ring shows that day. Over 12 weeks a bar is a
  week's average day. Today is still going, so it stays out of the average.
- **Body and training**: weight, sleep and lifting in one grid: what changed, a small chart, the number. Macro colors stay food only.
- Lifts, Consistency and Muscle focus are the shipped tiles.
- Macros, Score & vitamins, Weight, Sleep and Glucose open the same card as the shipped squares, and from there the same page (since 2026-12-25, see
  [ring-train-2026-12-25.md](ring-train-2026-12-25.md)).

The large "Training and your body" chart is no longer open on the page. Since 2026-12-25 it opens from the Lifted row. Whether that is enough is Fin's call. The glucose row shows for people who turned glucose on.

## Checks

- `qa/canvas/cards.mts` (Today, seven days) and `qa/canvas/trends.mts` (Trends and the score page, ten states), light and dark, at 390, 375 and 320 px and with text 30% larger: no problems. Smallest text on the
  cards 15 px, weakest contrast 5.3:1, smallest target 44 px, macro colors exact, no axe findings (WCAG 2.2 AA).
- 9,426 unit tests passed, 12 skipped, as before. 89 browser tests passed (82 before), 7 of them new (`tests/e2e/mike-ring.spec.ts`).
- Typecheck, translation check and production build pass. The production build has no preview code, the same CSS size and 565 bytes more JavaScript than `main`.

Not checked: a real iPhone, VoiceOver by ear, other languages (the preview is English only).

## See it

```
npx vite build --mode canvas-preview --outDir <tmp>
npx vite preview --outDir <tmp> --port 5394
```

Open http://localhost:5394 at phone width. It opens on Ring; the switch above the tab bar has Now, Bar, Rider and Lanes. Or `npm run dev` and `/?canvas=ring`.

## Before it could ship

1. Fin approves this Trends, and says whether the large "Training and your body" chart may live behind Lifted.
2. The date bar ships from its own branch (MTG-173), with its Trends version added there.
3. Decide what the protein focus setting shows.
4. Translate it and check the longest languages.
5. Move it out of the preview behind the normal review, then try it on an iPhone, with VoiceOver and with large text.
