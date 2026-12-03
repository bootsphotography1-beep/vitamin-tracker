# Mike — UI spec for the review-driven integrations

**Companion to:** `docs/plans/competitor-review-integrations.md` (the plan; workstream numbers match).
**Owner of this spec:** UI (the primary Claude session). Code follows it; the UI owner reviews the built screens and polishes styling.
**Date:** 2026-12-02

## Ground rules (apply to every screen below)

- Stone & Tide tokens only (`src/styles/app.css` §0). No hex values or gradients in new rules, no violet/lavender, no `backdrop-filter`.
- Reuse existing components before inventing: `settings-row` switch (as `SoundEffectsRow`), `mike-button` / `mike-button-quiet`, the Add Food sheet shell (`mike-add-sheet*`) for bottom sheets, `mike-confirm-dialog` for confirmations, `MikeSelect` for pickers, `FieldIcon` for line icons (add new paths there, 24-unit grid, 1.7 stroke).
- Type: body 15px, metadata 13px/500, captions 12px, numbers `font-variant-numeric: tabular-nums`. Sentence case everywhere. Unknown values render as `—` (em dash), never `0`.
- Touch targets ≥ 44pt. Everything wraps cleanly at Dynamic Type `accessibility-extra-large` (use `flex-wrap`, no fixed heights on text rows).
- Motion: 180–320ms, `var(--mike-ease-standard)`; every animation has a `prefers-reduced-motion: reduce` static version.
- Macro accent colours: `--mike-protein`, `--mike-carbs`, `--mike-fat` (letters/labels only; values stay ink).
- Light and dark mode must both be checked.

---

## 1 · Optional sign-up

**Result screen (`FirstMealResult`)**
- Primary `mike-button`: **Create free account**.
- Directly under it, `mike-button mike-button-quiet`: **Skip for now**. (Same width, 12px gap.)
- Under the pair, centred, 13px `--mike-ink-2`: *"You don't need an account to use Mike. Everything stays private on your device."*
- "Jump to logged meal" and "See all nutrients" stay visible for guests.

**Sign-in screen in onboarding (`SigninScreen`)**
- After the Apple/Google/email options: a quiet full-width **Skip for now** button, then 13px `--mike-ink-2` copy: *"Signing up is optional. You can use Mike privately on this device and create an account anytime in Settings."*

**Custom food (`CustomFoodScreen`)**
- No auth gate. Footer note under the Save button, 12px `--mike-ink-3`: *"Saved privately on this device. Sign in anytime to sync."*

## 2 · Compact `P · C · F` under foods

One extra line per food row, **merged with the portion line** so rows stay two lines tall:

```
Plain yogurt                         126 kcal
200 g · P 7g  C 9g  F 6.4g          +23 micros
```

- Class `mike-food-macros-line` inside the existing `mike-food-portion-sub` line: portion text, then ` · `, then three segments.
- Segment = letter (12px/600 in its macro colour) + value (12px/500 `--mike-ink-2`, tabular) + `g`. 8px gap between segments. Unknown → `—` (no `g`).
- Number format: integer when ≥ 10, one decimal when < 10, `0` only when the food really reports 0.
- `flex-wrap: wrap`; under large text the macros drop to their own line rather than truncating.
- **Search results:** the same segments after the source line, prefixed `per 100 g` (or the labelled serving): `USDA · per 100 g · P 25g C 0g F 12g`.
- **Quick log rows (Recent/Saved):** same segments scaled to the shortcut portion.

## 3 · Log time beside the food name

- `mike-food-name-line`: flex, `align-items: baseline`, `gap: 6px`, `flex-wrap: wrap`.
- Time `mike-food-time`: 12px/500, `--mike-ink-3`, tabular, `white-space: nowrap`, locale short time (`8:14 AM`).
- Name keeps its weight; if the name wraps, the time stays at the end of the last line.
- VoiceOver: row label reads `"Plain yogurt, logged at 8:14 AM, 200 grams"`.
- **Edit portion (`PortionScreen`):** a **Time logged** row (label left, native `<input type="time">` right, 44pt high) under the Meal picker, only when editing an existing entry.

## 4 · Streak opt-outs

**Settings (`PreferencesScreen`)**, in the same group as Sound effects, both as `settings-row` switches:
- **Daily streaks** — detail *"Show your streak in the header."* Icon: new `flame` FieldIcon.
- **Streak pop-ups** — detail *"A reminder on your first meal each day."* Indented 12px under Daily streaks (visual child). When Daily streaks is off: the row is hidden (not just disabled).
- Header: when streaks are hidden, the header shows only the avatar (no empty gap).

