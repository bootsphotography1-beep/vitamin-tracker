# Onboarding transitions: motion handoff for the Codex thread

Branch `t3/mike-v7-build`. Source spec: `/Users/fin/Desktop/mike-designs/type-onboarding/spec.md` (section B). Claude did the Figma, the Satoshi swap, the type tokens, the unified progress bar and the static layout changes. **No new transition animation is written.** This file is everything needed to write it. Every timing below is labelled **repo** (read from the code), **source** (a number a reference states) or **proposed** (a starting point to tune on a device).

Hard rules: no all caps, never italic, numbers in SF Pro with tabular figures (never Satoshi), sentence case, Inter for body and buttons, no new animation library, health answers never go to analytics, no TestFlight upload, do not touch v1.0, no PR.

## 1. What is already built (do not redo)

| Done | Where |
|---|---|
| Satoshi (Fontshare, unmodified WOFF2 + the ITF Free Font License v2.0) replaces Newsreader everywhere. The `@font-face` is named "Mike Display" and skips the digits with `unicode-range: U+0000-002F, U+003A-10FFFF` | `src/assets/fonts/`, `src/styles/v7/type.css` |
| Named type scale tokens `--type-display`, `-title`, `-heading`, `-subheading`, `-chip`, `-body`, `-body-s`, `-caption`, `-button`, `-num-s`, `-num-l`, plus `--font-display` (every old `var(--font-display, "Newsreader" ...)` now resolves to it) | `src/styles/v7/type.css` |
| Spacing per Raksha: header to title 32, title to subline 8, subline to cards 24 | `type.css` (intro rules) |
| One 4-part progress bar (chapters You, First meal, Your day, Keep it), static `scaleX`, no transition | `src/components/onboarding/OnboardingProgress.tsx`, `src/styles/onboarding-progress.css`; used by `V7Intro`, `TargetsProgress` (chapter 3), `FirstMealFlow` (chapter 2, replay), `NutritionSetup` (chapter 3, replay) |
| `V7Intro`: fixed header (back, identity, progress) outside the scroll area, a 44 pt Back button on the second step, a static swipe back (right swipe over 90 px, mostly horizontal, goes back; no follow, no animation) | `src/components/v7/V7Intro.tsx`, `src/styles/v7/intro.css` |
| No all caps and no italics left in any stylesheet (six `text-transform: uppercase`, four `font-style: italic`) | `tests/type-and-onboarding.test.ts` pins it |
| Mike MCP landing pages no longer load Google-hosted Newsreader; system sans instead | `services/mike-mcp/src/ui/html.ts`, `public/index.html` |

Not done on purpose (yours): every transition motion, the fill motion, the shared buddy move, the swipe follow, the intro scope in `transitionOnboarding.ts`.

Known gaps: the progress bar is not yet in the header of the other first-meal screens (Welcome, Add food, Result, Account, Connect). They keep their own headers, so the bar still has to be mounted there (section 9). The Figma slides 04 to 13 are schematic layouts for type and motion, not pixel copies of those screens.

## 2. Figma (file `qiuJYDqhPFgJT9stRGG80N`, page "Type + onboarding")

Open a node with `https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=<id with : replaced by ->`. Frames are 402 x 874.

| What | Node |
|---|---|
| Type scale, light / dark | `63:2` / `63:43` |
| Before and after of every serif spot | `63:84` |
| Slides, light: 01 buddy, 02 GLP-1, 03 welcome, 04 add food, 05 result, 06 about you, 07 height and weight | `65:2`, `65:127`, `65:219`, `65:274`, `65:336`, `65:399`, `65:462` |
| Slides, light: 08 goal, 09 activity, 10 building, 11 day set, 12 account, 13 connect | `66:610`, `66:671`, `66:728`, `66:779`, `66:848`, `66:906` |
| Slides, dark: 01 to 07 | `65:585`, `65:710`, `65:802`, `65:857`, `65:919`, `65:982`, `65:1045` |
| Slides, dark: 08 to 13 | `66:962`, `66:1023`, `66:1080`, `66:1131`, `66:1200`, `66:1258` |
| Storyboards T1 buddy to GLP-1, T2 GLP-1 to Welcome, T3 Activity to Building, T4 Targets to Today | `69:970`, `69:1050`, `69:1121`, `69:1196` |
| T5 Back, T6 Reduce Motion, T7 swipe back | `69:1281`, `69:1361`, `69:1438` |
| Components `Onb/ProgressSegment`, `Onb/Cta` | `69:1537`, `69:1562` |

