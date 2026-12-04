# Design System — Mike (Stone & Tide)

Synthesized from **Impeccable** (Operate Mode + iOS HIG + Craft Floor) and **design-taste-frontend** (anti-slop strict system discipline, zero violet/lavender, real product UI & studio artwork).

## 1. Visual World & Palette — Stone & Tide

**Mode:** Operate (primary app screens: Diary, Nutrients, Search, Portion, Estimator, You) with restrained Expressive moments on Welcome & Meal Saved celebration.

The canonical **Stone & Tide** palette is defined in `src/styles/app.css` §0 (light defaults on `:root`; dark overrides on `@media (prefers-color-scheme: dark) :root:not([data-theme="light"])` and `:root[data-theme="dark"]`).

### Surface, Ink & Rule Tokens
| Token | Light | Dark | Usage |
|---|---|---|---|
| `--mike-canvas` | `#F4F5F6` | `#0E1012` | App ground |
| `--mike-surface` | `#FFFFFF` | `#171A1D` | Grouped cards, rows, sheets (`1px solid var(--mike-rule)`) |
| `--mike-sunken` | `#ECEEF0` | `#121518` | Secondary fills, inactive segmented controls, inset wells |
| `--mike-track` | `#ECEEF0` | `#25292D` | Progress & gauge tracks |
| `--mike-ink` | `#111417` | `#F1F3F4` | Primary ink |
| `--mike-ink-2` | `#565D63` | `#9AA2A8` | Secondary labels & metadata |
| `--mike-ink-3` | `#666D73` | `#7C848B` | Tertiary labels, captions, muted placeholders |
| `--mike-rule` | `#E2E5E8` | `#2A2F34` | Crisp `1px` hairlines & dividers |

### CTA, Tide Accent & Macro Tokens (STRICT BAN: zero violet / lavender)
| Token | Light | Dark | Usage |
|---|---|---|---|
| `--mike-cta` | `#111417` | `#F1F3F4` | Primary CTA fill |
| `--mike-on-cta` | `#FFFFFF` | `#111417` | High-contrast ink on primary CTA |
| `--mike-accent` | `#0A6C74` | `#5CC6CC` | Tide accent (active focus, micronutrient sufficiency, verified tags) |
| `--mike-accent-text` | `#0A6C74` | `#5CC6CC` | Accessible Tide accent text |
| `--mike-accent-soft` | `#E3F1F2` | `#12292B` | Soft Tide tint (active pills, selection highlight, subtle badges) |
| `--mike-protein` | `#4169D8` | `#7FA6F0` | Protein macro color |
| `--mike-protein-soft` | `#E7ECFA` | `#1B2740` | Protein macro soft tint |
| `--mike-carbs` | `#B8780E` | `#E9A75A` | Carbohydrates macro color |
| `--mike-carbs-soft` | `#FBF1DF` | `#3B2D18` | Carbohydrates macro soft tint |
| `--mike-fat` | `#CF5F5F` | `#F28A9C` | Fat macro color |
| `--mike-fat-soft` | `#FBE9E9` | `#3A2226` | Fat macro soft tint |
| `--mike-validation` | `#B3261E` | `#F2B8B5` | Validation errors & destructive alerts |
| `--mike-validation-bg` | `#FCEEEE` | `#3A1F1E` | Validation error surface tint |

### Legacy CSS Aliases
Legacy `--mike-coral*`, `--mike-success`, and `--mike-teal` custom properties in `src/styles/app.css` are compatibility aliases resolving to the Stone & Tide tokens (not a separate coral palette):
- `--mike-coral` → `var(--mike-ink)` (and `var(--mike-cta)` under `html[data-mike-theme]`), `--mike-coral-cta` → `var(--mike-cta)`, `--mike-coral-ink` → `var(--mike-on-cta)`, `--mike-coral-soft` → `var(--mike-sunken)` (and `var(--mike-accent-soft)` under `html[data-mike-theme]`), `--mike-coral-border` → `var(--mike-rule)`, `--mike-coral-lip` → `transparent`.
- `--mike-success`, `--mike-emerald`, and `--mike-teal` → `var(--mike-accent)`.
- `--mike-quiet` → `var(--mike-sunken)`, `--mike-glass` → `var(--mike-surface)`, `--mike-text` → `var(--mike-ink)`, `--mike-text-2` → `var(--mike-ink-2)`.
- `--mike-amber` / `--mike-amber-soft` → `var(--mike-carbs)` / `var(--mike-carbs-soft)`; `--mike-rose` / `--mike-rose-soft` → `var(--mike-fat)` / `var(--mike-fat-soft)`.

## 2. Typography & Browser Surface Polish

- **Family:** Single native-iOS sans stack (`-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif`) for clean MacroFactor/Hevy scanability.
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

## 4. Motion

- Fast Operate-mode curve: `160–220ms cubic-bezier(.2, .8, .2, 1)`.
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
