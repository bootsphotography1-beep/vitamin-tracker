# Mascot v1: motion handoff for the Codex thread

> Superseded in part by run 7 (`qa/mascot-motion/README.md`): the buddy no longer roams. Sections 4 (perches), the walk, hop, dodge, peek, held and drop rows of 5, and the keep-out geometry no longer apply. The buddy is a face anchored in the scroll content that changes expression and pulses in place.

Status: Claude finished the design and logic side of run 16. **The buddy does not move yet.** This file is everything needed to write the motion. Branch `t3/mike-v7-build`. Source spec: `/Users/fin/Desktop/mike-designs/mascot/mascot-spec.md` (section numbers below point into it). Every timing and spring below is **proposed** by the spec: tune on a device.

Hard rules, repeated because they decide ties: no all caps, no italics, numbers in system sans with tabular figures, health data never reaches analytics, no dosing advice, never the banned low-intake word (a test scans `src/components/mascot/`), no sad or worried faces, never take anything away, nothing blocks the UI. No TestFlight upload, do not touch v1.0, no PR.

## 1. What is already built (do not redo)

| Done | Where |
|---|---|
| Layered rig, all poses, all faces, 13 accessories, sticker badges | `src/components/mascot/renderers/svg/rigSvg.ts`, `accessories.ts` |
| `BuddyRenderer` interface | `src/components/mascot/renderers/types.ts` |
| **Static** renderer (draws pose, face, equipped items; every motion method is an empty seam) | `renderers/svg/SvgRenderer.ts` |
| Fixed, see-through layer, z-index 10 (tab pill and + are 11), pointer-events none, buddy at the home perch, 44 x 44 hit area present but off | `src/components/mascot/MascotLayer.tsx`, `src/styles/mascot.css`, mounted in `src/App.tsx` just before the Add food sheet and the dock footer (`PhoneShell` in AppShell.tsx is unused) |
| Keep-outs, cards and platforms measured from the live DOM, debounced, never per frame | `mascot/mascotWorld.ts` (`useMascotWorld()`, `refreshWorld()`), `mascot/measure.ts`, `mascot/platforms.ts` |
| Today header slot is an empty soft perch (`[data-mascot-home]`, class `mk-home-perch`) while the buddy is shown | `DiaryScreen.tsx` |
| Reward gates, ladders, caps, ledger, days-logged with grace, analytics allowlist, upper limits, copy | `evaluateCompletion.ts`, `catalog.ts`, `rewardLedger.ts`, `loggingDays.ts`, `mascotAnalytics.ts`, `src/lib/upperLimits.ts`, `copy.ts`, `earnCoverage.ts` |
| Today publishes the ring's own score and gates to the layer | `mascot/mascotDay.ts`, publisher effect in `DiaryScreen.tsx` |
| Settings switches (Show buddy on Today, Buddy reactions, Buddy haptics) | `components/v7/BuddyPicker.tsx` (More, Buddy) |
| Tests | `tests/mascot-rewards.test.ts`, `mascot-platforms.test.ts`, `mascot-renderer.test.ts` |

Decisions from Fin's lead (all built in): full score is whatever the score engine counts (`covered === total`, 28 today); the ring stays on the right; **no Macros celebration, rewards are micronutrients only** (so 18 stickers, not 22); supplements count at most 50% toward earning; the header home slot stays an empty soft perch while the buddy is away and the buddy returns there.

## 2. Figma (file `qiuJYDqhPFgJT9stRGG80N`, page "Mascot v1")

Open any node with `https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/?node-id=<id with : replaced by ->`.

| What | Node |
|---|---|
| Components: Buddy/Rig Cap, Sprig, Ringo (11 poses x light/dark) | `52:687`, `52:1414`, `52:2141` |
| Components: Face kit | `52:2477` |
| Components: Accessory (13), Sticker (18 earned + locked), Shadow, Bubble, Toast, Edge handle | `53:83`, `53:405`, `53:411`, `53:424`, `53:503`, `53:508` |
| W1 keep-out map, W2 platform map, W10 hit areas and z-order | `54:2`, `54:189`, `54:220` |
| W3 walk and hop, W4 finger and dodge, W5 scroll and peek, W6 sheet, W7 food saved, W8 tier 2, W9 tier 3 | `55:2`, `55:223`, `55:367`, `55:546`, `55:692`, `55:799`, `55:1024` |
| Today, dark: 00 home, 01 walking, 02 perched, 03 peek, 04 small, 05 group, 06 full, 07 upper limit | `58:1908`, `56:2`, `56:137`, `56:272`, `56:407`, `56:543`, `56:680`, `56:818` |
| Today, light: same order | `58:2107`, `56:953`, `56:1088`, `56:1223`, `56:1358`, `56:1494`, `56:1631`, `56:1769` |
| Earned items screen: dark, light | `57:1560`, `57:1817` |
| Settings, Buddy: dark, light | `57:1755`, `57:2012` |

