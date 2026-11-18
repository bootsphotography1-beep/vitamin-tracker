<img src="assets/icon.svg" width="64" height="64" alt="">

# Mike — a food-first nutrition diary (prototype)

A local, responsive web prototype implementing the completed Figma design handoff
in [`docs/design/`](docs/design/README.md). Everything runs locally: no accounts,
no network calls, no analytics. The diary is stored in this browser only.

> **Preview software.** General FDA Daily Values are shown as a shared reference,
> not a personalized target. This prototype is not medical advice and is not a
> diagnosis tool.

Created in [T3 Code](https://t3.codes).

## Run it

```sh
npm install
npm run dev        # http://localhost:5173 (strict port)
```

Other scripts:

```sh
npm run typecheck  # tsc --noEmit
npm run build      # typecheck + vite build → dist/
npm test           # vitest unit tests (tests/)
npm run e2e        # Playwright smoke + capture tests (tests/e2e)
```

## What it does

- **Diary** — per-day food log across Breakfast / Lunch / Dinner / Snacks with
  date navigation, editable entries, undo, and honest totals ("No entries yet",
  partial data stays marked as incomplete).
- **Search + portions** — offline starter catalogue of 28 USDA FoodData Central
  foods (SR Legacy, exact FDC IDs) plus "My foods" (your custom label entries).
  Portions scale nutrient amounts; unreported values stay unknown.
- **Custom foods** — enter a nutrition label per serving. Blank fields mean
  *unknown*, never zero.
- **Nutrients** — daily detail per nutrient against general FDA Daily Values
  (21 CFR 101.9(c)(8)(iv)), with a per-food contributors view.
- **Eat better** — recommendations computed from the selected day's logged
  totals and your saved preferences. An empty diary gets no suggestions and no
  gap claims; sample data is only loaded by explicit opt-in in Preferences.
- **Preferences** — eating pattern (none / vegetarian / vegan) and exclusion
  chips (Dairy, Eggs, Fish, Peanuts, Tree nuts, Gluten), applied only to the
  suggestion pool. Only your selected exclusions are applied; this does not
  replace checking a food's ingredients.
- **Account & sign in** — a display-only preview. There is no working login
  and no sync in this prototype: the controls are disabled and say so, and
  your diary stays in this browser.

Responsive: phone layout below 1024px, desktop rail + guidance panel at ≥1024px.

## v4 chrome (quiet search + glass dock)

The v4 handoff in [`docs/design/v4/`](docs/design/v4/README.md) revised the
chrome, the search field, the dock material and the colour scheme. The diary,
calculations, provenance and offline behaviour are unchanged.

- **Header** — a centred `Mike` wordmark (26px/34px, semi-bold) on a
  transparent canvas. No leaf, no preview badge, no filled panel, no divider.
- **Search** — a quiet 52px field with a 26px radius that blends into the
  canvas (light `#EDF0E9` on `#F7F8F4`, dark `#18251F` on `#101915`), a thin
  muted magnifier, no resting border or shadow, a 44px clear action that only
  appears when the field holds text, and a 2px focus ring in the action colour.
  Other tracking fields use the same quiet tint with 14px corners; validation
  errors stay distinct and visible.
- **Bottom navigation** — a floating glass capsule (366×72px at a 390px
  viewport, 36px radius, 14px above the safe area) with five labelled targets.
  The centre Add food action is 32px but its whole item is the target. The
  material is a web approximation of the Figma glass layer — translucent fill
  with `backdrop-filter: blur(20px)`, a thin edge and a soft shadow — with a
  solid surface fallback under `prefers-reduced-transparency` and where
  `backdrop-filter` is unsupported. It is not native Apple Liquid Glass.
- **Themes** — system light and dark through `prefers-color-scheme`; the
  semantic token set in `docs/design/v4/tokens.json` is the single source for
  both, so no icon, input surface or progress track keeps a light value in
  dark mode. There is no theme-settings screen.

Design assets live in `public/design-assets/v4/` as exact copies of the v4
exports; the earlier `public/design-assets/*.svg` files are untouched.

## v5 — meal rhythm, private reminders, timing education

The v5 handoff in [`docs/design/v5/`](docs/design/v5/README.md) added the meal
rhythm editor, the reminders consent flow, the daily plan, the meal idea screen
and the timing education screen. The diary, the calculations, the provenance
and the offline behaviour are unchanged.

- **Set your rhythm** — name your meals and set their local times, with an
  explicit per-meal `dayOffset` (0 or 1) for a meal after midnight, plus
  bedtime, quiet hours and an editable IANA timezone. The defaults are editable
  examples until you save, and saving a schedule on its own never turns
  reminders on.
- **Reminders** — planning is off by default and stays off until a schedule is
  saved **and** you explicitly enable planning with the current consent
  version. The caps are one opportunity per meal and at most three per local
  day. A snooze is 15 minutes, once per occurrence, and is refused when it
  would land in quiet hours or run past the meal.
- **Private payload** — the lock-screen payload is exactly five fields:
  `title`, `body`, `hint`, `occurrenceId` and `deepLink`. The copy is constant
  for every meal and every user, so no food, nutrient, meal name or health
  term can travel in it.
- **Daily plan and meal idea** — a deterministic planner builds the day's
  opportunities from the saved rhythm. Each occurrence carries a stable key, so
  an edit or a replan cannot reset the caps or raise a second opportunity for
  the same meal. A local time that does not exist on a DST change is skipped; an
  ambiguous overlap uses the earlier instant, once.
- **Timing education** — five source-linked general cards (NHLBI, NIH ODS,
  NCCIH). They are research-reviewed general information; clinical/dietitian
  review is still pending and the screen says so.
- **Catalogue honesty** — the same 28 verified foods and real portions, and the
  same rule: an unreported nutrient is unknown, never zero. No deficiency
  inference and no same-day catch-up claim is made at any log count.

### What is still preview-only

- **Reminders are preview-only.** No push provider is configured, no OS
  permission is requested, and nothing is sent. The app renders the exact
  payload in-app and says so.
- **Account & sync stay display-only** (`cloudAvailable = false`): no login, no
  sync, your data stays in this browser.
- **No barcode.** There is no camera UI, no scanner and no lookup route; the
  backend food/GTIN code is a typed scaffold that has never called a provider.
- **The backend SQL is unexecuted.** The migrations and the pgTAP suites are
  written, but no container runtime is available on this machine, so there is no
  RLS runtime proof.

## Data provenance

All catalogue nutrition values come from the official USDA FoodData Central
SR Legacy download (April 2018 release), extracted with exact FDC IDs and
nutrient numbers — see [`docs/nutrition-sources.md`](docs/nutrition-sources.md)
and the extraction evidence in
[`docs/verification/usda-sr-legacy-extract.json`](docs/verification/usda-sr-legacy-extract.json).

- Folate is carried only as **mcg DFE** (SR Legacy nutrient_nbr 435).
- Units are fixed per nutrient: mg (Ca/Fe/Mg/C), mcg (D/B12/folate DFE),
  g (protein/fiber), kcal (energy, context only).
- `null` means the source does not report the nutrient; `0` means it was
  reported as zero. The two are never conflated.

## Verification

`npm run typecheck` and `npm run build` are green.

- **Unit tests — 252 tests across 15 files** (`npm test`).
- **End-to-end — 71 Playwright tests across 6 files** (`npm run e2e`): 7 smoke,
  13 v2-capture, 15 v4-capture, 6 v4-chrome, 26 v5-capture and 4 v5-snooze.

Captured images live in [`docs/verification/`](docs/verification/): the
accepted original, `v2-` and `v3-` sets, the HTML Playwright report,
`docs/verification/smoke/` for routine smoke captures,
`docs/verification/v4/` for the v4 chrome evidence and
`docs/verification/v5/` for the v5 evidence, with the corrected v5 re-capture
set in `docs/verification/v5/r2/`. Smoke, v4 and v5 captures are
written to their own folders on purpose, so a test run never overwrites the
accepted evidence images.

## Privacy

This prototype is local-only. No accounts, no network calls, no analytics, no
telemetry. The diary is stored in this browser only and is never transmitted
anywhere.
