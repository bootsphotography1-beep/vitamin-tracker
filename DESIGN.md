# Design System — Mike (Bone Mono)

Owner-approved 2026-12-09 (Figma `gcmqaEj9wzhZ5Ljkc4GnqV`, page "Mono Sleek · colour variants", board "A2 · Bone Mono"). Bone Mono replaces the N1 "Stone & Tide" palette. The layout language is **Mono Sleek**: flat graphite surfaces with a 1px rule, one bright "hero" colour for the calorie card, active tab, Log button, user chat bubble and send, and a soft clay accent. No glass gradients, no green or teal glow, no violet or lavender.

## 1. Visual World & Palette — Bone Mono

**How it is switched on:** `data-skin="bone-mono"` on `<html>` (`index.html`). Every Bone Mono rule is scoped to that attribute, so it outranks the legacy Stone & Tide tokens in `src/styles/app.css` regardless of load order. Removing the attribute restores the old palette.

| File | Owns |
|---|---|
| `src/styles/bone-mono/tokens.css` | Palette (dark + light), motion tokens, `.bm-reveal` / `.bm-pop` |
| `src/styles/bone-mono/chrome.css` | Tab bar, Log button, Trends/Sleep surfaces, screen-title type |
| `src/styles/bone-mono/today.css` | Today: week strip, calorie hero, macro rings, score card, food rows |
| `src/styles/bone-mono/mike.css` | Mike chat: bubbles, taste chips, recipe cards, composer |
| `src/styles/bone-mono/onboarding.css` | First run, nutrition setup, journey moment, founding paywall |

**Dark is the reference.** Light mode inverts the hero to charcoal on bone paper.

### Surface, Ink & Rule Tokens
| Token | Dark | Light | Usage |
|---|---|---|---|
| `--mike-canvas` | `#12100E` | `#F4EFE7` | App ground (warm charcoal / bone paper) |
| `--mike-surface` | `#1B1815` | `#FFFCF7` | Cards, rows, sheets (`1px solid var(--mike-rule)`) |
| `--mike-sunken` | `#161411` | `#ECE5DA` | Inset wells, quiet pills |
| `--mike-track` | `#2A2622` | `#E6DED2` | Ring and gauge tracks |
| `--mike-chip` | `#24201C` | `#EFE8DD` | Macro chips, secondary pill buttons |
| `--mike-ink` | `#F3EEE7` | `#1C1712` | Primary ink |
| `--mike-ink-2` | `#A69E94` | `#5E554B` | Secondary labels |
| `--mike-ink-3` | `#857D74` | `#6B6258` | Tertiary labels (AA on canvas) |
| `--mike-rule` | `#2E2A25` | `#E3DACD` | 1px hairline on every surface |

### Hero, Accent & Macro Tokens (STRICT BAN: zero violet / lavender)
| Token | Dark | Light | Usage |
|---|---|---|---|
| `--mike-hero` (= `--mike-cta`) | `#EFE7DA` bone | `#1C1712` charcoal | Calorie hero card, active tab pill, Log button, user bubble, send, primary CTA |
| `--mike-hero-ink` (= `--mike-on-cta`) | `#1C1712` | `#F3EEE7` | Ink on the hero |
| `--mike-hero-sub` | `#6A6055` | `#B9AFA3` | Secondary text on the hero |
| `--mike-accent` | `#E8A87C` clay | `#A4572C` | Micronutrient coverage, kickers, logged-day dots, Like state |
| `--mike-accent-text` | `#E8A87C` | `#9A5228` | Accessible accent text |
| `--mike-accent-soft` | `#33241A` | `#F5E6DA` | Nutrient badges, liked pill |
| `--mike-protein` | `#93AEE3` | `#3D5FC0` | Protein |
| `--mike-carbs` | `#E3B062` | `#9C640B` | Carbohydrates |
| `--mike-fat` | `#E2876F` | `#B8503B` | Fat |
| `--mike-aura` | `rgba(90,59,36,.45)` | `rgba(214,178,140,.28)` | The single warm glow (top-left) on Today, Trends, onboarding |
| `--mike-validation` | `#F2B8B5` | `#B3261E` | Errors and destructive actions (unchanged) |

Retired under Bone Mono: the glass sheens (`--bento-sheen`, `--cb-sheen`, `--sa-sheen` are `none`), the green/teal bento and chart glows, and glass card fills (cards are flat surface + rule). The mascot keeps its own navy/mint limb colours.