Frames are 402 x 874 (iPhone 17 simulator size). The frames were made from simulator shots, so a frame's `y` is the web layout's `y` plus about 61 (the status bar and island). The buddy art in frames is the Cap rig at scale 0.55 (walking) or 0.77 (celebrating); the home buddy is 0.626 (art box 67 px).

## 3. Renderer interface (the contract)

```ts
// src/components/mascot/renderers/types.ts
type Locomotion = "idle" | "walk" | "hop" | "sit" | "peek" | "held" | "sleep";
type Reaction = "tap" | "giggle" | "dizzy" | "nod" | "cheer" | "bloom" | "sweep" | "wave" | "yawn" | "trick" | "glance";
interface BuddyRenderer {
  setBuddy(id: "cap" | "sprig" | "ringo", theme: "light" | "dark"): void;
  setLocomotion(kind: Locomotion, speed?: number): void;
  setFacing(dir: -1 | 1): void;               // lean 6 degrees, pupils
  look(x: number, y: number): void;           // -1..1
  play(reaction: Reaction): Promise<void>;
  setSettled(on: boolean): void;
  equip(slots: { head?: string; face?: string; neck?: string; hand?: string }): void;
  setReducedMotion(on: boolean): void;
  destroy(): void;
}
```

The controller owns **where** the buddy is and what it does. The renderer owns **how its body moves**. Keep that split: Rive can replace `SvgRenderer` later without touching the controller. Fill in the empty methods in `SvgRenderer.ts` and add a controller (`useMascotController.ts`) next to `MascotLayer.tsx`.

Rig layer ids you can animate (all inside one inline `<svg>`, grid 107.1): `#halo`, `#buddy` (wraps everything), `#leg-l/#leg-r` (sit and held only), `#foot-l/#foot-r`, `#arm-l/#arm-r`, `#body` (`#body-top/#body-bottom` on Cap, `#body-fruit #stem #sprout-l #sprout-r` on Sprig, `#track #arc-vitamin #arc-mineral #arc-electrolyte` on Ringo), `#cheeks`, `#eyes`, `#mouth`, `#props`, `#anchors`. Poses are swapped by redrawing (`render()`); animate **transform and opacity only** on these groups, with `transform-box: fill-box` and the pivots in section 6. Colours are CSS variables `--mk-*` with hex fallbacks.

## 4. Perch coordinates (measured on the current build)

Source: `qa/mascot-v1/measure.mjs` -> `measure-dark.json`, `measure-light.json`, `measure-dark-scrolled.json` (+ PNGs). WebKit, 402 x 874, seeded day, "Get started" dismissed. Web `y` below; add about 61 for the simulator or Figma. `feet` is the buddy's feet line, `x` is the walkable range for the buddy's centre. The solver is `platforms.ts` (44 pt clear height above the feet, 48 pt width, 6 pt margin, 36 x 40 pt footprint).

| Perch | Feet y (web / sim) | Centre x range | Notes |
|---|---|---|---|
| P0 home (header slot) | 114 / 175 | 38 | The empty soft perch. Always valid. Reserved 40 x 40, so the greeting never shifts. |
| Week strip top band | 122 / 183 | 320 to 358 | Right of the date. |
| P2 calories card top band | 356 to 386 / 417 to 447 | 250 to 309 | Beside the "Calories" label, left of the ring. Best celebration perch. |
| P3 Meals row | 575 / 636 | 101 to 217 | The empty middle of "Meals ... 974 kcal", resting on the first meal card. |
| P1 ring perch | none | n/a | **Blocked on this layout**: the title chip and the ring fill the card top. Celebrations hop to P2 instead. |
| P5 floor | none | n/a | Content runs under the tab pill. Only valid on a short day. |
| P6 edge peek | y = 62% of height, x = 402 | right edge | 18 pt visible. Not a standing place. `world.edgePeek`. |

