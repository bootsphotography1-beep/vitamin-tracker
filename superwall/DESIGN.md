# Design system — Mike's Stone & Tide (Superwall surfaces)

Agents read this before building any paywall and keep it and `design/tokens.css` in sync: a
change to the brand changes both. Every paywall's `theme.css` imports `design/tokens.css` and
`design/base.css`, and shared components live in `components/`, imported as `@/components/<Name>`.

## Brand

Mike's Stone & Tide, flattened for the paywall register: stone surfaces, one quiet Tide accent,
a near-black ink CTA. Flat and crisp — no shadows, no gradients for decoration (the mascot's own
green gradient is artwork, not chrome). The paywall reads like a well-set native sheet, not an ad.
Zero violet/lavender anywhere.

## Colour

All values live in `design/tokens.css`. Light on `:root`; dark overrides on `:root.dark` only —
the SDK stamps `dark` on `<html>`, so never write an `@media (prefers-color-scheme: dark)` block.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--color-bg` | `#F4F5F6` | `#0E1012` | Page ground |
| `--color-surface` | `#FFFFFF` | `#171A1D` | Cards, panels, secondary buttons |
| `--color-sunken` | `#ECEEF0` | `#121518` | Inset wells, hover fill |
| `--color-fg` | `#111417` | `#F1F3F4` | Primary ink |
| `--color-fg-secondary` | `#565D63` | `#9AA2A8` | Body copy |
| `--color-fg-tertiary` | `#666D73` | `#7C848B` | Captions, links, close glyph |
| `--color-border` | `#E2E5E8` | `#2A2F34` | 1px hairlines |
| `--color-border-strong` | `rgba(17,20,23,0.16)` | `rgba(241,243,244,0.18)` | Emphasised edges |
| `--color-accent` | `#0A6C74` | `#5CC6CC` | Tide accent — selection, focus, ticks |
| `--color-accent-soft` | `#E3F1F2` | `#12292B` | Soft Tide tint for pills/badges |
| `--color-cta` | `#111417` | `#F1F3F4` | Primary CTA fill |
| `--color-on-cta` | `#FFFFFF` | `#111417` | Ink on the CTA |
| `--color-close-bg` | `rgba(17,20,23,0.06)` | `rgba(255,255,255,0.07)` | The close disc fill |
| `--color-validation` | `#B3261E` | `#F2B8B5` | Error copy |
| `--color-validation-bg` | `#FCEEEE` | `#3A1F1E` | Error surface tint |

## Type

- Native SF / system stack only (`--font-sans`: `-apple-system, BlinkMacSystemFont, "SF Pro
  Display", "SF Pro Text", system-ui, sans-serif`). No web fonts, no `@import` — text renders
  instantly and matches the host OS.
- Sizes: `--text-2xs` 12px, `--text-xs` 13px (captions, links, notices), `--text-sm` 15px (body),
  `--text-base` 16px, `--text-cta` 17px (buttons), `--text-lg` 18px (h2), `--text-2xl`
  `clamp(26px, 6.8vw, 30px)` (h1, fluid).
- Weights 400/500/600/700 (`--weight-*`). h1 is 700 with `-0.03em`; section headings 600 with
  `-0.015em`; body 400 with `1.45` leading.
- Every number (price, percentage, count) gets `.tabular` (`font-variant-numeric: tabular-nums`).

## Spacing and corners

- Steps `--space-1`…`--space-8` (4, 8, 12, 16, 20, 24, 32px). One step per relationship; the
  parent's gap owns it.
- `--radius-cta` 14px on buttons; `--radius-card` 16px on cards/panels; `--radius-full` only for
  circles (the close disc).
- Touch targets at least 44px; the primary button is 52px tall, full width.

## Components

- `Button` (`components/Button.tsx`, `.button` in `design/base.css`): `variant="primary"` fills
  with the Stone CTA (`--color-cta` / `--color-on-cta`), used once per page; the default secondary
  is a bordered surface fill.
- `.link`: a quiet 44px text action under the primary button (restore, terms).
- `.close`: the iOS close at the top right — a 44×44px tap target wrapping a 32px `.close-disc`.
- `.notice` (+ `.notice--error` in validation red): one line of outcome copy above the actions.

## Motion

- Transitions animate `transform` and `opacity` only — never colour or shadow. Colour changes
  (hover, selected, error) are instant.
- Press: `scale(0.97)` at `--duration-press` 80ms; settle `--duration-settle` 200ms; entrances
  `--duration-enter` 380ms; all on `--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)`.
- Every `:hover` sits inside `@media (hover: hover) and (pointer: fine)`.
- `prefers-reduced-motion: reduce` swaps movement for a 150ms opacity cross-fade.

## Never

- No `env()`, `position: fixed`, `100dvh`/`100vh`, `transition: all`, `ease-in`, or `scale(0)`.
- No web fonts or font `@import`s.
- No hard-coded colour, font, size, space or corner a token covers — add a token instead.
- No shadows, decorative gradients, violet/lavender, or more than one primary button per page.

## Rules

- Change values in `design/tokens.css`; change how an element looks in `design/base.css`; add a
  shared component to `components/`. A paywall's `theme.css` holds only its own layout.
- A token change reaches every paywall on its next build, so check each one after changing it.
- Dark mode overrides colours only, under `:root.dark`.

## Voice

- Short, plain and specific. Say what the user gets, not how great it is.
- Sentence case everywhere, no exclamation marks, no emoji.
- Prices come from the product (`{price}`), never typed into copy.
- Failure copy says what happened and what to do next, in one line.

## Mascot

`assets/mike-mascot.svg` — the static Complete-M mascot (green gradient M `#31DEB6 → #6FE998 →
#AFF36A`, botanical sprout `#38A95B`/`#69C94B`, round glasses `#FFFDF2` on `#102B3F`, cheeks
`#FF8C86`, `#102B3F` limbs with `#8BBBAA` soles), `viewBox="86 49 388 412"`. Use as-is; never
recolor it to match a paywall accent.

## Mike Premium paywall (Ask Mike layout)

`paywalls/mike-premium` follows the Figma "Paywall" (light and dark): a neutral grey palette
that is deliberately not Stone & Tide, kept as `--pw-*` variables in that paywall's `theme.css`
(dark under `:root.dark`) rather than in `design/tokens.css`. The Ask Mike example uses the app's
own Sprig art (`assets/sprig-light.svg`, `assets/sprig-dark.svg`, a face crop). Prices, trial days
and the monthly equivalent come only from `useProducts()` variables; trial wording needs
`useIntroductoryOffer().eligible` and the Yearly plan selected. Render it locally with
`qa/paywall-harness/` (see its README).
