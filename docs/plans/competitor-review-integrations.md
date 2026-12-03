# Mike — Review-Driven Feature & UX Integration Plan

**Target workspace:** `/Users/fin/.t3/projects/vitamin-tracker`
**Created:** 2026-12-02
**Scope:** 11 product, UX, AI, Supabase, and native iOS HealthKit/Speech upgrades derived from competitor App Store review analysis (MyFitnessPal, MyNetDiary, Lose It!, MacroFactor, Cronometer) and user product decisions.

> **Core invariants preserved across all phases:**
> - **Honesty rule (`null !== 0`):** Unreported micronutrients always remain `null` / `—`, never fabricated zeros.
> - **Offline-first & durable writes:** Diary, custom foods, custom recipes, drafts, and weight logs continue working offline in `localStorage` (`bloom:v1` + auxiliary keys).
> - **Accessibility & Design System:** Stone & Tide tokens (`src/styles/app.css`), zero violet/lavender, tabular numbers on all numeric values, `44pt+` touch targets, Dynamic Type through `accessibility-extra-large`, and `prefers-reduced-motion: reduce`.

---

## Phased Rollout Overview

| Phase | Focus | Workstreams Included |
|---|---|---|
| **Phase 1** | Friction Removal & Diary Ergonomics | 1. Optional/skippable sign-up · 2. Compact `P · C · F` macro lines · 3. Log timestamps on Diary · 4. Daily streak opt-out toggles · 5. Remove AI meal photo scanner (keep barcode) |
| **Phase 2** | Faster Meal Logging & Goals | 6. Meal `•••` menu (Repeat yesterday, Copy from any day, Add custom meal: Ingredients vs. Quick P/C/F) · 7. "Track only" 4th goal mode + haptic ticks on gain/lose sliders |
| **Phase 3** | Barcode Label OCR & Verified Community DB | 8. Gemini Vision Nutrition Facts OCR for unknown barcodes + Supabase submission queue & admin promotion pipeline to `verified_barcode_foods` |
| **Phase 4** | Voice-First "Talk to Mike" Logging | 9. Native iOS Speech Recognition plugin (`MikeSpeechPlugin.swift`) + logging-first Mike intent router + interactive confirmation card (Q&A still supported) |
| **Phase 5** | Data Ownership & Full HealthKit Integration | 10. Export Data (CSV + JSON backup/restore + native iOS Share Sheet) in Settings · 11. HealthKit Weight & Sleep in `BodyTiles` + 7-day trend + life-context tags + configurable day reset hour |

---

## Detailed Workstreams

### 1. Eliminate Forced Sign-Up (Offer Optional Sign-Up With Clear Skip)

**Goal:** Offer account creation clearly, allow skipping at every entry point, and explicitly reassure the user that signing up is not required to use Mike.

**Files to modify:**
- `src/App.tsx` (around L198–L215):
  - Remove the hard guest trap (`requiresAccount` / `needsAccount`) that forces `FirstMealFlow` to stay open whenever `status === "guest"` and `pendingSavedResult` is true.
  - Honor an explicit onboarding completion / guest-skip state (`firstMeal.onboarding.completed` or `guestSkippedAccount`) so once a user taps **Skip for now**, they land in `Today` and stay there across cold relaunches.
- `src/components/firstmeal/FirstMealResult.tsx` (around L39–L76, L161–L204):
  - Replace the forced `"Create an account to get started."` copy with an optional offer:
    - Primary/secondary pair: **Create free account** + **Skip for now — open Today**.
    - Explicit disclosure line: *"You don't need an account to use Mike. Everything stays private on your device."*
  - Unlock `Jump to logged meal` and `See all nutrients` links even when `auth.status === "guest"`.
- `src/components/firstmeal/FirstMealFlow.tsx` (around L526–L609):
  - Pass an `onSkip` / `onContinueAsGuest` handler to `SigninScreen` during onboarding that records `onboarding_completed` (`auth_mode: "guest_skipped"`), marks onboarding complete, and transitions cleanly into `JourneyStartsMoment` / `diary`.
  - Allow `FirstMealResult` `onExit` to proceed directly to `JourneyStartsMoment` / `diary` without forcing `openAccount("signup")`.
- `src/components/SigninScreen.tsx` (around L45–L54, L197–L283):
  - Re-enable `onContinueAsGuest` (remove `@deprecated` note).
  - When `onboarding` is true or `onContinueAsGuest` is provided, render a clear secondary button (**Skip for now**) and reassurance copy: *"Signing up is optional — you can use Mike privately on this device and create an account anytime in Settings."*
- `src/components/CustomFoodScreen.tsx` (around L92–L128):
  - Remove the blocking `custom-food-auth-gate` screen so guests can create, edit, and save custom foods directly to on-device `customFoods`.
  - Optionally show a subtle non-blocking footer note: *"Saved privately on this device. Sign in anytime to sync."*
- `src/lib/firstMeal.ts`:
  - Add optional `skippedAccount?: boolean` (or `completed?: boolean`) inside `FirstMealOnboarding` (backward-compatible with existing `bloom:v1` payloads).

**Verification:**
- Unit + Playwright E2E: complete onboarding as a guest, tap **Skip for now**, confirm landing on Today with logged first meal intact, reload app and confirm onboarding does not reopen, open Custom Food as a guest and save a custom food without hitting an auth wall.

---

### 2. Compact Individual `P · C · F` Macros Under Food Items