Scrolled by 400: only P3 (feet y 175 web) and home move with the content, so most of the time the buddy is at the peek edge or home. That is intended (spec 6.3).

Chrome the buddy must never cover: tab pill (web `x 26, y 792, w 230, h 66`), + button (`312, 793, 64, 64`), the 96 pt reserved band at the bottom right, the status bar and island inset, every `button, a, [role=button], [role=tab], input, [data-mascot-keepout]`, and every text and number rect. `mascotWorld.ts` already returns all of these as `keepouts`.

## 5. State machine (spec section 5)

Layers run in parallel: **Locomotion**, **Face** (blink and look, always running), **Reaction** (one-shots on top), **Prop** (sparkles, zzz, halo). Priority, high to low: sheet or keyboard open and scroll; `celebrate.full`; `celebrate.group`; `headsup`; `held`/`drop`; `dodge`; `react.food`; `react.micro`; taps; idle and walk.

| State | Enter | Exit | Duration | Notes |
|---|---|---|---|---|
| `hidden` | Settings off, or flicked away | Settings on, or edge handle (same day) | n/a | No layer mounted. A flick hides until the next day (`ledger.settings.hiddenUntilDayKey`). |
| `away` | sheet or keyboard opens, scroll starts, app backgrounded | sheet closed + 400 ms, scroll settled, app active | slide 220 ms | No pointer events. No timers. |
| `home` | launch, return | first walk after 3 to 12 s | n/a | On P0. |
| `idle.still` | director | director | 4 to 9 s | Breathe: scale 1 to 1.02, 3.2 s loop, ease-in-out. Blink: 140 ms every 3 to 6 s. |
| `idle.look` | director | timer | 1.8 to 2.6 s | Pupils drift toward a card or the ring. |
| `idle.stretch` / `idle.yawn` | director; yawn only after 90 s of no touch | timer | 1.2 s / 1.6 s | Use `mouth=yawn`. |
| `idle.sit` | on a perch | director | 6 to 14 s | `pose=sit`, legs swing. |
| `idle.trick` | director, only unlocked tricks (`ledger.tricks`), max once per 3 min | timer | 1.4 to 2.4 s | Spin, juggle, backflip. |
| `walk` | director picks a waypoint | arrival or interrupt | 48 pt/s, 8 to 220 pt per leg | Alternate `walk-a` / `walk-b` every 420 ms (0.84 s per two steps); body bob 2 pt, roll +-4 deg. |
| `hop` | platform change, dodge, drop | landing | 380 ms | Peak 24 pt (max 90 pt up, 120 pt across). Up ease-out; down spring 0.30 / 0.62; squash 0.9 y / 1.1 x for 120 ms on landing (`pose=hop-land`). |
| `dodge` | a finger lands within 80 pt of the body, not on it | landed | 260 ms, spring 0.24 / 0.7 | Hop to the nearest valid platform at least 120 pt away. The touch still reaches the UI. No haptic. |
| `peek` | first scroll movement over 8 pt | scroll settled 250 ms + 400 ms | slide 220 ms | Right edge, about 62% down, 18 pt visible. Return: rebuild platforms (`refreshWorld()`), then walk or hop to the nearest valid perch. Fast fling: no animation, straight to the peek. |
| `held` | long press 450 ms | release | n/a | Scale 1.08 in 180 ms (spring 0.25 / 0.75), `pose=held`, follows the finger 24 pt above it. `medium` haptic. |
| `drop` | release from `held` | landing | 320 ms, spring 0.30 / 0.6 | Nearest valid perch; stays where released if that point is valid. `light` haptic. |
| `react.tap1` | single tap | timer | 420 ms, spring 0.28 / 0.55 | Squash to 0.88 y / 1.1 x, hop 10 pt, smile. Cap 0.26 / 0.50, Sprig 0.34 / 0.65, Ringo 0.28 / 0.70. `light` haptic. |
| `react.tap2` | 3 taps within 1.2 s | timer | 1.6 s | Giggle: shoulder shake, eyes `blink`, `light` haptic on the 3rd. |
| `react.dizzy` | 6 taps within 4 s | timer | 2.0 s | Wobble, then `react.quiet` for 10 s (tiny nod only, no haptic). `selection` haptic. |
| `react.micro` (tier 1) | a micronutrient newly covered (`newlyCovered()`) | timer | 900 ms, spring 0.30 / 0.7 | Glance at the ring and a 4 pt nod. At most one per 20 s; several at once collapse into one. No haptic, no toast, no item. |
| `react.food` | a food saved and Today shown | timer | 1.4 s | Nod and thumbs-up (`pose=wave`). **No haptic** (the save already fired `success`). Walk toward the meal only if a platform is within 120 pt. |
| `celebrate.group` (tier 2) | `useMascotPlan()` returns `kind: "group"` | tap skips | 2.4 s | Section 6. |
| `celebrate.full` (tier 3) | `kind: "full"` | any touch skips to `settled` in 200 ms | 3.4 s | Section 6. |
| `nod` | `kind: "nod"` (complete but calories above 115%) | timer | 900 ms | Quiet nod, bubble "Micronutrients covered today.", no moment, no item. |
| `settled` | after tier 3, or the ring re-crosses full later the same day | midnight | persistent | `renderer.setSettled(true)`: content smile and a faint halo. No replay. |
| `headsup` | `plan.headsUp` has nutrients | timer, tap | 2.4 s | Neutral face, calm bubble `headsUpLine(label)`, link to the detail. **No haptic.** Once per nutrient per day (the ledger records it on commit). |
| `sleep.drowse` | 21:30 to 22:30, or 3 min of no touch after 21:30 | 22:30 | n/a | Half-closed eyes (`eyes=half`), slow breathe, at home. |
| `sleep.deep` | 22:30 to 05:30 | touch or 05:30 | n/a | `pose=sleep` (zzz, one every 2.4 s, rise 14 pt, fade). Tap = `wake`: stretch 1.0 s. |
| `reduced` | Reduce Motion on (`useReducedMotion()`, re-read live) | off | n/a | See section 7. |