Titles in the frames are Satoshi 600 drawn as outlines from Fontshare's own file (Figma has no Satoshi), staged on the page as `ST/<name>` at x -1500. Digits in them (the "1" of GLP-1, the "28") are Satoshi in Figma but SF in code, by design.

Side-by-sides (Figma vs simulator, light and dark): `qa/type-onboarding/figma-vs-sim-*.png`; sources in `figma/` and `sim/`.

## 3. Approach: View Transitions, one stage, fixed chrome, shared buddy

Build on the engine that is already there (`src/components/firstmeal/transitionOnboarding.ts`, `src/styles/onboarding-motion.css`). No library (Motion would add 24 to 38 KB gzip and a second system). Three layers:

1. **Fixed chrome** never moves: the header (back, identity, progress) and the Continue button. Give them their own `view-transition-name` (`onb-header`, `onb-cta`) so the browser carries them across screens, so `V7Intro` and the first-meal flow can share them without sharing a React tree. In `V7Intro` the header is already outside the scroll area; the Continue button is already in `.v7-intro-foot`.
2. **Step content** crossfades with a short directional offset: the existing `onb-step` engine, now also wrapping `V7Intro`.
3. **Shared element: the buddy.** The picked buddy's art moves from its card (step 1) to the 120 px art on the GLP-1 step. The identity pill's "Mike" mark crossfades to the buddy's chip (avatar + name). Back reverses it.

### V7Intro scope (the hard cut to fix)

- Add scope `intro` to `transitionOnboarding.ts` with `HOST_SELECTOR.intro = ".v7-intro-step"`.
- In `V7Intro.tsx` wrap the title, subline and cards in `<div className="v7-intro-step">` inside `.v7-intro-scroll`; the header (`.v7-intro-top`) and `.v7-intro-foot` stay outside it.
- Wrap `setStep` (forward and `back`) and `finish` in `transitionOnboarding(dir, update, "intro")`. Use `flushSync` for this scope (its steps never wait on a chunk), as `setup` does.
- The swipe back already calls `back()`; route it through `transitionOnboarding("back", ...)`.

## 4. Per-slide choreography (first-run happy path)

Common rule on every row: header and CTA fixed, step content exits and enters as the engine does, children stagger 40 ms per layer (max 4).

| # | Screen (component) | Exits | Enters (stagger) | Morphs and shared |
|---|---|---|---|---|
| 1 | Choose your buddy (`V7Intro` buddy) | n/a (first screen: cards rise in) | title 0, subline +40, cards +80, +120, +160 | Picking a card: art lifts 1.04; the Mike mark crossfades to avatar and name (`--bm-ease-pop` 380 ms, repo token) |
| 1 to 2 | Buddy to GLP-1 | title, subline, cards | title 0, subline +40, Yes and No +80 | Selected card art travels to the 120 px art bottom right (`onb-buddy` on both). Progress segment 1 fills a step further. Back appears. Figma T1 `69:970` |
| 2 | GLP-1 (`V7Intro` glp1) | n/a | follow-up opens (existing grid-rows height) | Choosing Yes opens the "how often" block, no step change. **No answer is sent to analytics** |
| 2 to 3 | GLP-1 to Welcome | content out, header stays | ring reveal (its own `welcome-nutrient-ring` timing) | CTA label crossfades Continue to Get started (140 ms). Same white or black background, no flash. Figma T2 `69:1050` |
| 3 to 4 | Welcome to Add food | ring and headline out | search pill and food list +40 | chapter 1 closes, chapter 2 starts |
| 4 to 5 | Add food to Meal result | list out | result ring in, kcal rolls (SF tabular odometer, `--bm-dur-roll` 520 ms, repo) | the add-food mini ring grows into the result ring (`onb-ring`) |
| 5 to 6 | Result to About you | result out | age wheel, gender switch +40 each | chapter 2 closes, chapter 3 starts |
| 6 to 7 to 9 to 10 | About you, Height and weight, Goal, Activity (`NutritionSetup`) | host out (`setup` scope, existing) | controls +40 | big readout slot stays; digits roll, label crossfades |
| 10 to 11 to 12 | Activity to Building to Your day, set | form out | ring fills 2.4 s (repo), then target rows stagger | the building ring is the ring on the reveal screen (`onb-ring`). Figma T3 `69:1121` |
| 12 to 13 | Targets to Account | out | title, form +40 | chapter 4 starts |
| 13 to 14 to Today | Account, Connect, Today | out | n/a | the Today score ring is the same named element; the greeting rises in Satoshi (fade and rise 8 px, proposed). Figma T4 `69:1196` |