**Goal:** Show compact Protein, Carbs, and Fat values (`P 31g · C 0g · F 3.6g`, with `—` for unknown) beneath individual food items so users never need to tap into every row to see macros.

**Files to modify:**
- `src/components/macroTotalsModel.ts` (or a new small helper `formatCompactMacros(values)`):
  - Pure formatter returning compact tabular segments (`P`, `C`, `F`) formatted to 0 decimals when `>= 10` or 1 decimal when `< 10` (e.g., `P 24g · C 42g · F 8.5g`), rendering `—` whenever a value is `null`/`undefined`.
- `src/components/DiaryScreen.tsx` (`FoodList`, L331–L376):
  - Compute scaled nutrients once per row (`const scaled = food ? scaleFood(food, e.grams) : null`).
  - Render a compact `mike-food-macros-line` (`11.5px`, `tabular-nums`, muted ink or subtle macro accents for `P` / `C` / `F` letters) beneath the portion subtitle (`150 g · P 31g · C 0g · F 3.6g` or stacked cleanly under `150 g`).
- `src/components/SearchScreen.tsx` (result rows, L654–L691):
  - Render compact per-100g (or default serving if labeled) `P · C · F` line under the source line (`USDA · P 31g · C 0g · F 3.6g`) so users can compare foods directly in search results.
- `src/components/QuickLogScreen.tsx` (Recent & Saved rows):
  - Display the same compact `P · C · F` line scaled to the shortcut's portion grams.
- `src/styles/app.css`:
  - Add `.mike-food-macros-line` styles (`font-size: 11.5px`, `font-variant-numeric: tabular-nums`, `flex-wrap: wrap` so Dynamic Type `accessibility-extra-large` wraps without clipping).

**Verification:**
- Unit test `formatCompactMacros` (normal numbers, explicit `0`, `null` -> `—`).
- Playwright visual check at `390×844` and `accessibility-extra-large` in Light & Dark mode.

---

### 3. Log Timestamp Next to Food Item Name on the Diary

**Goal:** Display the local time each food was logged right next to the item name on the Diary (e.g., `Greek yogurt  8:14 AM`).

**Files to modify:**
- `src/lib/format.ts` (or `src/lib/localTime.ts`):
  - Add `formatLogTime(timestampMs: number | undefined): string | null` using `Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" })` (returns `null` if invalid/missing; never fabricates a time).
- `src/components/DiaryScreen.tsx` (`FoodList`, L351–L373):
  - Place a subtle `<span className="mike-food-time">{timeText}</span>` inline next to `<span className="mike-food-name">{e.name}</span>` inside a flex-wrapped `.mike-food-name-line`.
  - Include the formatted time in the row's `aria-label` for VoiceOver (e.g. `"Greek yogurt, logged at 8:14 AM, 150 g"`).
- `src/components/PortionScreen.tsx`:
  - Preserve `existing.addedAt` when editing grams/meal of an existing entry (do not overwrite with `Date.now()`).
  - Add an optional compact **Time logged** `<input type="time">` control when editing an entry (so users logging retroactively can adjust the displayed time on the same day).
- `src/styles/app.css`:
  - Style `.mike-food-name-line` (`display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap`) and `.mike-food-time` (`font-size: 11.5px; color: var(--mike-ink-3); font-variant-numeric: tabular-nums; white-space: nowrap`).

**Verification:**
- Unit test `formatLogTime` and verify editing grams preserves `addedAt`.
- Playwright test: log a food, verify visible timestamp beside its name in Diary, reload, verify timestamp persists.

---

### 4. Daily Streak Opt-Out Toggles

**Goal:** Let users opt out of daily streak commitment pop-ups and/or hide daily streaks completely in Settings.

**Files to create / modify:**
- Create `src/lib/streakPreferences.ts` (mirroring `src/lib/sfx.ts` localStorage + CustomEvent pattern):
  - Keys: `mike:streaks-visible:v1` (`isStreaksVisible()`, `setStreaksVisible(boolean)`, default `true`) and `mike:streak-popups-enabled:v1` (`isStreakPopupsEnabled()`, `setStreakPopupsEnabled(boolean)`, default `true`).
  - Export events `STREAK_PREFS_EVENT` so `AppShell` and `TrackingStreaks` react live.
- `src/components/AppShell.tsx` (L142–L144):
  - Subscribe to `STREAK_PREFS_EVENT`; render `<TrackingStreaks compact />` only when `isStreaksVisible()` is true.
- `src/components/TrackingStreaks.tsx` (L189–L196):
  - Gate the auto-open of `StreakCommitmentModal` behind `isStreakPopupsEnabled() && isStreaksVisible()`.
  - If `!isStreaksVisible()`, return `null`.
- `src/components/StreakCommitmentModal.tsx`:
  - Add a subtle secondary link at the bottom: **Don't show daily streak pop-ups** (calls `setStreakPopupsEnabled(false)` and closes modal).
- `src/components/PreferencesScreen.tsx` (L155–L177):
  - Add two clean switch rows matching `SoundEffectsRow`:
    - **Daily streaks** (`Show streak counter in header`)
    - **Daily streak pop-ups** (`Check-in banner on first meal each day`, disabled/hidden when `Daily streaks` is off)

**Verification:**
- Unit tests for `streakPreferences.ts` and `TrackingStreaks` (verify modal does NOT auto-open when `streakPopupsEnabled === false`, header hides counter when `showStreaks === false`).