**Streak commitment modal:** a quiet text button at the bottom, 14px/500 `--mike-ink-2`, underline offset 3px: **Don't show streak pop-ups**. Tapping closes the modal and shows a toast: *"Streak pop-ups off. Turn them back on in Settings."*

## 5 · Photo meal estimate removed

- Quick log action bar: two equal columns, **Scan** and **Ask Mike** (same tile style as today, icons `scan` and `mikeChat`).
- Search: remove the "Snap meal photo · AI estimate" pill entirely; the barcode button stays where it is.
- Follow-up for the UI owner (not code): App Store screenshots/preview copy that says "snap a photo" must be revised after this ships.

## 6 · Meal `•••` menu, copy meal, custom meal

**Meal header:** a 44×44 ghost icon button (`more` FieldIcon — three dots, 20px, `--mike-ink-2`) immediately left of the existing `+`. `aria-label="More options for Breakfast"`, `aria-haspopup="menu"`.

**Menu = bottom action sheet** (Add Food sheet shell, auto height):
- Title row: meal name, 17px/700.
- Rows (56pt, icon tile 36px `--mike-sunken` radius 12, title 15px/600, detail 13px `--mike-ink-2`):
  1. **Repeat yesterday's breakfast** — detail "3 items · 412 kcal". Only when yesterday has entries.
  2. **Copy from another day…**
  3. **Add custom meal…**
  4. **Clear breakfast** — text in `--mike-validation`, no detail; only when the meal has entries.
- Every action ends with a toast that has **Undo**.

**Copy meal sheet (`CopyMealSheet`)**, tall sheet:
- Segmented control at top: **Same meal** (default) / **All meals**.
- Scrolling list grouped by day: day header 13px/600 `--mike-ink-2` ("Tue, Dec 1"), then a card per meal with a checkbox per item (24px, checked by default), item name, portion, kcal (tabular, right).
- Sticky footer: primary full-width **Copy 3 items to Breakfast · Today** (count updates live; disabled at 0).

**Custom meal sheet (`CustomMealSheet`)**
- Step 1: title "Add custom meal to Breakfast"; two choice cards (radius 18, 1px `--mike-rule`, surface, 16px padding, icon tile 40px `--mike-sunken`):
  - **Add all ingredients** — "Search and combine foods into one meal. Save it for next time if you like."
  - **Just enter protein, carbs & fat** — "Quick log when you already know the numbers."
- Step 2A (ingredients): meal name field → ingredient rows (name, portion, kcal, remove ×) → "+ Add ingredient" quiet row → live totals strip (kcal 22px/700 + compact `P · C · F` line + "+N micros") → Servings stepper (− / value / +, 44pt) → switch row **Save to My meals** → sticky **Log to Breakfast**.
- Step 2B (quick macros): optional name field (placeholder "Quick breakfast") → three numeric fields side by side, labels in macro colours: **Protein g**, **Carbs g**, **Fat g** → **Calories** field showing the live `4P + 4C + 9F` value with a small "auto" chip (`--mike-sunken`, 12px) that disappears once the person types their own number → honesty note 13px `--mike-ink-3`: *"Vitamins and minerals stay unrecorded (—)."* → sticky **Log to Breakfast**.
- A logged quick-macro row in the Diary shows a small `Quick` tag (12px, `--mike-sunken` pill) and tapping it reopens Step 2B filled in.

## 7 · "Track only" goal

- Fourth goal card in the same list/style as Lose / Maintain / Gain: **Track only** — hint *"Log food and nutrients, no calorie or weight target."*
- When chosen: the weight wheel and pace panel are replaced by one calm note card (`--mike-sunken`, radius 18): *"Mike will show what you've eaten and your vitamin and mineral coverage, without a calorie target."*
- Today hero in track-only: heading **Calories today**; big number = eaten kcal; **no progress bar**; macro columns show eaten grams only (`Protein 92 g`), no `/ target`, no coloured bars. Micronutrient score unchanged. Pinned summary shows `1,420 kcal`.

## 8 · Unknown barcode → label photo

**Not-found page (`BarcodeScan`)**
- Heading 22px/700: **We don't have this barcode yet**.
- The digits in a pill: 15px tabular, `--mike-sunken` background, radius pill, letter-spacing 0.04em.
- Body 15px `--mike-ink-2`: *"Take a photo of the Nutrition Facts label and Mike will fill it in for you."*
- Primary full-width with camera icon: **Take photo of nutrition label**. Then quiet buttons: **Enter label manually**, **Search foods**, **Scan again**.