## 5. Timings, easing, springs

| Part | Value | Label |
|---|---|---|
| Old step out | 260 ms `cubic-bezier(.4,0,1,1)`, x 0 to -0.7 x `--onb-x`, scale .97 | repo, keep |
| New step in | 420 ms `cubic-bezier(.22,1,.36,1)`, x `--onb-x` to 0, opacity 0 to 1 | repo, keep |
| `--onb-x` | 14 px (exit about -10 px). Try 20 px in the simulation only | repo, proposed test |
| Blur on the intro scope | none (WKWebView draws a filtered `::view-transition-new` offset; the code documents it). Keep blur elsewhere | proposed |
| Stagger | 40 ms per layer, max 4 | repo 40 to 50 ms |
| Progress segment fill | `scaleX` 420 ms, same curve as step in, started together. Segments are `.onb-fill` (28 x 4, origin left) | proposed |
| Buddy shared move | v7 dropdown spring, response .35 / damping .85, as a CSS `linear()` easing over about 480 ms (Safari 17.2 and later); `cubic-bezier(.22,1,.36,1)` where `linear()` is missing | proposed |
| Selection and press | scale .955 in 70 ms, spring out 260 ms `cubic-bezier(.34,1.56,.64,1)` | repo |
| Springs as SwiftUI | selection .30 / .80, dropdown .35 / .85 (v7 build prompt section 9). As Motion numbers 439 / 33.5 and 322 / 30.5 | source, converted |
| Back | the same values, x sign flipped, every duration x 0.85 | proposed |
| Interrupt | a second tap commits the first, then plays the plain fade | repo |

No reference publishes values for the buddy morph or the progress fill: both are tuned in the Figma code layer or on a device before they are fixed.

## 6. Shared-element mapping

- `view-transition-name: onb-buddy` on **the selected card's art** (step 1) and on **the 120 px art** (step 2) only. Names must be unique per state; the hidden light or dark twin has `display: none`, so it does not take part. Same art at both ends (`BuddyCard` art, `.v7-intro-buddy img`).
- Identity: the Mike mark (`.v7-mike-mark`) crossfades to the buddy chip (`.v7-buddy-chip`); the avatar pops in (`--bm-ease-pop`, 380 ms).
- `onb-ring` on the add-food mini ring and the result ring; on the building ring and the reveal ring; and on the Today score ring.
- `onb-header` and `onb-cta` on the fixed chrome.

## 7. Fallbacks and Reduce Motion

