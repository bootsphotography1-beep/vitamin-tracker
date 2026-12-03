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

## 5. Desktop and Tablet Pattern Reference (web)

Scope: the web build at 768 px and up. The phone layout below 768 px is unchanged, and §§1–4 still govern it.

**Status key.** **Implemented** = in a committed file (HEAD `519de9c`). **Working tree** = present in the checkout, not committed, so pending integration. **Planned** = specified in the plan, not built. Sources: [`docs/plans/web-version-plan.md`](docs/plans/web-version-plan.md) (plan, §§3, 5, 7, 8) and [`docs/research/web-version/synthesis.md`](docs/research/web-version/synthesis.md) (synthesis, §§4, 5, 7). "D" numbers below are synthesis §7 choices. Competitor behaviour is not used as evidence here.

### 5.1 Breakpoints

| Width | Layout | Source | Status |
|---|---|---|---|
| Below 768 px | Phone app, unchanged | `src/App.tsx` gate `useMediaQuery("(min-width: 768px)")` | Implemented |
| 768–1023 px | Tablet: 64 px icon rail (48 px items, labels visually hidden but present), main column, context panel as a toggleable fixed drawer (`min(360px, 100vw − 80px)`), 16 px side padding | `src/styles/desktop.css` (768–1023 block) | Implemented (W-03) |
| 1024 px and up | Desktop: rail 216 px, main, context panel. Presets in §5.2 | `src/styles/desktop.css` (1024 block) | Implemented, preset rule differs (§5.2) |
| Routing at 768 px and up | Two-way URL sync (`/`, `/day/:date`, `/trends/:nutrient`, …) | `src/lib/webRoutes.ts` | Working tree (W-01) |

Crossing 1024 px does not remount the tree. `DesktopApp` owns both the tablet and desktop shells, so an in-progress draft survives the change (W-03, `src/App.tsx`).

### 5.2 Shell presets

Two fixed presets keep the layout from moving between routes (D1). Both total 1440 px at the reference width.

| Preset | Plan: used by | Columns in code (≥1024 px) | Plan columns |
|---|---|---|---|
| **S** | Today, Add food, Nutrient detail, Mike | `216px minmax(0, 760px) minmax(288px, 368px)` | 216 / 760 / 368 |
| **W** | Trends, You | `216px minmax(0, 840px) minmax(288px, 288px)` | 216 / 840 / 288 |

- The rule in code is `data-preset` = `S` only on the diary view and `W` on every other view (`src/App.tsx`, desktop shell `div`). **Mike is therefore `W` in the code, but `S` in the plan.** This is recorded as a mismatch; §5.11 lists the ticket. Until it is fixed, the plan value is the target.
- Outer margin and gap: the plan (D1) asks for 24 px. The shipped margin and gap values were not re-measured for this section, so do not rely on 24 px until they are.
- Rail: 216 px track on desktop. Parent highlight for sub-views (Add food under Today, Nutrient detail under Trends, Account and Help under You) is **Planned** (D21, W-11). Today the active item is an exact `state.view` match (`src/App.tsx:1218`, class `rail-item-active`), so sub-views highlight nothing.
- The "Add food" button in the rail exists (**Implemented**, `src/App.tsx:1226`, class `rail-add`). Its priority styling and fit in the 216 px rail are **Planned** (plan §3, W-11).

### 5.3 Density and pointer sizing

| Pointer / context | Table row | Icon button | Other targets |
|---|---|---|---|
| Fine (`(pointer: fine)`), desktop | 40 px (D3, W-05, **Planned**) | 32 px circle, 16 px glyph, 32 px hit area (D7) | Buttons keep the §3 48 px min-height unless a dense table control needs 32 px (see the note below) |
| Coarse (`(pointer: coarse)`), iPad or touch | 48 px (D7, plan §3) | 44 px hit area minimum (plan §8.2) | Range buttons 44 px min-height in `src/styles/charts.css` (**Working tree**) |
| Phone (below 768 px) | Unchanged | Unchanged | 48 px buttons, 52 px empty meal row, 44 pt floor (§3) |

- The 40 px row and 32 px icon hit area are below the 44 pt floor. They are allowed only under a fine pointer. The synthesis cites WCAG 2.2 SC 2.5.8 (24 × 24 CSS px minimum) as the general standard it relies on (synthesis §5). This is a deliberate departure from §3 for desktop, not a change to phone sizing.
- The plan states the coarse rule two ways: §3 and D7 say rows and buttons keep 48 px, §8.2 says icon hit areas are 44 px. This section uses both: 48 px for rows and buttons, at least 44 px for icon hit areas. The owner should confirm.

### 5.4 Pointer interaction