Idle director (weighted, every 6 to 14 s): `still` 40%, `look` 20%, `sit` (on a perch) 12%, `walk` 18%, `stretch` 5%, `trick` 5% (if unlocked). Skip walk within 3 s of any screen change and while the user touched the screen in the last 2 s. Never two walks in a row without a 4 s rest. Waypoint weights: near the last touched meal card 30%, the ring 20%, home 20%, a random valid perch 30%. Between platforms, hop (max 120 pt across, 90 pt up); if none is reachable, transit through an edge (220 ms out, 260 ms in). Things transform, they never teleport.

## 6. Motion detail

**Pivots (set `transform-box: fill-box` and `transform-origin`):** arms at the shoulder (outer top of the arm group); feet at their centre; body squash about the feet line (`50% 100%`); Sprig leaves at their base (`#sprout-l` origin `100% 100%`, `#sprout-r` origin `0% 100%`); Ringo arcs about the ring centre (53.55, 54.89).

**Frame rate:** walk and hops run at display rate (compositor transforms on the wrapper); the face and prop layers can step at about 30 fps. Idle micro-loops are CSS keyframes (no JavaScript between director picks). Spring = SwiftUI `response` seconds and `dampingFraction`; generate a CSS `linear()` easing from it (cubic-bezier cannot overshoot twice). Position changes use WAAPI `transform: translate3d()` on the wrapper (`.mk-buddy`) only.

**Tier 2 group moment, 2.4 s** (once per group per day, 3 a day at most, 90 s apart; two groups at once merge into one "Vitamins and minerals" moment; `commitMoment` after it has played):
1. 0 to 300 ms anticipation: look at the ring, crouch (y 0.92).
2. 300 to 800 ms: hop to P2 (or in place), arms up; peak at about 650 ms: **`success` haptic**.
3. 800 to 1800 ms: the buddy's signature in the group colour (`--mk-vit`, `--mk-min`, `--mk-ele`): Cap a white sheen band sweeping across the capsule; Sprig leaves unfurl and a small blossom shows about 1.2 s; Ringo's three arcs sweep. The group's ring segment pulses opacity 100, 60, 100%.
4. 1500 ms: glass toast under the buddy: sticker + `groupLine(buddy, groups)`. If an item was awarded, a second line `itemLine(name, buddyName)`. Auto-dismiss after 4 s; tap opens the earned items screen. Toast in 240 ms spring 0.35 / 0.85, out 200 ms ease-in.
5. 1800 to 2400 ms: settle to idle or sit.
Sparkles: at most 12, in the group colours, near the buddy. No full-screen confetti.