- Feature-detect `document.startViewTransition` (the engine does, with `CSS.supports` too). Same-document View Transitions are in Safari on iOS 18.0 and later; `types` in 18.2; `view-transition-name: match-element` in 18.4. iOS 16 and 17 get the plain 140 ms fade, never a hard cut. Check Mike's iOS split before raising the floor.
- Keep the guard that holds the animations until two frames have painted (`startMotionAfterFirstPaint`): WKWebView takes 50 to 300 ms to paint the first transition frame.
- Keep the pointer-down guard that forwards a tap during the motion.
- **Reduce Motion** (system setting or `data-motion="still"`): the plain 140 ms fade (`onb-host-fade`, opacity .35 to 1), nothing else. `view-transition-name` is set on chrome and the buddy only when motion is allowed, so they cannot morph. The progress fill snaps with a 120 ms opacity change. No pop, no roll, no swipe follow (a swipe just commits on release). Haptics stay. Figma T6 `69:1361`.
- Do not animate `width`, `top` or `filter` on live elements. Progress segments are `scaleX`.

## 8. Swipe back and Back

- **Back button** is the main path. 44 pt, on the GLP-1 step of `V7Intro` (built). It plays the forward motion mirrored (Figma T5 `69:1281`).
- **Swipe back** is built statically (right swipe over 90 px from anywhere on the GLP-1 step, vertical scroll wins). To add the optional rubber band (Figma T7 `69:1438`, Fin's decision 5): lock the direction after 8 px; the live step follows the finger with `transform` and opacity 1 to 0.7; release past 35 percent of the width or 600 px/s commits through `transitionOnboarding("back", ...)`, otherwise it springs back. View Transitions cannot follow a finger and only one step tree is mounted, so the previous step does not peek in. True scrubbing with a peeking neighbour needs Motion `drag` (+38 KB, lazy). No forward swipe: Continue is gated by validation and per-step analytics.

## 9. Files and hooks to touch

- `src/components/firstmeal/transitionOnboarding.ts` (435 lines): add scope `intro`, `HOST_SELECTOR.intro`, the named groups (`onb-header`, `onb-cta`, `onb-buddy`, `onb-ring`), the direction `back` mirroring at 0.85x.
- `src/styles/onboarding-motion.css` (288 lines): the `::view-transition-*` rules for the new names; the intro scope without blur; the fill rule for `.onb-fill`.
- `src/components/v7/V7Intro.tsx` and `src/styles/v7/intro.css`: add `.v7-intro-step`, wrap `setStep`, `finish` and `back`.
- `src/components/onboarding/OnboardingProgress.tsx` and `src/styles/onboarding-progress.css`: add the 420 ms fill transition and the Reduce Motion snap.
- Mount `OnboardingProgress` in the fixed header of the remaining first-meal screens (`FirstMealWelcome`, `FirstMealAddFood`, `FirstMealResult`, `SigninScreen` onboarding, `FirstMealConnectAgent`), chapter map: Welcome 1, Add food and Result 2, Account and Connect 4. The existing replay bars (`fm-progress`, `ns-progress`) already use the component.
- `src/components/v7/BuddyCard.tsx`, `BuddyAvatar.tsx`, `MikePillMark.tsx`, `buddies.ts`: the shared buddy art.
- Hooks: `useReducedMotion` (`src/components/motion/useReducedMotion.ts`), `haptic` (`src/lib/haptics.ts`), the existing `useOnboardingSound`.
- Tests: `tests/type-and-onboarding.test.ts` (extend with the transition names), `tests/onboarding-progress-bar.test.tsx` (the `.ns-progress-fill` node stays mounted across Next and Back; the CSS regexes for `transition: none` under still motion).

## 10. Budgets and checks

New JS under 3 KB gzip; no new dependency. One WOFF2 (42,588 B) replaces two Newsreader files. Only transform and opacity animate, at most 12 animated elements per transition, at most 3 full-screen composited layers. No frame over 16.7 ms on an iPhone 12 or newer; at most 2 over on an iPhone SE (2nd gen) in a 600 ms transition. The next step is committed in the tap's own frame; the first painted frame lands within 50 ms. Durations stay time-based in Low Power Mode. Measure on a device with Safari Web Inspector timelines for buddy to GLP-1, GLP-1 to welcome and activity to building. Figma-vs-sim images and a short recording of the three go to `qa/type-onboarding/`.