### Legacy CSS Aliases
The Stone & Tide aliases in `src/styles/app.css` (`--mike-coral*`, `--mike-success`, `--mike-teal`, `--mike-quiet`, `--mike-glass`, …) still resolve through the core tokens, so under Bone Mono they pick up the Bone Mono values automatically.

## 2. Typography & Browser Surface Polish

- **Family:** Inter for all UI. Screen titles (Today, Charts, Mike and sub-pages) are Inter Semi Bold 32 with -2% tracking under Bone Mono (`bone-mono/chrome.css`). The Newsreader serif is kept only for editorial hero lines: the welcome headline, the empty Mike prompt ("What’s on your plate?") and the paywall headline.
- **Scale:** Page Title `30px / 700 / -0.03em` (`text-wrap: balance`), Section Heading `18px / 600 / -0.015em`, Body `15–16px / 400 / 1.45` (`text-wrap: pretty`), Metadata/Labels `13px / 500`, Tabular numerals (`font-variant-numeric: tabular-nums`) on ALL calories, grams, milligrams, and percentages.
- **No kickers/eyebrows** above headings that already name themselves.
- **Themed surfaces:** `::selection` in soft Tide tint (`var(--mike-selection)` / `var(--mike-accent-soft)`), `caret-color: var(--mike-accent)`, `accent-color: var(--mike-accent)`, `text-underline-offset: 3px`.

## 3. Component & Layout Discipline

- **One card family:** `border-radius: 16px`, `1px solid var(--mike-rule)`, flat crisp elevation (no double-nested cards, no ghost border+heavy-shadow clashes).
- **One button family:** `48px` min-height (`>= 44pt` touch floor), `border-radius: 14px`. Desktop web uses the pointer-aware sizes in §5.3; this section stays the phone and touch reference.
  - Primary: Stone ink CTA fill (`var(--mike-cta)`), high-contrast `var(--mike-on-cta)` ink.
  - Secondary: Sunken fill (`var(--mike-sunken)`, aliased as `--mike-quiet`), primary ink (`var(--mike-ink)`).
  - Disabled: Sunken fill (`var(--mike-sunken)`), hairline border (`var(--mike-rule)`), secondary ink (`var(--mike-ink-2)`) — unmistakably distinct from live primaries.
  - Destructive text/button: Validation crimson (`var(--mike-validation)`).
- **Streamlined Diary:**
  - Top Daily Summary Console (Hevy × MacroFactor × Cronometer): bold tabular kcal + proportional 3-macro bar (Protein / Carbs / Fat) + 6-micronutrient progress strip (Fiber, Iron, Vitamin C, Calcium, Magnesium, Vitamin D) with exact `%` / target text.
  - Compact empty meal slots (one clean 52px grouped row with `+`), full expanded rows for meals with logged foods.
  - No `"Swipe left or right to switch tabs"` web-wrapper caption; no redundant meal-prompt card cluttering the Diary.
- **Bespoke Complete-M Mascot:**
  - Hero/Result surfaces use studio-illustrated `src/assets/mike-mascot-hero.png` (complete capital M colored across the three macronutrients — Protein, Carbs, Fat; round glasses; botanical sprout; lit-up glowing legs; micronutrient orbital pips) paired with smooth CSS leg-illumination pulse and gentle float.
  - Header uses a minimal, crisp Complete-M vector emblem (`<= 7` shapes) with lit-leg animation on save/hop.
