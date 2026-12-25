# Easy-to-read dashboards: H Numbers, J Next, K Week (2026-12-24)

Held for after the App Store release. Preview only: a normal build contains none of it, and the default dashboard is unchanged.
No database migration and no backend change.

The rule for this round: easy to read comes before new. Large clear numbers, obvious order, strong contrast in both themes, no tiny labels.

## The designs

| | Today | Trends | Best for | Costs |
|---|---|---|---|---|
| **H Numbers** | One table: eaten, goal, left. Every meal open below it, macros in words | One table, a row opens its chart | Checking every number at a glance | The least visual |
| **J Next** | Calories left, one sentence, then one button for the next meal. "Same as last time" logs it in one tap | One sentence per card, with its chart | Deciding what to eat next | Foods inside a meal are one tap away |
| **K Week** | One number over seven day bars; a bar opens its day. Eaten or Left, remembered. The shipped meal cards below | Seven bars per metric, against the seven before | Seeing the week | Meals start further down; they keep their smaller shipped text |

Update, same day: the switch now offers Bar and Ring, from the next round ([today-card-debate-2026-12-24.md](today-card-debate-2026-12-24.md)). G, H, J and K open by address only, like A to F. Train is unchanged in H, J and K.

## See them

    npm run dev                      # then open http://localhost:5173/?canvas=j at phone width (under 768 px)

`h`, `j`, `k` or `g` picks a design and `off` shows what ships. The dashboards show
the data in that browser, so a fresh browser starts at onboarding with an empty diary. For a built copy:

    npx vite build --mode canvas-preview --outDir <folder>
    npx vite preview --outDir <folder>

With that copy served, `qa/canvas/capture.mts` takes the screenshots, `qa/canvas/boards.mts` lays them side by side and
`qa/canvas/readability.mts` runs the reading checks. Those three use sample data.

## Reading checks

`readability.mts`, both screens of H, J and K, light and dark (12 screens), in Chrome at 390 px:

| Check | Bar to pass | Weakest result |
|---|---|---|
| Smallest text in the new designs | 14 px | 14 px (chart labels); everything else 15 px or more |
| Text contrast | 4.5:1 | 6.6:1 |
| Bars against their background | 3:1 | 3.2:1 |
| Tap targets | 44 px | 44 px |
| Sideways overflow at 390, at 320, and at 390 with text 30% larger | none | none |
| Things moving under Reduce Motion | none | none |
| axe, WCAG 2.2 AA | none | none |

It measures the new parts. The shipped meal cards inside K and the shipped cards at the bottom of Trends keep their own sizes.

## Sources, and what each one gave

Read or seen:

- MyFitnessPal redesign complaints, https://piunikaweb.com/2026/04/24/myfitnesspal-new-update-complaints/ : more taps for basic tasks, diary behind "View All", oversized cards. Taken: meals stay on the page, and macros per meal are written out.
- Google Health critique, https://the5krunner.com/2026/05/28/google-health-design-fitbit-problem/ : walls of words, glance numbers moved behind taps. Taken: one sentence at most.
- Google Health impressions, https://www.androidcentral.com/apps-software/google-health-app-impressions (page came through cut short): focus metrics on top praised, coach text called overwhelming. Taken: same limit on words.
- MacroFactor, https://macrofactor.com/dashboard-revamp/ and https://macrofactor.com/dashboard-customization/ : eaten or remaining in one tap, a week with a day to tap. Taken: K.
- Oura, https://ouraring.com/blog/new-oura-app-experience/ : one highlight a day. Taken: J's single sentence.
- Gentler Streak, https://developer.apple.com/news/?id=3m0ht22s : numbers mean little without words. Taken: "46 g to go", "7 g over".
- Glanceable chart study, https://arxiv.org/html/2403.12343v1 : in older adults, donut 312 ms, bar 485 ms, radial bar 2,211 ms. Taken: straight bars, no radial bars. Donuts read faster still, but Fin had already passed on the dial.
- Progress-to-goal study, https://www.microsoft.com/en-us/research/?p=923346 (abstract only): bars beat text alone. Taken: J and K pair each number with a bar.
- Apple typography and accessibility guidance, https://developer.apple.com/design/human-interface-guidelines/typography.md and https://developer.apple.com/design/human-interface-guidelines/accessibility.md : 17 pt default, 11 pt minimum, contrast limits, never color alone. Taken: 17 px body and a 14 px floor.
- Oğuz B, calorie app, https://squint.to/image/d_xaj88l6txdbd : big number and right-aligned calories taken. Dropped: tiny mono capitals and meals sized by calories.
- Mohammad Ali, habit tracker, https://squint.to/image/d_1a099ebbd88e : labelled week bars taken. Dropped: script font and emoji.
- Marcel, https://squint.to/image/d_a3f55fdd657e : big number over week bars taken. Dropped: gradient, violet and pale grays.
- Adrian Kuleszo, cards, https://x.com/adriankuleszo/status/2106557434726920504 : name left, value right, bar beneath.
- Sonia Tkachuk, https://x.com/sonia_axion/status/2123584148648399175 : the main action one tap away. Taken: J's button.

Looked at and dropped, because pretty lost to readable or there was nothing to use:

- Marí A, fitness cards, https://squint.to/image/d_x09buj5df6mz : droplet grid and gauge need decoding.
- Josh Grazier, workout, https://squint.to/image/d_hmxxuk29imgq : about training, and Train stays as it is this round.
- Cronometer, https://cronometer.com/blog/our-new-look : dense, and the page does not explain its order.
- Apple's new Health app, https://www.apple.com/ie/newsroom/2026/11/redesigned-health-app-expands-language-support/ : the page describes no layout.

Seen only as search results, not opened: https://support.myfitnesspal.com/hc/en-us/articles/39985611667341 and
https://9to5google.com/2025/10/20/oura-app-redesign/ . Mobbin needs a paid plan and Inspicado was offline, so neither was used.

## Before one could ship

1. Fin picks one, or a mix, and says whether Trends follows.
2. Translate its text: the preview is English only.
3. H and J: bring back swipe to delete, drag between meals, stars and food pictures. K has them already.
4. "Edit" on Today still arranges the shipped cards. Decide what it does in the new design.
5. Try it on a real iPhone, with VoiceOver and larger text. So far it has only run in Chrome on Windows.
6. Put the pick into the slots, delete `src/lib/canvasPreview.ts` and the other directions, then rerun the full checks.
7. Fin approves the merge.