---

### 5. Remove AI Meal Photo Scanning (Keep Barcode Scanning 100% Functional)

**Goal:** Remove AI meal photo estimation entry points until that workflow is production-ready, while preserving full barcode scanning and keeping low-level image-downscaling utilities for Nutrition Label OCR.

**Files to modify:**
- `src/components/QuickLogScreen.tsx` (L197–L237):
  - Remove the `"Photo"` button in `LogActions`, leaving a clean 2-column action bar: **Scan barcode** and **Talk to Mike**.
- `src/components/SearchScreen.tsx` (L40, L97–L104, L501–L584):
  - Remove the `"Snap meal photo · AI estimate"` trigger (`data-testid="search-photo-estimate"`), `estimatorOpen` state, `autoPhoto` effect, and `<FoodPhotoEstimator>` mounting.
  - Keep `<BarcodeScan>` and the barcode camera button (`aria-label="Scan barcode"`) completely untouched and prominent.
- `src/state/AppStateContext.tsx` (L124, L235–L237, L476–L490):
  - Remove `autoPhoto` and `consumeSearchAutoPhoto` from search state and actions (keep `autoScan` and `consumeSearchAutoScan` intact).
- `native/ios/App/App/Info.plist` (L27–L30):
  - Update `NSCameraUsageDescription` and `NSPhotoLibraryUsageDescription` to accurately describe scanning product barcodes and photographing nutrition facts labels (removing claims about on-device meal portion estimation).
- `src/styles/app.css`:
  - Adjust `.ql-log-actions` grid from 3 columns to 2 equal columns so `Scan` and `Talk to Mike` sit cleanly balanced.
- Tests:
  - Audit and update/skip tests in `tests/` that explicitly click `search-photo-estimate` or `Photo` in `QuickLogScreen`, while running all barcode unit & E2E suites to confirm zero regressions.

---

### 6. Meal-Group Three-Dots (`•••`) Menu: Copy Meal From Any Day + Add Custom Meal (Ingredients vs. Quick P/C/F)

**Goal:** Put fast meal-level power tools directly on every Diary meal header (`Breakfast`, `Lunch`, `Dinner`, `Snacks`) via a clean `•••` button beside `+`.

**Files to create / modify:**
- `src/lib/storage.ts`:
  - Add optional `customRecipes?: CustomRecipe[]` to `PersistedState` (backward-compatible with existing `bloom:v1`):
    ```ts
    export interface CustomRecipeIngredient {
      foodId: string;
      grams: number;
      name: string;
    }
    export interface CustomRecipe {
      id: string;
      name: string;
      servings: number; // default 1
      ingredients: CustomRecipeIngredient[];
      createdAt: number;
    }
    ```
  - Support editable quick-macro entries cleanly: represent quick-macro entries either as a lightweight `CustomFood` with `quickMacro: true` (so `getFoodResolver`, `computeTotals`, `NutrientsScreen`, and `PortionScreen` work seamlessly with `null` micronutrients!) OR a dedicated `quickMacros` payload on `DiaryEntry` with direct edit UI when tapped. **Recommended:** store `quickMacro: true` on a dedicated `CustomFood` record (hidden from global `All foods` clutter, editable inline when tapped in Diary) so every downstream nutrition/export/HealthKit calculation works automatically with zero special-case divergence.
- `src/state/AppStateContext.tsx`:
  - Add actions: `saveCustomRecipe`, `removeCustomRecipe`, `updateCustomFood` (so editing a quick-macro entry updates its P/C/F/kcal in place!), and `clearMealEntries` (removes all entries for `{ date, meal }` with full batch Undo in `toast.restoreRemoved`).
- `src/components/DiaryScreen.tsx` (`MealGroup`, L227–L276):
  - Add a 44×44pt `•••` (`more`) icon button next to the `+` button on each `MealGroup` header (`aria-label="More options for {label}"`, `aria-haspopup="menu"`).
  - Menu items (opened as an accessible bottom sheet / popover):
    1. **Repeat yesterday's {Meal}** *(shown when yesterday has `>= 1` entry in that meal slot; 1-tap copies all items into current `date` & `meal` with fresh `addedAt: Date.now()` + Undo toast).*
    2. **Copy meal from another day…** → opens `CopyMealSheet`.
    3. **Add custom meal…** → opens `CustomMealChoiceSheet`.
    4. **Clear {Meal}** *(shown only when `entries.length > 0`; destructive crimson text, full Undo).*
- Create `src/components/CopyMealSheet.tsx`:
  - Shows a date picker + scrollable list of recent logged days/meals (grouped by date, showing item names, item count, and total kcal).
  - Lets the user filter by same meal slot (default) or all meals, preview items (with checkboxes to optionally exclude an item before copying!), and tap **Copy to {Meal} · {Target Date}**.
- Create `src/components/CustomMealSheet.tsx`:
  - **Step 1 (Choice prompt):** *"Add custom meal to {Meal}"* with two clear cards:
    - **Add all ingredients** — *"Search and combine foods into a meal (optionally save for reuse)."*
    - **Just enter protein, carbs & fat** — *"Fast macro-only log when you know the numbers."*
  - **Step 2A (Ingredients builder):** Meal name input, inline search + portion picker to add 1..N ingredients, live macro + kcal + micronutrient total preview, servings divisor, toggle **"Save to My meals for later"**, and **Log to {Meal}** (logs ingredients as entries in `saveEntries` so individual items remain editable, or as a saved custom meal).
  - **Step 2B (Quick P/C/F form):** Optional label (defaults to `Quick {Meal}`), numeric inputs for **Protein (g)**, **Carbs (g)**, **Fat (g)**, and **Calories (kcal)** (auto-computed live as `4*P + 4*C + 9*F` unless user types a custom calorie override). Explicit honesty note: *"Vitamins & minerals stay unrecorded (—)."* Tapping a logged quick-macro row in Diary reopens this form to edit P/C/F/kcal directly!