**Tier 3 full score, 3.4 s** (once per day):
1. 0 to 400 ms: anticipation, and a 0 to 10% neutral scrim over content for 2.4 s (pointer-events none).
2. 400 to 1000 ms: hop 28 pt, then a smaller second hop; peak about 700 ms: **exactly one `success` haptic**.
3. 1000 to 2600 ms: the buddy itself changes: Cap sheen and a gold halo (`#halo`), Sprig full bloom, Ringo arcs sweep to full and spin once. The ring pulses once.
4. 1500 ms: toast `fullLine[buddy]` plus the item line if earned.
5. 2600 to 3400 ms: `setSettled(true)`.
Skip: any touch jumps to `settled` in 200 ms (an **observing** listener, not a full-screen catcher; the touch still reaches the UI). A celebration waits until the Add food sheet has fully closed + 350 ms and Today is shown. Full beats Group.

**Other timings:** edge slide (peek, away) 220 ms ease-out `cubic-bezier(.22,1,.36,1)`, in 260 ms; equip pop 280 ms spring 0.30 / 0.65 + `selection` haptic; zzz 2.4 s per z.

**Haptics:** `src/lib/haptics.ts` (`light`, `medium`, `selection`, `success`, `warning`). At most one per 250 ms. None when backgrounded. Respect `ledger.settings.haptics` and the existing global switch. No haptic on footsteps. No `warning` haptic for the upper-limit heads-up.

**Bubbles:** neutral glass pill (`Buddy/Bubble`, Figma `53:424`), 13 pt system sans, max 2 lines, about 36 chars a line. At most 1 per 45 s and 8 a day. Never within 2 s of a sheet. Off entirely when `ledger.settings.reactions` is false (the buddy then stays still and quiet). Greeting once per launch if not sleeping; "Welcome back" after a 3 day break.

## 7. Reduce Motion (spec 5.4)

No roaming: the buddy stays at **home**, idle is **blink only**. No hops, squashes or travel. Reactions become a pose change with a 200 ms cross-fade (normal, cheer, normal), scaled at most 1.0 to 1.04. Tier 2 and 3: `pose=cheer`, a 300 ms colour glow on the ring segment, the toast fades in; no particles, no peek slides, no ring spin; the haptic stays. Sleep is the static closed-eye pose. Edge peeks and sheet exits are plain fades. Re-read `useReducedMotion()` live and call `renderer.setReducedMotion()`.

## 8. Interaction rules (spec section 7)

1. The layer stays `pointer-events: none`. Enable `pointer-events: auto` on `.mk-hit` (44 x 44, centred on the body) only while the buddy is tappable; off while away, peeking, hidden, deep asleep (tappable to wake) or celebrating (except `headsup`).
2. Chrome wins: the layer is below the tab pill, + and sheets, so those taps never reach the buddy.
3. Finger approach: a passive capture-phase `pointerdown` listener on `window` (it must not consume the event). Within 80 pt of the body but not on it triggers `dodge`.
4. A touch that moves over 6 pt is a scroll, never a tap. Never set `touch-action: none` on the buddy while idle.
5. Sheets, dialogs, keyboard, route change: `away` **before** the sheet's own animation starts (220 ms slide); return 400 ms after it has fully closed. `MascotLayer` currently unmounts when `state.search.open || portion || customOpen || quickLog.open`; replace that with the slide.
6. Hide: Settings toggle (done) and flick to a screen edge (hides until the next day, `updateSettings({ hiddenUntilDayKey })`, a small edge handle brings it back, `trackMascot("mascot_hidden", { via: "swipe" })`). VoiceOver custom actions: "Hide buddy", "Open earned items".
7. Accessibility: one VoiceOver element, "Cap, your buddy. Double tap to say hi." (currently `role="img"` with the name only; make it a button once taps exist). Bubbles use a polite live region and are announced once. Hidden from the accessibility tree while away.
8. Pause everything when the document is hidden, the app is backgrounded (`@capacitor/app` `appStateChange`), a sheet is open, or Today is not the visible tab. No timers while hidden, away or reduced. In Low Power Mode (if the shell exposes it) turn off roaming, keep blink.

Budgets: idle under 1% main-thread CPU, no dropped frames above 2% over 10 s, the controller under 1 ms per frame, layout reads one batch per scroll end, resize or content change (already in `mascotWorld.ts`), only `transform` and `opacity` animate, SVG under 60 nodes and 20 KB per buddy (tested), `will-change: transform` only while moving.

