# Mike · Onboarding, save feedback, and streaks

The editable Figma file is `EZYeeAQZ3xFsG8owT7WDih`. Use this board for the welcome, motion, save feedback, and home streaks. The existing M1 handoff still supplies the detailed search, portion, stale draft, failure, Undo, and later-day repeat states. Build in the existing React/Vite web app in the Capacitor shell. [Figma board](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=87-1679) · [M1 handoff](../mike-m1/README.md)

[Light prototype](https://www.figma.com/proto/EZYeeAQZ3xFsG8owT7WDih?node-id=87-1688&starting-point-node-id=87%3A1688) · [Dark prototype](https://www.figma.com/proto/EZYeeAQZ3xFsG8owT7WDih?node-id=87-1894&starting-point-node-id=87%3A1894) · [Board export](figma-board.png) · [Walk clip](mike-walk.mp4) · [Save clip](mike-save.mp4) · [Motion tracks](figma-motion.json) · [Implementation prompts](subagent-prompts.md)

| Scene | Light frame | Dark frame |
| --- | --- | --- |
| Welcome and animated walk | `87:1688` | `87:1894` |
| Choose a meal | `87:1706` | `89:2483` |
| Search and confirm a portion | `87:1737`, `91:2331` | `89:2496`, `91:2349` |
| Review and save | `87:1767` | `89:2509` |
| First meal saved | `87:1795` | `87:2050` |
| Diary with both counters | `87:1830` | `87:2085` |
| Diary before any logs | `89:2522` | `87:1912` |
| How streaks work | `89:2542` | `89:2552` |
| Welcome with reduced motion | `91:2006` | `87:1967` |
| First meal saved, resting | `91:2019` | `91:2157` |
| Regular save confirmation | Use Light tokens | `87:1982`, `91:2295` |

## Onboarding and confirmations

- **Welcome.** From the left, Mike walks into the center of a pale mint stage. He takes several alternating steps, bobs slightly, and settles into the supplied thumbs-up pose. The log and skip controls are available throughout. Play once when opening a new or explicitly replayed welcome. On an already-started draft, go straight to that draft. Keep the welcome title and both controls readable without waiting for the walk.
- **Choose → add → review.** Use the real catalog and existing portion UI. Forward transition is a 200 ms ease-out fade with a slight 6 px rise on entering content. Preserve keyboard scroll and the frozen date and meal. Avoid moving the background or the dock. Save only from Review.
- **First meal saved.** After a durable save, Mike makes one small bounce and six mint, lime, and coral paper flecks burst and fade within the stage. The meal title, item count, and real reported totals remain readable. When reopening a previously saved result, show the resting pose and saved details.
- **Daily confirmation.** A durable new single entry, quick-log batch or confirmed repeat yields one compact “Added to Lunch” style confirmation near Undo. Animate the confirmation in over 320 ms and accent the changed counter briefly, with one final count per save. Foods added to a logged slot still get the save confirmation. Only a counter that increases gets a pulse. A failed write, duplication prevented by the commit guard, pre-existing history, or a reload must never generate a new reward. Undo recomputes the counts immediately; existing entries can be edited or removed without a celebratory replay.
- **Reduced motion.** Use Mike’s fixed thumbs-up pose. Show the same save copy, Undo and final counter values instantly. Skip travel, bounce, flecks, count-up and pulse. Do not add sound, forced waits, or full-screen effects on routine saves. Keep celebration layers decorative and noninteractive. Announce success once through the app’s existing live region.

## Counter behavior

The Diary is home. Put the two-column “Days in a row / Meals in a row” component (`87:1680`) under the Diary title and above totals. Show true zero and a low-emphasis “How streaks work” control. Use today’s live streaks even when browsing an older diary day. Avoid streak-loss alerts, red resets, guilt copy, and fabricated sample data.

**Days in a row.** Using the device’s local calendar keys, count contiguous dates with at least one real saved diary food in any slot, including Snacks. If today is empty, start the count from yesterday and let the current streak stand through today. A fully missed day breaks the streak. Ignore future dates and the sample diary entries (existing `demo-` IDs).

**Meals in a row.** Count contiguous Breakfast → Lunch → Dinner slots by local date, crossing midnight to the following Breakfast. Multiple foods in the same date and slot count once. Snacks count toward the day streak only. Use fixed cutoffs for this phase, independent of any reminder plan. Breakfast opens at 05:00 and closes at 11:00. Lunch opens at 11:00 and closes at 16:00. Dinner opens at 16:00 and closes at local midnight. Yesterday’s last completed slot is the anchor before 05:00. While the current slot is open and empty, the count ends at the latest closed slot. Once the open slot contains a real log, it can extend or start the streak. An elapsed empty slot breaks the run. Ignore slots that have yet to open and future diary dates. A later edit, Undo, or backfill changes the result only through the resulting sequence of saved slots. Recompute on confirmed diary mutations, next local boundary, and foreground or timezone change.

Examples for the same week:

| Logs and current time | Days | Meals |
| --- | --- | --- |
| Monday all three meals, Tuesday all three meals, Wednesday Breakfast. It is Wednesday at 11:30 and lunch is still open. | 3 | 7 |
| Monday all three meals, Tuesday all three meals, Wednesday Lunch and Dinner only. It is Wednesday at 17:00. | 3 | 2 |
| Wednesday logged one Snack. No previous logs. It is Wednesday at 17:00. | 1 | 0 |
| Wednesday logged three foods under Breakfast. No previous logs. It is Wednesday at 09:00. | 1 | 1 |
| Tuesday logged Dinner and Wednesday has no logs. It is Wednesday at 08:00. | 1 | 1 |

Use streaks as local context and encouragement. Never infer that a meal was eaten, missed, or medically necessary from the logging pattern.

## Mascot and motion handoff

The owner’s [editable React SVG](mascot/MikeMascot.jsx) is the app’s mascot source for the walk, save celebration, and reduced-motion still. Keep its paths and expression controls. Split the legs and shoes into two groups with hip pivots. Scope hooks to each rendered instance. Use the Figma prototype for the framing, poses, and timing.

The PNG plates below are the supplied illustration cutouts used in the Figma prototype. Their bounds use the source crop coordinate space. For the app, size the whole SVG by its 500 × 500 viewBox and align the shoes to the Figma ground line.

| Plate | File | X, Y, width, height in 926 × 870 source coordinates |
| --- | --- | --- |
| Torso, head, arms and expression | [mike-body.png](mascot/mike-body.png) | 0, 0, 926, 724 |
| Left leg | [mike-left-leg.png](mascot/mike-left-leg.png) | 278, 670, 163, 200 |
| Right leg | [mike-right-leg.png](mascot/mike-right-leg.png) | 504, 670, 160, 200 |
| Standing pose | [mike-still.png](mascot/mike-still.png) | 0, 0, 926, 870 |

Layer the legs below the torso. Keep the artwork and the stage proportional. The clipped stage is 350 × 276 px on a 390 px screen, with a 214 px-wide mascot at rest. The success stage is 350 × 250 px with a 162 px-wide mascot. On smaller screens, scale the stage and character together. At 320 px and with the keyboard open, all existing controls still need to be reachable.

| Motion | Figma node | Timing |
| --- | --- | --- |
| Walk travel and bob | `87:1693` / `87:1899` | Starts 286 px left of rest, settles at 1.36 s. Vertical bob lands by 1.40 s. |
| Alternate legs and lean | `87:1694–87:1696` / `87:1900–87:1902` | About 150 ms per alternating contact. The body settles at 1.46 s. |
| Save bounce | `87:1800` / `87:2055` | First apex at 140 ms, settled by 580 ms. |
| Paper flecks | `87:1801–87:1806` / `87:2056–87:2061` | Discrete stagger starting at 30 ms, last fleck out by 750 ms. |
| Save confirmation + counter pulse | `87:1991`, `87:2016` | 320 ms entrance and 340 ms counter pulse. |

The Figma motion export describes the source timelines as loops. In the prototype, each animated frame switches to its matching rest frame before the timeline can repeat. In the app, use one iteration per eligible event. The exported clips were sampled at the entrance, midpoint and rest. The sample prototype follows the Lunch path; the existing M1 logic and states cover the other choices and recovery.
