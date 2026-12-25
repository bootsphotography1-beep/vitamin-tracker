# Ring: Start workout, the muscle map, and the workout screen (2026-12-25)

Fin, 9:11 AM CT: "it should just say start workout instead", the anatomy chart should open "in full breakdown of your volume, like it kind of does what Trends does", and on the workout screen the bar under the rest
timer is "a little clunky", a tapped number "should auto pre-highlight", and "if it's not logged it should remain the grayed out number".
Follows [ring-train-2026-12-25.md](ring-train-2026-12-25.md). Post-App Store work: preview only, local branch only.

## Start workout

- "Day A" came from a program everybody starts with and nobody picked. The card now says "Today's workout", "Starts blank. Add exercises as you go.", and the button says "Start workout". It starts the shipped empty
  workout, so "Empty workout" is not offered a second time.
- Somebody who picked another program in Plans still sees that day and its exercises, under the same "Start workout" button, with "Empty workout" below.
- **Taken from `feat/mike-train-default-workout-2026-12-24`** (commit `dd5fb6a0`, StartCard.tsx): the title, the line and the idea that the button starts blank. Rewritten in RingTrain.tsx; no code or file was copied and nothing
  merged. **Not taken**: custom splits, "Create a plan", and everything else on that branch.
- The app cannot tell somebody who chose Full body on purpose from somebody who never chose. Both get the blank start here. The other branch has the real answer for that.

## Muscle map

Opens from Muscles on Train, on the week Train shows. Everything the shipped page has is here with the same numbers (compared in `mike-ring-muscles.spec.ts`). Week opens first; the shipped page opens on the last workout.

1. **Figures**, larger. Workout, Week or Month, and arrows through all of them, not only the last 12 workouts. Volume, sets and muscles worked.
2. **Muscles worked each week**: percent of all 14, six weeks, months or workouts side by side. A tap or a slide on a bar picks that one.
3. **Where your sets went**: the wheel from Trends with its percents written on it, then every muscle with share, sets and volume.
4. **Tap a muscle**, on the figure or in the list: the page turns to it. Its percent and sets for the week and month, its percent each week, and the exercises that worked it, each opening its page.

- A set counts fully for the muscles it targets and half for the ones that help, as on the shipped page. Volume is split the same way.
- The wheel adds up the shares of the muscles under it. Trends counts an exercise once per group, so its wheel can differ by some points for back, shoulders and arms.
- Back from an exercise, or back to Train, returns to the week and muscle that were open.
- With large text on the smallest phones the wheel steps aside; the list has every percent. Volume per muscle leaves the list on a 320 px phone.

## Workout screen

All in `src/styles/canvas/ring-workout.css`, so the app without the preview keeps its screen. The one line changed in Workout.tsx tells the page how many digits the reps have; nothing looks different from it.

| | Now | Ring |
|---|---|---|
| Rest timer | a thin bar under the time | no bar. The pill itself is full and drains behind the time |
| Tap a logged number | the number stays as it is (green on green) | the number stands on a green block, and the next key replaces it |
| Tap a number typed but not logged | turns green | the same block |
| Tap a number not logged and not typed | fades | stays the gray number, no block |
| Second tap on the same number | adds to it | adds to it, and the block goes |

Covers weight, reps, the bar and machine weights, and the rest length.

Two things the shipped app does that show more now, both left alone:
- Changing a logged number un-logs the set. `51fbabda` on the default workout branch keeps it logged.
- Backspace on a highlighted number removes its last digit, where most people would expect it to clear.

## Checks

- `qa/canvas/workout.mts` (fifteen states of both screens) and `train.mts`: no problems, light and dark, with axe (WCAG 2.2 AA). One spoken name of the shipped plates line is skipped.
- 9,434 unit tests passed, 12 skipped (9,426 and 12 before; the 8 new ones are the page's numbers). 146 browser tests passed, 1 skipped as before: the 103 from last time with two about "Day A" and "Empty workout" replaced
  and the muscle map comparison moved to its own file, 14 new, and 29 existing ones for the shipped workout screen that were not in the last count.
- Typecheck, translation check and production build pass. The production build has no preview code, the same CSS size and 111 bytes more JavaScript.

Not checked: a real iPhone, VoiceOver by ear, other languages (the new words are English only).

## Before it could ship

1. Fin approves these three, on top of what [ring-train-2026-12-25.md](ring-train-2026-12-25.md) lists.
2. Settle the start card with the default workout branch, which replaces the same card, and take its fix for logged sets.
3. Decide what backspace does on a highlighted number.
4. Move it out of the preview, translate it, and try it on an iPhone with VoiceOver and large text.