**Verification:**
- Unit tests for `CustomRecipe` persistence/sanitization, quick-macro calorie auto-calculation & edit-in-place, and copy-meal date/slot logic.
- Playwright E2E: tap `•••` on Breakfast → test Repeat yesterday, Copy from another day, Add custom meal (both Ingredients and Quick P/C/F paths), and tap logged Quick P/C/F row to edit macros.

---

### 7. Fourth Goal Mode ("Track Only") + Haptic Ticks on Gain/Lose Sliders

**Goal:** Add a pressure-free **"Track only"** mode with no weight/calorie-countdown framing, and deliver crisp tactile haptic ticks on every slider step under Cut / Gain.

**Files to modify:**
- `src/lib/nutritionTargets.ts` (L56–L64, L128–L182, L248–L340):
  - Extend `export type WeightGoal = "cut" | "maintain" | "gain" | "track-only";`
  - Add 4th option to `WEIGHT_GOALS`:
    `{ id: "track-only", label: "Track only", hint: "Log food & nutrients · no calorie or weight target" }`
  - In `estimateNutritionTargets(profile)`: return `null` when `profile.goal === "track-only"` (so no weight-goal deficit/surplus or target countdown is imposed).
- `src/lib/nutrientReference.ts`:
  - Update `cleanProfile` validation to accept `"track-only"` and strip `goalDeltaKg` / `goalPaceKgPerWeek` when `goal === "track-only"`.
- `src/components/nutrition-setup/NutritionSetup.tsx` (L1060–L1156) & `src/components/nutrition-setup/NutritionProfileForm.tsx`:
  - Support `"track-only"` in `chooseGoal` and `profileFromDraft` (persist `goal: "track-only"` explicitly, distinct from `"maintain"`).
  - When `goal === "track-only"`, hide `WeightGoalWheel` and `GoalPacePanel` and show a calm note: *"Mike will show what you've eaten and your vitamin/mineral coverage without a calorie target."*
- `src/components/diaryNutrientPreviewModel.ts` & `src/components/DiaryNutrientPreview.tsx`:
  - Add `trackOnly: boolean` (`profile.goal === "track-only"`) to `CaloriesLeftModel` / `DiaryNutrientPreview`.
  - When `trackOnly` is true:
    - Heading reads **Calories today** (never *"Calories left"* or *"Calories over"*).
    - Primary number shows eaten kcal (`1,420 kcal` or `—`), hiding the target bar/over-target state.
    - Macro columns show eaten grams (`Protein 92 g`, `Carbs 140 g`, `Fat 48 g`) without `/ target` pressure, while Micronutrient score continues against FDA DV / DRI references.
  - Same neutral presentation in `PinnedSummary` (`1,420 kcal`).
- **Haptic ticks on sliders:**
  - `src/components/nutrition-setup/GoalPacePanel.tsx` (L150–L160):
    - Track `lastTickValueRef` (initialized to `paceKgPerWeek`).
    - On `onChange`, if `next !== lastTickValueRef.current`, update ref and call `haptic("selection")` + `cue("tick", { haptics: false })` (and fire `haptic("light")` when entering/leaving the Recommended zone band).
  - `src/components/nutrition-setup/WeightGoalWheel.tsx` (L134–L148, L207–L212):
    - In `applyIndex`, call `haptic("selection")` directly alongside `cue("tick", { haptics: false })` so tactile ticks ALWAYS fire on iOS even if sound effects are muted (while still respecting `prefers-reduced-motion`).
    - In `onPointerMove`, compute live crossed tick index during mouse/pointer drags too and fire step updates as ticks pass rather than waiting for `endDrag`.

**Verification:**
- Unit tests for `estimateNutritionTargets` and `buildCaloriesLeft` under `goal: "track-only"`.
- Unit test verifying `haptic("selection")` fires on every distinct step change in `GoalPacePanel` and `WeightGoalWheel` (and does not double-fire for unchanged values).

---

### 8. Gemini Vision Nutrition-Label OCR for Unknown Barcodes + Verification Queue to Global DB

**Goal:** When a scanned barcode isn't found, prompt the user to snap a photo of the Nutrition Facts label, parse it via Gemini Vision to pre-fill a custom food (with the barcode attached), save it immediately to their custom foods, and queue it in Supabase for admin cross-referencing and promotion into the verified shared barcode database.

**Client & Edge Function files to create / modify:**
- `src/lib/storage.ts` & `src/lib/foods.ts`:
  - Extend `CustomFood` with optional `brand?: string`, `gtinUpc?: string`, `sourceLabelPhotoScanned?: boolean`, and additional FDA Nutrition Facts micronutrients (`potassium`, `sodium`, `vitaminA`, etc., optional & `null` when unlisted).
  - Update `customToFood` in `src/lib/foods.ts` to carry `brand` and `gtinUpc` onto the resulting `Food`.
