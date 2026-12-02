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
- **One button family:** `48px` min-height (`>= 44pt` touch floor), `border-radius: 14px`.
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
