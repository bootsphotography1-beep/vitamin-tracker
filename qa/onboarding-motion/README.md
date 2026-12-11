# Onboarding motion: simulator clips and Figma-vs-sim pairs

Branch `t3/onboarding-motion`, built from HEAD with `npm run bundle:build`, `cap sync ios` and a Debug build for the iPhone 18 Pro simulator (iOS 27, 402 x 874 points). Light unless the name says dark. Clips are H.264 in `.mov`, 602 x 1310, converted to a steady 60 fps. The raw recordings are not kept.

## Clips

| File | Shows |
|---|---|
| `01-buddy-to-glp1-light.mov` | Pick Cap, Continue. The picked buddy's art travels to the GLP-1 art, header and Continue stay put, progress segment 1 fills a step further |
| `02-back-glp1-to-buddy-light.mov` | The Back button mirrors that move at 0.85x |
| `03-glp1-to-welcome-light.mov` | GLP-1 to Welcome: content out, header stays, ring reveal, CTA label becomes Get started |
| `04-welcome-to-add-food-light.mov` | Welcome to Add food: chapter 1 closes, chapter 2 starts in the shared bar |
| `05-activity-to-building-light.mov` | Activity to Building your day to the targets reveal (ring 1 to 100 percent, numbers roll) |
| `06-swipe-back-rubber-band-light.mov` | Swipe back on GLP-1: a short drag follows the finger and springs back, a long or fast one commits Back |
| `07-reduce-motion-light.mov` | Reduce Motion on: every step is the 140 ms fade, no buddy flight, no morph |
| `08-buddy-to-glp1-dark.mov`, `09-activity-to-building-dark.mov` | Dark twins of 01 and 05 |
| `10-review-to-result-to-about-you-light.mov`, `11-day-set-to-account-light.mov` | The remaining chapter changes (2 to 3, 3 to 4) |

The progress fill (420 ms) is visible in 01, 02, 04 and 10.

## Smoothness check

Gaps between recorded frames, measured on the raw recordings. The recorder only writes a frame when the screen changes, so a gap over 34 ms during a transition is a dropped frame. The step transitions in 01 to 06, 10 and 11 ran with no gap over 33 ms. The exceptions: one 43 ms gap on the Cap card press at the start of 01; in 07 the first Reduce Motion fade (77 ms) and the last one (62 ms), each a few frames in a 140 ms fade; and in 09 one 63 ms gap (about 4 frames) near the end of the reveal, not in the Activity to Building transition. The first recordings were taken at a Mac load near 200 and lost about 250 ms mid transition, so they were thrown away and re-recorded at a load under 10.

## Stills and pairs

`sim/` holds simulator stills in light and dark, numbered like the Figma slides (01 buddy to 12 account), plus `04b` food detail and `04c` review, which have no slide. `10-building` is a frame cut from clip 05 or 09. `figma/` holds the exported slide frames (file `qiuJYDqhPFgJT9stRGG80N`, page "Type + onboarding", slides from node `65:2`). `figma-vs-sim-*.png` puts the Figma frame left and the simulator right (`qa/sidebyside.swift`).

The Figma slides 04 to 13 are schematic layouts, so differences in content (meal name, food list, the Back text button on the setup screens against the chevron and buddy chip in the slides) are expected. Slide 13 (connect) is not in the set: the simulator flow goes from Account to Today and shows no Connect screen here.