- `supabase/functions/mike-chat/labelOcr.ts` *(new)* & `supabase/functions/mike-chat/index.ts`:
  - Add `kind: "label_ocr"` route (sharing `MAX_VISION_BODY_BYTES` and `normalizeVisionRequest` image validation).
  - Strict Gemini Vision JSON schema (`LABEL_OCR_SCHEMA`) extracting:
    - `name`, `brand`
    - `servingAmount`, `servingUnit` (`g`, `ml`, `oz`, `cup`, `tbsp`, `tsp`, `piece`, `bar`, `scoop`, `slice`, `serving`), `servingGrams` (explicit gram/ml weight printed in parentheses on label, e.g. `(55g)` → `55`; `null` if absent)
    - `perServing`: `energy`, `protein`, `carbohydrates`, `totalFat`, `fiber`, `calcium`, `iron`, `magnesium`, `potassium`, `sodium`, `vitaminA`, `vitaminC`, `vitaminD`, `vitaminB12`, `folateDfe` (each `number | null`, explicit instruction: **return `null` for any nutrient not printed on the label; return `0` ONLY if the label explicitly prints `0`**; convert `% DV` only when absolute amount is not printed and flag `convertedFromDv: string[]`).
    - `confidence` (`0..1`) + `warnings: string[]` (e.g., blurry label, serving grams missing).
- `src/lib/labelOcr.ts` *(new)*:
  - Client wrapper calling `downscalePhoto()` (`src/lib/geminiVision.ts`) → `mike-chat` `{ kind: "label_ocr", image, gtinUpc }` → sanitizes output into a `CustomFoodScreen` draft (rejecting negative/NaN values, preserving `null` for unknown).
- `src/components/BarcodeScan.tsx` (L228–L239):
  - On `page === "not-found"`, render a clear action card:
    - Heading: **"We don't have this barcode yet"** (showing `digits`).
    - Body: *"Take a photo of the Nutrition Facts label and Mike will fill it in for your custom foods."*
    - Primary button: **Take photo of nutrition label** (triggers camera/photo picker → shows scanning progress → hands pre-filled draft + `gtinUpc: digits` to `CustomFoodScreen`).
    - Secondary buttons: **Enter label manually**, **Search foods**, **Scan again**.
- `src/components/CustomFoodScreen.tsx`:
  - Accept pre-filled draft with `gtinUpc`, `brand`, `ocrWarnings`, and optional **"Submit to help improve Mike's barcode database"** opt-in toggle (default checked with clear disclosure: *"Your label numbers — never your diary — are sent for review before being added for everyone."*).
  - On save:
    1. Save immediately to local `customFoods` (works offline & as guest!).
    2. If `gtinUpc` is present and opt-in is enabled, fire a non-blocking POST to Supabase submission endpoint (`kind: "barcode_submit"` or REST insert into `barcode_label_submissions`). Failure never blocks local save.
