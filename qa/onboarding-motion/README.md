# Onboarding motion: simulator clips and Figma-vs-sim pairs

Branch `t3/onboarding-motion`, built from the working tree with `npm run bundle:build`, `cap sync ios` and a Debug build for the iPhone 18 Pro simulator (iOS 27, 402 x 874 points). Light unless the name says dark. Clips are H.264 in `.mov`, 602 x 1310, a steady 60 fps. The raw recordings are not kept. The bundle was built with a placeholder `VITE_AGENT_MCP_URL` (not committed) so the Connect step exists in the build.

## Clips

| File | Shows |
|---|---|
| `01-buddy-to-glp1-light.mov` | Continue on the buddy step. 350 ms lead-in, then the picked buddy's art flies from its card to the GLP-1 art over about 400 ms (shared element, 420 ms), header and Continue stay put, progress segment 1 fills further |
| `02-back-glp1-to-buddy-light.mov` | The Back button mirrors that move at 0.85x |
| `03-glp1-to-welcome-light.mov` | GLP-1 to Welcome: content out, header stays, ring reveal, CTA becomes Get started |
| `04-welcome-to-add-food-light.mov` | Welcome to Add food: chapter 1 closes, chapter 2 starts in the shared bar |
| `05-activity-to-building-light.mov` | Activity to Building your day to the targets reveal (ring 1 to 100 percent, numbers roll) |
| `06-swipe-back-rubber-band-light.mov` | Swipe back on GLP-1: a short drag follows the finger and springs back, a long or fast one commits Back |
| `07-reduce-motion-light.mov` | Reduce Motion on: every step is the 140 ms fade, no buddy flight, no morph |
| `08-buddy-to-glp1-dark.mov`, `09-activity-to-building-dark.mov` | Dark twins of 01 and 05 |
| `10-review-to-result-light.mov` | Save dinner to the result ring (shared ring), with the chosen buddy's face in the middle |
| `11-result-to-about-you-light.mov` | Result to About you: chapter 2 closes, chapter 3 starts |
| `12-back-through-setup-light.mov` | Back, Back, Continue, Continue through the setup steps (later chapters): chevron Back mirrors the forward motion |
| `13-day-set-to-account-light.mov` | Day set to Create your account: chapter 3 closes, chapter 4 starts |

The progress fill (420 ms) is visible in 01, 02, 04, 11, 12 and 13.

## Smoothness check

Frame gaps measured on the raw recordings inside each cut window. The recorder writes a frame only when the screen changes, so a gap over 33 ms during motion is a dropped frame. No clip has a gap over 33 ms inside its window; the Reduce Motion fade in 07 has one gap of exactly 33 ms (one dropped frame in a 140 ms fade). Earlier takes with gaps (a 35 ms gap in Welcome to Add food, a 47 ms gap in Review to Result, a 45 ms gap in a second Back) were thrown away and re-recorded. Recorded at a Mac load under 12.

## Stills and pairs

`sim/` holds simulator stills in light and dark, numbered like the Figma slides: 01 buddy, 02 GLP-1, 03 welcome, 04 add food, 05 result, 06 about you, 07 height and weight, 08 goal, 09 activity, 10 building (cut from the clips at the settled 100 percent), 11 day set, 12 account, 13 connect. `04c` is the review screen and has no slide. `05b` (Sprig, dark) and `05c` (Ringo, light) show that the result ring follows the chosen buddy. `figma/` holds the exported slide frames (file `qiuJYDqhPFgJT9stRGG80N`, page "Type + onboarding", slides from node `65:2`). `figma-vs-sim-*.png` puts the Figma frame left and the simulator right (`qa/sidebyside.swift`).

Slide 13 (Connect) is a WebKit render of the real `FirstMealConnectAgent` with the app's own stylesheets, not a simulator shot: the step is offered only to signed-in Premium accounts, so the simulator cannot reach it without a real account.

## Where the build differs from Figma on purpose

The slides are schematic layouts for type and motion. These differences are deliberate:

- The old black Mike figure no longer appears anywhere in onboarding. The result ring, the meal picker, the Apple Health panel, the activity speech bubble and the setup step intros show the chosen buddy's face in full colour (Cap if none is chosen yet). The splash is a separate surface and was not touched.
- Result: Figma shows a title and a macro row; the build keeps the shared-ring result (ring, kcal, "It lit 18 of 28", family chips). The title and kcal figure follow the data: the meal name follows the clock (the stills were taken late in the evening, which offers Snack, so they switch it to Dinner) and the kcal is whatever was added (540 with chicken, rice and avocado against Figma's 532).
- Add food keeps "Save for later" at the left of the header: it is a real action (it defers the draft), not a Back.
- Welcome and Result have no chevron: there is no earlier step to return to (Welcome is entered from the intro's last step, Result follows a saved meal and offers Undo meal).
- The goal cards keep the two-family gradients in light mode; in dark mode they are neutral dark cards as in Figma.
- Continue sits under the content on the setup steps instead of pinned to the bottom of the screen as in the slides.
- Create your account keeps Apple and Google first (an earlier product decision), then email; Figma shows the email form first.
- On Activity the red Apple Health message comes from the unsigned simulator build.