**Reading state:** the photo thumbnail (radius 18) with a 3px ink scan line sweeping top→bottom (1.6s loop; reduced motion: static thumbnail + spinner-free text), caption *"Reading the label…"*.

**Custom food prefilled from OCR**
- If there are warnings: a banner at the top (`--mike-carbs-soft` background, `--mike-ink` text, radius 14, 12px padding) listing them, e.g. *"Serving weight wasn't printed. Check it before saving."*
- Fields filled from the label behave like normal fields; empty = unknown.
- Switch row (default on): **Help improve Mike's barcode database** — detail *"Your label numbers (never your diary) are reviewed before anyone else sees them."*

## 9 · Voice-first Talk to Mike

**Composer**
- Placeholder: *"Tell Mike what you ate, or ask a question…"*
- Mic button 44px circle, `--mike-sunken`, mic icon `--mike-ink`, left of send.
- Listening state: composer border 2px `--mike-ink`; mic button becomes `--mike-cta` with `--mike-on-cta` icon and a soft pulsing ring (scale 1→1.25, opacity .35→0, 1.2s; reduced motion: no pulse); the live transcript appears in the text field in `--mike-ink-2`; two buttons replace send: **Stop** (primary pill) and **Cancel** (quiet). Haptic light on start and stop.

**Starter chips (empty chat):** *Log my breakfast* · *I had chicken, rice and broccoli* · *What am I low on today?* · *How do I use a food scale?* (keep this one — the food scale guide lives in chat now).

**Food log card (`VoiceFoodLogCard`) inside Mike's reply**
- Card radius 18, 1px rule, surface.
- Top: meal pills (Breakfast / Lunch / Dinner / Snacks), selected = ink fill.
- Rows: checkbox (24px) · name 15px/600 + source 12px `--mike-ink-3` · compact `P · C · F` line · kcal right (tabular) · portion stepper (− value +, 36px buttons, unit text) · **Swap** quiet text button.
- Unmatched items: unchecked, name in `--mike-ink-3`, with two small quiet buttons **Search** and **Quick P/C/F**.
- Footer: primary full-width **Log 3 items to Breakfast**. After logging the card collapses to one line: check icon + *"Logged to Breakfast"* + **Undo**.
- Never show a number the resolver didn't provide; unknown = `—`.

## 10 · Export & backup

- Settings row (chevron) **Export & backup data** → subpage.
- Subpage: segmented **Last 30 days / All time** above three `settings-row`-style action rows (icon tile + title + detail):
  - **Export diary (CSV)** — "A spreadsheet of every meal, macro, vitamin and mineral."
  - **Export full backup (JSON)** — "Your diary, custom foods, recipes and settings."
  - **Restore from backup** — "Bring back a backup file."
- Restore preview: `mike-confirm-dialog` with counts ("214 diary entries · 12 custom foods · 3 recipes") and two choices: **Merge** (primary) and **Replace everything** (validation-coloured text button) with a second confirm for Replace.

## 11 · Health data on Today

- Tiles keep their current size. **Sleep:** value `7h 24m` (tile value style, tabular), caption *"Apple Health"*; no data → `—` and *"No sleep data"*.
- **Weight:** value in the user's unit `168.4 lb`; caption *"7-day avg 168.9 lb"* when there are enough readings, otherwise *"Tap to log"*. The tile is a button that opens **Weight log sheet**: one large numeric field + unit, **Save**, then a list of recent weigh-ins (date left, value right, source tag "Health" or "You").
- **Day context:** under the tiles, a quiet row label *"Today was…"* (13px `--mike-ink-2`) and four toggle chips: **Cycle**, **Sick**, **Travel**, **Postpartum** (32pt high, pill, `--mike-sunken`; selected = `--mike-ink` fill, `--mike-on-cta` text, check icon).
- Settings: **Day resets at** row with `MikeSelect` (Midnight, 1 AM … 5 AM) and detail *"For late nights and night shifts."*
- Apple Health panel copy lists: active and resting energy, workouts, body weight, sleep.

---

## UI review checkpoints

After each phase lands (in its branch), the UI owner reviews light + dark at 390×844 and at large text, then polishes CSS directly. Screens to capture per phase:
- P1: Today rows with time + macros, Search row, Quick log bar, Settings streak rows, Result screen with Skip.
- P2: meal `•••` sheet, Copy meal sheet, both Custom meal steps, Track-only Today hero, goal list.
- P3: barcode not-found page, reading state, prefilled custom food with warning + opt-in.
- P4: composer idle/listening, food log card (matched/unmatched/logged).
- P5: Export subpage + restore dialog, Health tiles (empty/populated), weight sheet, day-context chips, Day resets row.
