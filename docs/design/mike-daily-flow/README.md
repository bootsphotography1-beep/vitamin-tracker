# Mike · First launch and daily flow

[Editable design board](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=102-2341) · [First-launch prototype](https://www.figma.com/proto/EZYeeAQZ3xFsG8owT7WDih?node-id=102-2343&starting-point-node-id=102%3A2343) · [Verified launch timing preview](launch-preview.mp4)

Use the [revised mascot and page refresh handoff](mascot-refresh.md) for the current launch, mascot and pull behavior.

The board uses Mike’s existing light and dark variables, Inter, vector mascot, food controls, and dock icons. Mobile examples use 390 × 844 px and 20 px gutters. Adapt to 320 px through desktop, including keyboard and safe-area changes. Build in React/Vite and package the same web UI in Capacitor. Numbers and meal names illustrate layout. Real amounts come from the selected diary date.

| Screen | Light node | Dark node |
| --- | --- | --- |
| First launch | `102:2343` | `102:3766` |
| Welcome | `102:2401` | `102:3824` |
| Choose a meal | `102:2469` | `102:3892` |
| Search the meal, portion, review, result | `104:446`, `104:459`, `104:477`, `104:490` | `104:632`, `104:645`, `104:663`, `104:676` |
| Optional profile and Apple Health | `106:2709`, `106:2744` | `106:2755`, `106:2790` |
| Diary and daily nutrient preview | `102:2542` | `102:3965` |
| Empty Diary | `102:3465` | `102:4888` |
| Saved feedback and dismiss button | `102:3173` | `102:4596` |
| Glass dock during drag | `102:3321` | `102:4744` |
| Header walk and pull-to-refresh hop | `102:3593` | `102:5016` |
| Macro ring and bar pages | `102:2686`, `102:2818` | `102:4109`, `102:4241` |
| Food search exact match and empty state | `102:2962`, `102:3071` | `102:4385`, `102:4494` |

## Launch, header, and dock

- Show the centered mint-and-lime M on a true first launch. Fade in Mike’s arms, face, sprout, and legs between 110 and 260 ms. Squash at 290 ms, reach the 34 px jump apex at 460 ms, land at 660 ms, then settle. By 840 ms show the welcome with **Log a meal**, **Personalize nutrition**, and **Do this later**. Use the existing SVG paths. Animate an HTML wrapper for the body jump and keep ground and shadow independent. Keep the committed meal draft and resume decision intact. Skip the intro on routine reopening, saved-draft launch, or Reduce Motion.
- On iOS use the same quiet background and M mark for the static system launch screen. The web app owns the reveal and hop after iOS hands off. The static mark layers are `104:628` in light mode and `104:814` in dark mode. [Editable vector mark](launch-mark.svg)
- Welcome shows Mike settled after the opening jump. Use one short 240 ms forward entrance between onboarding destinations, with 10 px travel and a 2 px overshoot in the reference. Keep the existing first-meal selection, safe draft persistence, form focus, and durable save. The walkthrough remains available from You. Use existing personalization, recoverable error, and resume views. [Existing first-meal motion and recovery design](../mike-motion/README.md) · [Personalization and Apple Health](../mike-personalized-nutrition/README.md)
- Replace the text wordmark with one standing Mike in a stable header. Give him a short, bounded walk across the rail at shell entry or after a settled tab change. Keep his feet aligned to the rail, and use a visible backing in dark mode. Each animation plays once per event and reaches a stable rest. On downward pull at the top of the main scroller, the figure follows the pull and hops once on release above threshold, then lands on the normal baseline. Pull below threshold settles. Mid-page scrolling, form editing, or a horizontal touch should keep normal behavior. Keep the chosen diary day. Use reduced motion to keep the mascot still and switch steps without animated travel.
- Keep one glass dock and one 66–67 px wide selection pill behind its destinations at the 390 px reference. The pill follows a horizontal finger drag and the closest destination updates as the drag crosses it. On release the pill settles into the selected cell over about 240 ms. Taps and keyboard activation still work. Crossing the middle **Add food** action keeps the last real tab selected and must never open search. A deliberate tap opens search. Preserve tab scroll memory, `aria-current`, keyboard safe area, and selected label contrast. Keep the dock and header stationary during content transitions.

## Diary, confirmation, and charts

- Keep days in a row and meals in a row near the Diary title. Immediately below, show a compact **Daily nutrients** card with energy, actual macro grams, and three small progress readings for fiber, iron, and vitamin C. Use the selected date, active reference, observed completeness, and existing below/reached colors. An unknown amount uses a dash and neutral track. Retain **See all** for the full nutrient list and normal log controls.
- A durable save briefly shows **Added to Breakfast** (use the actual meal), **Undo**, and a separate accessible **Dismiss confirmation** button. Dismiss hides the notice and keeps the food. Auto-hide after about 6 seconds. Pause the timeout while hovered or focused and clean up timers on unmount. Treat each save as a new event. A saved receipt can support Undo in its existing result view without recreating a stale banner after relaunch. Skip save feedback on failed writes, prior saves, and Undo.
- Nutrients uses a two-page horizontal chart region of equal height. Default to ring. Put two tappable pagination dots below it, with accessible names for each view. Swipe horizontally to move between pages and let vertical gestures scroll. Use the existing reported macro-energy shares and keep the actual grams and optional suggested grams below. The ring center is empty. Put Protein, Carbs, Fat and their matching shares outside the ring, aligned with each sector. Keep labels inside the viewport and separate at 320 px. Small or zero sectors need a readable fallback position. In bar view use numeric percentages at the right of each bar. Missing or incomplete macro data uses the existing explanation and no fabricated percentages.

## Food search

- Use search terms in any order and normalize case, punctuation, and common lean/fat ratios. `96 lean ground beef`, `ground beef 96% lean`, and `96/4 ground beef` must find exact 96% lean results ahead of nearby ratios. Distinguish raw, cooked, and labels from specific brands. Retain exact source IDs, source units, explicit zeros, and missing nutrient values.
- Start with the exact verified USDA branded records for Signature Farms (`2378255`) and IBP (`2618266`). Broaden common-food coverage with the official SR Legacy files. Preserve existing IDs and values, cap or paginate search output, and keep local sources usable for portion entry, diary relaunch, repeat meals, and offline search. Existing curated picks can stay at the top of a blank query. Give unsupported searches a clear empty state and offer private custom food creation. [SR Legacy release](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip) · [Signature Farms record](https://fdc.nal.usda.gov/food-details/2378255/nutrients) · [IBP record](https://fdc.nal.usda.gov/food-details/2618266/nutrients)
- Representative searches include oats, rolled oats, cooked rice, chicken breast, Greek yogurt, eggs, bananas, strawberries, broccoli, black beans, and raw or cooked ground beef at different lean percentages. The public Cronometer and MyFitnessPal docs informed query flexibility, display of results by food and source, and the meal or portion decision before logging. Use Mike’s own designs and USDA data. [Cronometer food search](https://support.cronometer.com/hc/en-us/articles/360018193011-Add-a-Food) · [MyFitnessPal logging guide](https://support.myfitnesspal.com/hc/en-us/articles/360032274592-How-to-log-food-to-your-diary)