- **Row actions:** the ⋯ button is always visible on every row (D5). Edit, Copy and Delete appear on hover and on focus. Delete has Undo. Swipe is never the only route to an action (synthesis §4 audit). **Planned** (W-05).
- **Hover states:** a subtle `--mike-sunken` row and icon-button fill. **Planned** (W-11).
- **Press feedback:** `scale(0.985)`, 90 ms on buttons and rows (§4). Under `prefers-reduced-motion: reduce`, drop the scale and keep the state change immediate.
- **Tablet drawer:** slides in over 180 ms `cubic-bezier(.2,.8,.2,1)`. Under reduced motion the transition is `none` (`src/styles/desktop.css`, **Implemented**).

### 5.5 Keyboard

The table below is the specified model (plan §3, D6). Each row's status is in the text after the table.

| Key | Action |
|---|---|
| `A` | Open Add food |
| `/` | Focus search |
| `↑` `↓` | Move between rows and results (roving tabindex, W-05) |
| `Enter` | Open, confirm, or log the highlighted item |
| `Esc` | Close the current overlay and return focus |
| `E` | Edit the highlighted row |
| `Del` | Delete the highlighted row, with Undo |

- The plan's keyboard path for Add food is `A` → type → `↓` → `Enter` → `Enter`, and focus returns to the originating row afterwards (plan §5, criterion 5; W-07). **Planned.**
- Synthesis D6 also lists `D` for delete. This section uses `Del` as in plan §3, and does not adopt `D`. Owner to confirm.
- Dialog semantics for Add food (`role="dialog"`, focus trap, focus return) are **Planned** (W-07).

### 5.6 Focus

- **Target:** a 2 px `--mike-accent` outline with a 2 px offset on every interactive element, row, chip and button (D8). Use `:focus-visible`, never `outline: none` without a replacement. **Planned** (W-11).
- **Implemented now:** the tablet drawer toggle and close control (`src/styles/desktop.css`), the Mike controls (`src/styles/desktop-mike.css`), the Today summary buttons (`src/styles/desktop-summary.css`) and the You page controls (`src/styles/desktop-you.css`) use a 2 px `--mike-accent` outline with a 2 px offset.
- **Known gaps:** `.dmk-title:focus { outline: none; }` (`src/styles/desktop-mike.css`) and the `outline: none` declarations in `src/styles/app.css` (the synthesis counted 18 in the audit; not re-counted here). The legacy `.mike-button:focus-visible` rule uses `--mike-focus`, which aliases `--mike-accent` (`src/styles/app.css:206`), so it already matches the target colour.

### 5.7 Icons (shared)

- `src/components/ui/Icon.tsx` (**Implemented**) is the one icon component. 24-unit viewBox, `stroke="currentColor"`, stroke-width 1.75, round caps and joins, fills only for small dots, `aria-hidden="true"`. Sizes 16, 20 and 24 (default 20). Colour inherits ink unless the caller sets it.
- The glyph set is the `IconName` union in `Icon.tsx` (about 70 names). The same name means the same idea on every screen. Some names share a path on purpose (for example `energy` and `flame`, `you`, `account` and `user`).
- Field icons already route through `Icon` (commit `f66f383`), and the tablet drawer close uses the shared icon (commit `519de9c`).
- **Planned:** replace the remaining emoji and ad-hoc SVG call sites (W-13, W-15). No icon library and no new dependency (plan §8.2).
- Inline icon buttons: 32 px circle on `--mike-sunken`, 16 px glyph, circular `+` for row add.

### 5.8 Charts (shared)

- `src/components/charts/TrendChart.tsx` and `trendChartModel.ts` (**Working tree**, uncommitted). The phone `NutrientsScreen.tsx` already imports `TrendChart` in the working tree (also uncommitted). Export: `TrendChart`, `TrendInsights`, and the types `TrendPoint`, `TrendRangeId`, `TrendSmoothing`.
- Props: `points`, `label`, `unit`, optional `target`, `band`, `compact`, `smoothing` (`"ema"` default, or `"none"`), `decimals`, `range` / `defaultRange` / `onRangeChange`, `showRange`, `showLegend`, `showInsights`, `steadyBelow`, `headingLevel`, `labels`, `className`.
- Visual spec (plan §8.2): header Average and Difference at 13/500 `--mike-ink-2`, values 28/700 tabular; trend line 2 px `--mike-accent` with a 7-day EMA; raw series 1.5 px `--mike-ink-3` at 45%; markers 5 px `--mike-surface` fill with a 1.5 px accent stroke, only up to 45 points; horizontal dashed grid `2 4` in `--mike-rule`; right-aligned axis labels 12/500 `--mike-ink-3`; target line 1 px dashed `--mike-ink-2`; range band at 12% accent.
- Range control: pill segmented, active `--mike-cta` with `--mike-on-cta` text, inactive on `--mike-sunken`. Ranges longer than stored history are disabled with a tooltip "Only N days logged".
- **Open conflict:** `TREND_RANGES` in code is 1W · 1M · 3M · 6M · 1Y · All (plan §8.2). Synthesis D13 asks for 7d / 30d / 90d on desktop Trends and no 1Y or All. Which one governs desktop Trends is not decided here.
- Interaction: hover or keyboard focus shows a crosshair and a value tooltip (date, raw, trend). Touch uses press-and-drag. Reduced motion means no draw-in (`src/styles/charts.css`, reduced-motion block). A visually hidden data table follows every chart.