- **The active workout** reads edge to edge, like a lifting log: no cards and no boxed cells (`src/components/train/logger.css`).
  - Header: minimize, workout name, Finish, then Duration, Volume and Sets in tabular numbers. The floating rest bar is the only countdown.
  - Each exercise: thumbnail and name with its `...` menu, one quiet line with the rest timer and Notes, then the table `Set | Previous | kg | Reps | ✓`. Every row shares `--set-cols`.
  - Rest is set per exercise. One set gets its own from its set sheet, and the line then reads as a range (`1:30–2:00`).
  - A completed set washes its whole row green from the check, 320 ms on the S-curve. Numbers are plain text until typed in, 48 px rows, 44 px targets.
  - The plates or pin line shows only while there is a weight to load.
  - Fin approved the familiar set layout in [Train 314:8140](https://www.figma.com/design/qiuJYDqhPFgJT9stRGG80N/Mike?node-id=314-8140) on 2026-12-15. The stable columns let lifters compare the previous set while entering this one.

## 4. Motion

- Fast Operate-mode curve: `160–220ms cubic-bezier(.2, .8, .2, 1)`.
- **Bone Mono motion** (from the owner's Marked "Animations" saves; tokens in `bone-mono/tokens.css`; every one is off under Reduce Motion):
  - *Stretch to label* (tab bar): the hero pill's leading edge travels first (440 ms, `cubic-bezier(.22,1,.36,1)`), the trailing edge follows 90 ms later, and the new label blurs in.
  - *Details settle* (`.bm-reveal`): blur 8→0, y 8→0, scale .985→1, 420 ms, 50 ms stagger. Today sections, recipe cards, taste chips, onboarding steps.
  - *Rolling numbers* (`RollingNumber`): odometer digits, 520 ms, 30 ms per-digit stagger. Calories, macros, onboarding target.
  - *Reaction pop* (`.bm-pop`): 380 ms overshoot `cubic-bezier(.34,1.56,.64,1)` on Like / Not for me; Not for me then collapses the card with a blur.
  - *Controls that react* (onboarding): press .97, selection fill sweeps from the tap point (240 ms), checkmarks draw (220 ms).
  - *Card dark→light* (onboarding plan card): morphs into the inverted hero card on confirm (360 ms).
  - *Prompt lift* (Mike): the sent bubble rises out of the composer (300 ms).
- Tactile press: `scale(0.985)` on active buttons/rows (`90ms`).
- Welcome hero enters once cleanly; lit-leg aura pulses gently (`3.2s`) and rests calmly under `prefers-reduced-motion: reduce`.

## 5. Desktop and tablet

### Layout and navigation

| Width | Layout |
|---|---|
| Below 768 px | Phone shell |
| 768–1023 px | 64 px icon rail, main column and a context drawer up to 360 px wide |
| 1024 px and up | 216 px rail, main column and a context panel |

At the 1440 px reference width, the shell uses 24 px gutters and gaps. Today, Add food, nutrient detail and Mike use the S preset (216 px rail, 760 px main, 368 px context). Trends and You use the W preset (216 px rail, 840 px main, 288 px context). The main column contracts at narrower desktop widths. The tablet and desktop layouts share a screen tree so drafts and scroll survive a resize across 1024 px.

The rail highlights the parent destination while a detail view is open. Its Add food button uses the primary CTA style. On tablet, icon labels stay available to assistive technology. The context drawer returns focus to its trigger when it closes.

### Diary and Add food

- At fine-pointer widths, meal rows are 40 px tall and circular icon buttons are 32 px. Coarse-pointer rows and standard controls are at least 48 px, with at least 44 px for compact icon targets. Empty meal slots keep their 52 px treatment.
- Keep row actions visible from the keyboard and pointer. Delete offers Undo. The table footer lists Totals, Goal and Remaining. The context panel carries the day's nutrition summary with an Eaten/Left control.
- Add food places results beside portion controls. Show what the portion adds and how it affects the selected day. Barcode and photo use file pickers on desktop. When the dialog closes, return focus to the control that opened it.

| Key | Action |
|---|---|
| A | Open Add food |
| / | Focus food search |
| ↑ / ↓ | Move between rows or results |
| Enter | Open the selected row or confirm a portion |
| Esc | Close the active dialog or drawer |
| E | Edit the focused food |
| D | Copy the focused food |
| Delete | Remove the focused food with Undo |

Use a 2 px Tide focus outline with 2 px offset. Hover may use the sunken surface. Disable decorative motion when reduced motion is requested.

### Shared icons and charts

- Use the shared Icon component for controls and status glyphs. Its 24-unit paths use a 1.75 px stroke, rounded caps and joins, and inherited ink. Use sizes 16, 20 or 24; primary row actions use a circular sunken button.
- The `filled` Icon variant is allowed only for the streak flame (the active streak state in TrackingStreaks). No other icon is filled; a state is shown with outline, colour or label.
- Desktop Trends uses 7d, 30d and 90d for the grouped nutrient table. The shared TrendChart uses 1W, 1M, 3M, 6M, 1Y and All where its own range control is shown. Disable ranges that exceed the stored history and explain why.
- Trend charts use tabular Average and Difference statistics, a 2 px Tide trend, a faint raw series and a range band where meaningful. Nutrient targets use a dashed line. Use right-side values, sparse date labels and a visible legend. The chart supports a crosshair on pointer, touch and keyboard, and exposes its values in an accessible table.
- The optional Insights & data card uses neutral ink for the 3-, 7-, 14- and 30-day changes. Keep unknown amounts as `—` and leave gaps in the lines. Respect reduced motion for the 400 ms draw-in.

Web diary copy says “Stored in this browser only” for guests and account holders during M1. Display an approximate storage size on You. Ask Mike reports when its network service is unreachable.

See the [web implementation plan](docs/plans/web-version-plan.md) and [design synthesis](docs/research/web-version/synthesis.md).