- `src/lib/barcodeLookup.ts`:
  - Update lookup priority:
    1. Local `customFoods` matching `gtinUpc` (user's own custom/scanned foods always win, 100% offline!).
    2. Bundled `BRANDED_FOODS` + local `rememberedCache`.
    3. **Verified shared Supabase table (`verified_barcode_foods`)** via `VITE_BARCODE_LOOKUP_URL` / Supabase public read endpoint.
    4. Online USDA FoodData Central + Open Food Facts (`lookupBarcodeOnline`).

**Supabase Migration & Admin Verification Workflow (Postgres Best Practices):**
- Create `supabase/migrations/202612020007_barcode_label_submissions.sql`:
  - **`public.barcode_label_submissions`** (staging queue for admin cross-referencing):
    - `id uuid primary key default gen_random_uuid()`
    - `gtin_upc text not null` (canonicalized digits, `check (gtin_upc ~ '^[0-9]{8,14}$')`)
    - `submitted_by uuid references auth.users(id) on delete set null`
    - `name text not null`, `brand text`, `serving_grams numeric not null check (serving_grams > 0)`, `serving_label text not null`
    - `per_serving jsonb not null` (only finite non-negative numbers; omitted/null = unknown)
    - `ocr_metadata jsonb` (confidence, warnings, `convertedFromDv`)
    - `status text not null default 'pending' check (status in ('pending','approved','rejected','duplicate'))`
    - `reviewer_notes text`, `reviewed_by text`, `reviewed_at timestamptz`
    - `created_at timestamptz not null default now()`
    - Indexes: `create index barcode_submissions_status_created_idx on public.barcode_label_submissions (status, created_at desc);` and `create index barcode_submissions_gtin_idx on public.barcode_label_submissions (gtin_upc);`
    - **RLS:** Enable RLS. Allow `INSERT` (authenticated or via Edge Function with rate-limit + validation); users may `SELECT` only their own rows (`(select auth.uid()) = submitted_by`); `UPDATE`/`DELETE` and full queue `SELECT` are `service_role` only.
  - **`public.verified_barcode_foods`** (promoted, cross-referenced global catalog):
    - `id uuid primary key default gen_random_uuid()`
    - `gtin_upc text not null unique check (gtin_upc ~ '^[0-9]{8,14}$')`
    - `name text not null`, `brand text`, `serving_grams numeric not null check (serving_grams > 0)`, `serving_label text not null`
    - `per_100g jsonb not null`, `servings jsonb not null`
    - `source_submission_id uuid references public.barcode_label_submissions(id) on delete set null`
    - `verified_at timestamptz not null default now()`, `updated_at timestamptz not null default now()`
    - **RLS:** Enable RLS. Public `SELECT` policy (`using (true)`) for fast global barcode lookups; `INSERT`/`UPDATE`/`DELETE` restricted exclusively to `service_role`.
  - **SQL helper function `public.promote_barcode_submission(...)`** (executable by `service_role` only): converts reviewed `per_serving` → `per_100g` (`(val / serving_grams) * 100`), upserts into `verified_barcode_foods`, marks submission `approved`, and marks matching pending duplicates for the same `gtin_upc` as `duplicate`.
  - Add RLS regression test in `supabase/tests/rls_barcode_submissions.sql` verifying anon/authenticated users cannot tamper with `verified_barcode_foods` or read other users' pending submissions.

**Verification:**
- Unit tests for `labelOcr.ts` parser (strict `null` vs `0`, invalid JSON fallback), `barcodeLookup` priority order (local custom food with `gtinUpc` resolves immediately offline), and Edge Function `kind: "label_ocr"` schema tests.

---

### 9. Pivot "Talk to Mike" to Voice-First Food Logging (Q&A Still Supported)

**Goal:** Make talking to Mike primarily a frictionless voice/text food logger (*"I had two scrambled eggs, two pieces of sourdough toast with butter, and black coffee"*), while keeping his nutrition Q&A and meal-idea answers available whenever the user asks a question.

**Native iOS Voice Capture:**
- Create `native/ios/App/App/MikeSpeechPlugin.swift`:
  - Bridges `MikeSpeech` (`availability`, `requestPermission`, `startListening`, `stopListening`, `cancelListening`) using `SFSpeechRecognizer` + `AVAudioEngine` with `requiresOnDeviceRecognition` when supported and live partial transcript events (`notifyListeners("transcript", ["text": ..., "isFinal": ...])`).
  - Handles audio session cleanup cleanly (`AVAudioSession.Category.playAndRecord` → deactivate on stop so background music resumes).
- Register `bridge?.registerPluginInstance(MikeSpeechPlugin())` in `native/ios/App/App/SceneDelegate.swift` (L273–L279).
- Add `MikeSpeechPlugin.swift` to `native/ios/App/App.xcodeproj/project.pbxproj`.
- Add `NSMicrophoneUsageDescription` and `NSSpeechRecognitionUsageDescription` to `native/ios/App/App/Info.plist`.
- Create `src/lib/nativeSpeech.ts`:
  - Unified TypeScript wrapper: uses `window.Capacitor.Plugins.MikeSpeech` on native iOS, falls back to browser `SpeechRecognition` / `webkitSpeechRecognition` on web, and degrades cleanly to text/keyboard dictation when unavailable.

**Logging-First Intent Parsing & Honest USDA Resolution:**
- Create `supabase/functions/mike-chat/foodLogParser.ts` and wire into `supabase/functions/mike-chat/index.ts` (new `kind: "voice_log"` or integrated into primary chat dispatch):
  - System prompt prioritizes detecting food-logging utterances vs. questions/recipe requests.
  - For food logging, outputs structured JSON:
    ```json
    {
      "intent": "log_food",
      "mealSlot": "breakfast | lunch | dinner | snacks | null",
      "items": [
        { "spoken": "two scrambled eggs", "query": "eggs, scrambled", "quantity": 2, "unit": "large egg", "estimatedGrams": 100, "confidence": 0.92 }
      ],
      "reply": "Got it — check these portions for Breakfast and tap Log."
    }
    ```
  - **Strict honesty invariant:** The model NEVER generates calorie or nutrient numbers. Every parsed item is matched client-side against Mike's real food resolver (`usualFoods` → `customFoods` → offline USDA catalog → `onlineFoodSearch`), scaling real verified nutrition to `estimatedGrams` (or matching serving unit via `portionUnits.ts`).
- Update `src/lib/mikeChat.ts`:
  - Add fast local food-log intent detection (`I had…`, `I ate…`, `just had…`, `log…`, `for breakfast/lunch/dinner…`, or bare food+quantity phrases like `2 eggs and a banana`) ahead of recipe/education fallbacks, with an offline deterministic parser fallback when cloud AI is offline/unconfigured!
  - Preserve full Q&A, nutrient-gap analysis, and recipe coaching whenever the user asks a question (`What am I low on?`, `How much protein did I eat?`, `High-iron dinner ideas`).

**Voice-First Chat UI:**
- Update `src/components/MealIdeasSection.tsx` (and extract a dedicated `VoiceFoodLogCard.tsx`):
  - Add a prominent, tactile **Microphone button** in `ChatComposer` with unmistakable active-listening UI (animated level indicator, live partial transcript, explicit **Stop** / **Cancel** controls, haptic feedback on start/stop).
  - Update default title/placeholder & starter prompts to logging-first:
    - Placeholder: *"Tell Mike what you ate, or ask a question…"*
    - Starter chips: *"Log my breakfast"*, *"I had chicken, rice, and broccoli"*, *"What nutrients am I low on?"*
  - Render `VoiceFoodLogCard` inside Mike's reply turn:
    - Meal slot pill selector (`Breakfast` / `Lunch` / `Dinner` / `Snacks`, inferred from spoken slot or current time of day, always editable).
    - Editable rows for each matched food: checkbox, matched name + source, compact `P · C · F` + kcal, `- / +` gram/serving stepper, and **Swap** button (mini search picker to swap just that one food without redoing the sentence).
    - Unmatched items stay unchecked with a **Search** or **Quick P/C/F** button.
    - Primary CTA: **Log {N} items to {Meal}** → commits via `saveEntries` with Undo toast and marks the card `"Logged"`.

**Verification:**
- Unit tests for local + cloud `foodLogParser` matching, usual-food preference, and Q&A passthrough.
- Playwright E2E: type/mock-speak `"I had 2 scrambled eggs and a banana for breakfast"`, verify confirmation card renders real USDA numbers (never fabricated), swap/adjust grams, tap Log, verify entries appear in Diary with timestamps and compact macros.

---

### 10. Export Data in Settings (CSV + Full JSON Backup/Restore)

**Goal:** Give users complete ownership of their data directly from Settings — zero lock-in, working smoothly on both iOS and Web.

**Files to create / modify:**
- Create `src/lib/dataExport.ts`:
  - `buildDiaryCsv(state, getFood)`: generates RFC-4180 escaped CSV with columns `date, time, meal, food_name, brand, source, grams, energy_kcal, protein_g, carbohydrates_g, total_fat_g, fiber_g, ...all tracked vitamins/minerals`. Leaves `null` nutrients as empty cells (never `0`).
  - `buildBackupJson(state, profile, bodyMetrics)`: versioned JSON bundle (`schemaVersion: 1`, `exportedAt`, `app: "mike"`, `state: bloom:v1`, `profile`, `weightLog`, `dayContext`).
  - `parseBackupJson(rawText)`: strict validator/sanitizer (reusing `storage.ts` sanitization) that returns a preview summary (`X diary entries, Y custom foods, Z recipes`) before restoring.
- Native iOS Share Sheet bridge:
  - Create `native/ios/App/App/MikeSharePlugin.swift` with `shareFile({ filename, mimeType, content })`: writes UTF-8 content to `FileManager.default.temporaryDirectory`, presents `UIActivityViewController` (Save to Files, AirDrop, Mail, Notes), cleans up temp file on completion.
  - Register `MikeSharePlugin()` in `native/ios/App/App/SceneDelegate.swift` and add to `native/ios/App/App.xcodeproj/project.pbxproj`.
  - Create `src/lib/nativeShare.ts`: calls `MikeShare.shareFile` on iOS, falls back to `navigator.share({ files })` or `<a download>` Blob download on desktop/mobile web.
- Create `src/components/DataExportPanel.tsx` & wire into `src/components/PreferencesScreen.tsx` (and link from `src/components/AccountScreen.tsx`):
  - Add an **Export & backup data** row under Settings (`PreferencesScreen.tsx`).
  - Subpage actions:
    - **Export Diary (CSV)** — *"Spreadsheet of every meal, macro, and vitamin/mineral for your doctor or coach."* (with date range selector: Last 30 days / All time).
    - **Export Full Backup (JSON)** — *"Complete backup of your diary, custom foods, recipes, and settings."*
    - **Restore from Backup (JSON)** — file picker with preview count + confirm merge/replace dialog.

**Verification:**
- Unit tests for CSV escaping (commas, quotes, newlines), `null` vs `0` formatting, JSON round-trip export/import validation, and corrupt-file rejection.

---

### 11. Full HealthKit Integration (Real Weight & Sleep in `BodyTiles` + 7-Day Trend + Life Context + Day Reset Hour)

**Goal:** Replace the `Sleep: — No data yet` and `Weight: — No data yet` placeholders in `BodyTiles` with real Apple Health data, smoothed 7-day weight trends, humane life-context tags, and a configurable day-cutoff hour for night-shift users.

**Native iOS HealthKit (`native/ios/App/App/MikeHealthPlugin.swift` + `Info.plist`):**
- Add `HKQuantityTypeIdentifier.bodyMass` and `HKCategoryTypeIdentifier.sleepAnalysis` to `typesToRead` in `requestAccess`.
- Update `NSHealthShareUsageDescription` in `native/ios/App/App/Info.plist` to explicitly include body weight and sleep analysis.
- Add two new bridged methods in `pluginMethods`:
  1. `bodyWeightHistory({ days })` → queries `HKQuantityTypeIdentifier.bodyMass` over the past `days` (default `30`, max `90`), groups by local day (taking the latest sample per day in `kg`), and returns `{ samples: [{ date: "YYYY-MM-DD", kg: Double, recordedAtIso: String }] }` (empty array if no data; never invents 0).
  2. `sleepDuration({ date })` → queries `HKCategoryTypeIdentifier.sleepAnalysis` across the overnight window (`18:00` prior local day through `14:00` on `date`), filters to actual asleep states (`.asleepCore`, `.asleepDeep`, `.asleepREM`, `.asleepUnspecified` — excluding `.inBed` and `.awake`), merges overlapping intervals from multiple devices (e.g., Apple Watch + iPhone) so hours are never double-counted, and returns `{ minutes: Int | null }`.

**Web Bridge, Trend Math & Storage:**
- `src/lib/appleHealth.ts`:
  - Extend `MikeHealthPlugin` interface with `bodyWeightHistory?` and `sleepDuration?`.
  - Add `readAppleHealthWeightHistory(days = 30)` and `readAppleHealthSleep(date)`.
- Create `src/lib/bodyMetrics.ts`:
  - Local manual weigh-in store (`bloom:weight-log:v1`: `[{ date, kg, recordedAt }]`) so users without a smart scale or on web can log weight too.
  - `mergeWeightSeries(healthSamples, manualSamples)`: merges by date (latest timestamp wins).
  - `computeWeightTrend(series, targetDate)`: computes a 7-day smoothed moving average + delta vs. 7 days prior (returns `null` when insufficient readings — never fabricates a trend).
  - Per-day life-context tags (`bloom:day-context:v1`, `Record<string, DayContextTag[]>` where `DayContextTag = "cycle" | "sick" | "travel" | "postpartum"`).
- `src/lib/dates.ts` & `src/lib/trackingStreaks.ts`:
  - Add configurable **Day reset hour** (`0` = midnight default, options `0..5` AM) stored in `mike:day-cutoff-hour:v1` (`getDayCutoffHour()`, `setDayCutoffHour(hour)`).
  - Update `localDateKey(date, cutoffHour = getDayCutoffHour())`: when local time is before `cutoffHour`, attribute the entry to the previous calendar date; update `nextStreakBoundary()` in `src/lib/trackingStreaks.ts` to respect `cutoffHour`.

**UI Integration:**
- `src/components/DiaryNutrientPreview.tsx` (`BodyTiles`, L219–L249) & `src/components/DiaryScreen.tsx`:
  - Replace hardcoded `— No data yet` tiles with live data:
    - **Sleep tile:** shows formatted duration (e.g., `7h 24m` for selected day, or `—` when no sample exists) with source caption (`Apple Health`).
    - **Weight tile:** shows latest weight in user's Imperial/Metric unit (`168.4 lb`) + calm 7-day trend caption (`7d avg 168.9 lb`, or `Tap to log` when empty). Tapping opens a compact `WeightLogSheet` to add a manual weigh-in or view recent entries.
  - Add a subtle, optional **Day context** pill bar beneath `BodyTiles` (or inside a lightweight `"Note about today"` trigger) to toggle `Cycle`, `Sick`, `Travel`, or `Postpartum` tags for the selected day — passed into Mike's chat context so coaching stays empathetic.
- `src/components/PreferencesScreen.tsx`:
  - Add **Day resets at** selector (`Midnight (12:00 AM)` through `5:00 AM`) for night-shift users.
- `src/components/nutrition-setup/AppleHealthPanel.tsx`:
  - Update connection copy to list all synced signals clearly (Active & resting energy, workouts, body weight, sleep — read-only unless meal write is explicitly enabled).

**Verification:**
- Unit tests for overlapping sleep interval merging (Apple Watch + iPhone double-count guard), 7-day weight trend calculation, `localDateKey` with `cutoffHour = 3` (2:30 AM maps to yesterday, 3:05 AM maps to today), and `BodyTiles` rendering across disconnected / empty / populated states.

---

## Pitfalls & Gotchas to Watch During Implementation

1. **Xcode project registration (`project.pbxproj`):** Adding `MikeSpeechPlugin.swift` and `MikeSharePlugin.swift` inside `native/ios/App/App/` is NOT enough — both files must also be added to `native/ios/App/App.xcodeproj/project.pbxproj` AND registered via `bridge?.registerPluginInstance(...)` in `SceneDelegate.swift` (`capacitorDidLoad()`), otherwise Xcode Cloud builds will fail or `window.Capacitor.Plugins` will miss them.
2. **Apple App Review privacy strings (`Info.plist`):** Adding microphone/speech recognition, HealthKit weight/sleep, and cloud label OCR requires accurate `NSMicrophoneUsageDescription`, `NSSpeechRecognitionUsageDescription`, `NSHealthShareUsageDescription`, and `NSCameraUsageDescription` strings — stale claims like *"No photos leave your device"* when using Gemini Label OCR will trigger App Review rejection.
3. **WKWebView file export:** Standard `<a download>` links often do nothing inside iOS `WKWebView`. The native `MikeSharePlugin` (`UIActivityViewController`) is essential for Export Data to actually work on iPhone.
4. **Sleep double-counting in HealthKit:** Multiple sources (Apple Watch + iPhone + third-party trackers) frequently write overlapping `sleepAnalysis` intervals. Interval union/merging in Swift is mandatory before summing minutes.
5. **Existing test suite impact:** Removing forced sign-up gates (`CustomFoodScreen` auth gate, `FirstMealResult` `requiresAccount`) and removing `search-photo-estimate` will intentionally break existing regression tests written for those old behaviors; update those specs deliberately rather than silently skipping them.
6. **Backward compatibility of `bloom:v1`:** Every new field in `PersistedState` (`customRecipes`, `CustomFood.gtinUpc`, `CustomFood.brand`, `CustomFood.quickMacro`, `NutritionProfile.goal = "track-only"`) must be optional and safely sanitized in `loadState()` / `cleanProfile()` so existing users' stored diaries load cleanly.
7. **Supabase RLS & anonymous/guest submissions:** Never allow public writes directly to `verified_barcode_foods` or public reads of unverified `barcode_label_submissions` — keep all user submissions in the pending staging table until explicitly promoted via `service_role`.

---

## Standard Verification Gate (Run After Each Phase)

```sh
npm run typecheck
npm run build
npm test
npm run e2e
```
And after Phases 4 & 5 (native iOS changes):
```sh
cd native && npm run bundle:build && npx cap sync ios
# Build iOS target in Xcode / xcodebuild to verify Swift compilation & Info.plist
```