### 5.9 Honest values and local-only copy

- Unknown value: `—`, never `0`. A gap in a line stays a gap, and a chart never draws an unknown as zero.
- Short history: an honest "not enough days" message in place of a trend.
- Insights: neutral ink only. No red or green judgement (the voice is non-judgemental).
- Web diary copy: "Stored in this browser only" (D20, plan §7.1). Account and guest UI stay local-only in M1.
- "Synced to your account" appears only after a successful round trip (M2, plan §8.3). Until then the You page and rail show "Sync not available" (D20).
- Other tab: "Changed in another tab. Reload" (D22) with the stale-write guard (W-02). A notice alone does not stop an overwrite, and no merge is claimed.
- Storage size is shown as a readout, not as a limit. The roughly 5 MB per-origin ceiling is unmeasured (synthesis §4).
- Ask Mike: the context-panel chat states its offline and unreachable cases (D18, W-09). **Planned** as the complete state set.

### 5.10 Colour, theme, motion and accessibility

- **Palette:** the values in §1 match `src/styles/app.css` §0 (surface, ink, rule, CTA, Tide accent, macro, and validation tokens at `app.css:218–242`; `--mike-selection` at `app.css:204`). No violet or lavender anywhere. Dark mode uses the `prefers-color-scheme` block and `:root[data-theme="dark"]`.
- `--mike-unavailable` (`app.css:220`, light `#e3e8e0`) is a legacy disabled alias that §1 does not list. DESIGN §3 disabled controls use `--mike-sunken` with a `--mike-rule` border. Use §3 for new work.
- **Light and dark:** every page is checked in both modes (W-T1).
- **Reduced motion:** no draw-in, no drawer slide, no decorative motion; state changes are immediate.
- **Keyboard-only and axe:** every action reachable without a mouse (§5.5). No serious or critical axe findings, and AA contrast in both modes (PRODUCT.md). **Planned**, verified by testers (plan §4 W-T1), not yet verified for the desktop build.

### 5.11 Implemented alternatives by ticket

| Choice | Plan value (ticket) | Implemented value (location) | Status |
|---|---|---|---|
| Shell presets (D1) | S 216/760/368, W 216/840/288 (W-03) | Same columns at ≥1024 px (`desktop.css`) | Implemented |
| Preset for Mike (D1, §3) | S | W, set by view (`App.tsx` desktop shell) | **Mismatch**, for W-11 |
| Tablet width (W-03) | 64 px icon rail, toggleable context drawer | 64 px rail, drawer `min(360px, 100vw − 80px)` (`desktop.css`) | Implemented |
| Coarse target size (D7, §8.2) | 48 px rows and buttons; 44 px icon hit areas | Range buttons 44 px (`charts.css`) | Conflict noted in §5.3 |
| Table row density (D3) | 40 px | Not built | Planned, W-05 |
| Parent rail highlight (D21) | Sub-views highlight their parent | Exact view only (`src/App.tsx:1218`) | Planned, W-11 |
| Rail "Add food" button (plan §3) | Primary button in rail | Present (`src/App.tsx:1226`); styling pending | Partly implemented, W-11 |
| Range set (D13 vs §8.2) | 7d / 30d / 90d vs 1W … All | `TREND_RANGES` uses 1W … All | Open conflict, §5.8 |
| Icon glyphs (§8.2) | About 40 new glyphs | `IconName` union, about 70 names | Implemented |
| Keyboard delete key (D6 vs plan §3) | `D` vs `Del` | `Del` in this section | Owner to confirm |

Deliberate doc clarifications in this section (recorded here, not as code changes):

- The phone-width gate is 768 px in code (`App.tsx`), not 1024 px as the `App.tsx` comment says. This section records the code.
- Mike's preset is recorded as the plan value (S) with the code mismatch noted.
- The 40 px and 32 px fine-pointer sizes are marked as a departure from §3, not as the new default.