## 9. Reward wiring (already written; call it from the controller)

```ts
const plan = useMascotPlan();                      // read-only; never marks anything played
// ... play the moment for plan.kind ("none" | "nod" | "group" | "full") ...
const { awards, collectionComplete } = commitMoment(plan, day, useLoggingDays());   // records it, once
commitLoggingItems(dayKey, useLoggingDays());      // quiet days-logged items after a save or on launch
```

`commitMoment` enforces: once per group and per full day, the 90 s gap and 3 group moments a day (in `evaluateDay`), the calorie nod above 115%, the upper-limit pause (clean groups still play), the supplement cap (earning only), one item a day and four a week, one item per 10 minutes, past days and the sample diary never earn. It sends only `mascot_reward_earned` with `reward_kind` and a catalog `reward_id`. Do **not** add any event that says a celebration played or a goal was reached (a test pins the allowlist). Equipped items: `updateLedger(l => equipItem(l, id, slot))`, then `renderer.equip(ledger.equipped)`.

Tier 1: keep the previous covered set in the controller and call `newlyCovered(before, day.score)`.

## 10. Files and hooks to touch

- `src/components/mascot/renderers/svg/SvgRenderer.ts`: implement `setLocomotion` (walk cycle), `setFacing`, `look`, `play`, `setSettled` halo, blink, breathe. Keep `setReducedMotion`.
- New `src/components/mascot/useMascotController.ts` (state machine, director, rAF only while moving) and wire it in `MascotLayer.tsx`. Add `Bubble.tsx` and `RewardToast.tsx` (Figma `53:424`, `53:503`) in the same folder.
- `src/components/mascot/mascotWorld.ts`: read `useMascotWorld()` / `getWorld()`; call `refreshWorld()` after a sheet closes and at scroll end.
- `src/App.tsx`: already mounts `<MascotLayer />` (`PhoneShell` in AppShell.tsx is unused). `src/styles/mascot.css`: layer and hit area.
- `src/lib/haptics.ts`, `src/components/motion/useReducedMotion.ts`, `src/state/AppStateContext` (sheet flags, `state.view`).
- The earned items screen (Figma `57:1560`, `57:1817`): not built. Reachable from More, Buddy and from a toast tap. Use `useLedger()`, `COSMETICS`, `cosmeticName`, `ladderHint`, `allStickerIds`. The third tab is the chat tab today, so the spec's "Cap tab" is a pushed page, not a tab. New items show a small neutral dot, never a count (`ledger.unseen`).
- Retire or fold `src/components/motion/MikeMascot.tsx` and `useMascotMood.ts` only after checking nothing else imports them.

## 11. Acceptance (all in simulator, light and dark, then save to `qa/mascot-v1/`)

- Over 30 s of simulated roaming at iPhone SE (375), 15 Pro (393) and Pro Max (430) widths the buddy never covers the + button, the tab pill or any keep-out (extend `tests/mascot-platforms.test.ts` into a Playwright run).
- Taps on UI near the buddy reach the UI. Reduce Motion emulation produces no translation.
- Frame checks against the budgets in section 8 on a device (Safari Web Inspector timelines, Xcode energy gauge).
- Figma-vs-sim side-by-sides for frames 01 to 07, a short recording of the walk and of the full-score moment, saved as `qa/mascot-v1/figma-vs-sim-*.png` and `qa/mascot-v1/*.mov`.
- `npx tsc --noEmit` clean; `npx vitest run` green (two known load-flaky suites, `mike-chat` and `onboarding-connect-agent`, pass when run alone).

## 12. Known gaps and notes

- Supplement entries carry no flag, so a food counts as a supplement by name (`earnCoverage.ts`, one heuristic in one place). The 50% cap itself is a pure function with tests.
- Upper limits did not exist in the repo. `src/lib/upperLimits.ts` adds adult ULs for 14 nutrients and deliberately leaves out vitamin A, vitamin E, niacin, folate and magnesium (their ULs cover one form only). **These values are proposed and need a reviewer's confirmation.**
- The ring denominator is whatever `buildMicronutrientScore` returns (28). Fin's lead said to ignore the mock's "14 of 22".
- `Macros` stickers were removed from Figma and code; the Figma earned screen shows 4 of 18.
- With "Show buddy on Today" off, Today shows the old buddy picture tile in the header; with it on, the tile is the empty perch.
