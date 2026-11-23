# Design System — Mike (Crisp Clinical Daylight × Signature Coral)

Synthesized from **Impeccable** (Operate Mode + iOS HIG + Craft Floor) and **design-taste-frontend** (anti-slop strict system discipline, zero violet/lavender, real product UI & studio artwork).

## 1. Visual World & Palette

**Mode:** Operate (primary app screens: Diary, Nutrients, Search, Portion, Estimator, You) with restrained Expressive moments on Welcome & Meal Saved celebration.

### Surface & Ink Tokens
| Role | Light (Clinical Daylight) | Dark (OLED Slate) | Usage |
|---|---|---|---|
| `--mike-canvas` | `#F6F6F4` | `#0C0E10` | App ground |
| `--mike-surface` | `#FFFFFF` | `#16191D` | Grouped cards, rows, sheets (`1px solid var(--mike-rule)`) |
| `--mike-quiet` | `#EFEFEA` | `#20242A` | Secondary buttons, inactive segmented controls, tracks |
| `--mike-rule` | `#E3E2DC` | `#292E36` | Crisp `1px` hairlines & dividers |
| `--mike-text` | `#121716` | `#F3F5F4` | Primary ink (≥ 14:1 on surface) |
| `--mike-text-2` | `#525C58` | `#9CA6A2` | Secondary labels & metadata (≥ 6.1:1 on surface) |

### Signature Brand & Semantic Accents (STRICT BAN: zero violet / lavender)
| Role | Light | Dark | Usage |
|---|---|---|---|
| `--mike-coral` (`--mike-brand`) | `#D94632` | `#FF6F59` | Signature primary CTA fill, active tab highlight, camera/scan accent, Fat macro |
| `--mike-coral-ink` | `#FFFFFF` | `#120705` | Ink on coral buttons (4.75:1 light, 7.1:1 dark) |
| `--mike-coral-soft` | `#FFF1EE` | `#2B1815` | Active pill tint, subtle coral badges |
| `--mike-emerald` (`--mike-success`) | `#14805A` | `#38D194` | Micronutrient sufficiency, reached bars, verified USDA tags |
| `--mike-teal` | `#0E7C86` | `#3CC8D6` | Protein macro color |
| `--mike-amber` | `#C97A16` | `#F5AE45` | Carbohydrates macro color |
| `--mike-accent` (destructive) | `#B91C1C` | `#F87171` | Remove / Discard destructive triggers & validation errors |

## 2. Typography & Browser Surface Polish

- **Family:** Single native-iOS sans stack (`-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", system-ui, sans-serif`) for clean MacroFactor/Hevy scanability.
- **Scale:** Page Title `30px / 700 / -0.03em` (`text-wrap: balance`), Section Heading `18px / 600 / -0.015em`, Body `15–16px / 400 / 1.45` (`text-wrap: pretty`), Metadata/Labels `13px / 500`, Tabular numerals (`font-variant-numeric: tabular-nums`) on ALL calories, grams, milligrams, and percentages.
- **No kickers/eyebrows** above headings that already name themselves.
- **Themed surfaces:** `::selection` in soft coral tint, `caret-color: var(--mike-coral)`, `accent-color: var(--mike-coral)`, `text-underline-offset: 3px`.

## 3. Component & Layout Discipline

- **One card family:** `border-radius: 16px`, `1px solid var(--mike-rule)`, flat crisp elevation (no double-nested cards, no ghost border+heavy-shadow clashes).
- **One button family:** `48px` min-height (`>= 44pt` touch floor), `border-radius: 14px`.
  - Primary: Signature Coral fill (`var(--mike-coral)`), high-contrast ink.
  - Secondary: Quiet fill (`var(--mike-quiet)`), primary ink.
  - Disabled: Muted fill (`var(--mike-quiet)`), hairline border, secondary ink — unmistakably distinct from live primaries.
  - Destructive text/button: Deep Crimson (`var(--mike-accent)`).
- **Streamlined Diary:**
  - Top Daily Summary Console (Hevy × MacroFactor × Cronometer): bold tabular kcal + proportional 3-macro bar (Teal / Amber / Coral) + 6-micronutrient progress strip (Fiber, Iron, Vitamin C, Calcium, Magnesium, Vitamin D) with exact `%` / target text.
  - Compact empty meal slots (one clean 52px grouped row with `+`), full expanded rows for meals with logged foods.
  - No `"Swipe left or right to switch tabs"` web-wrapper caption; no redundant meal-prompt card cluttering the Diary.
- **Bespoke Complete-M Mascot:**
  - Hero/Result surfaces use studio-illustrated `src/assets/mike-mascot-hero.png` (complete capital M in Protein teal, Carbs amber, Fat coral; round glasses; botanical sprout; lit-up glowing legs; micronutrient orbital pips) paired with smooth CSS leg-illumination pulse and gentle float.
  - Header uses a minimal, crisp Complete-M vector emblem (`<= 7` shapes) with lit-leg animation on save/hop.

## 4. Motion

- Fast Operate-mode curve: `160–220ms cubic-bezier(.2, .8, .2, 1)`.
- Tactile press: `scale(0.985)` on active buttons/rows (`90ms`).
- Welcome hero enters once cleanly; lit-leg aura pulses gently (`3.2s`) and rests calmly under `prefers-reduced-motion: reduce`.
