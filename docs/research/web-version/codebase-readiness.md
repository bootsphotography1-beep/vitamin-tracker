# Mike — desktop/web adaptation: codebase readiness audit (WEB-04)

Date: 2026-12-03 · Method: read-only source inspection. Nothing was run, built or opened in a browser.

**Evidence labels.** **[code]** means I read it in source. **[infer]** means I reasoned from source and did not observe it. Nothing in this file is **[runtime]**: no behaviour was observed. Treat every [infer] row as a hypothesis to check in a browser.

**Not inspected, by scope.** `vite.config.ts`, `native/`, `.env*`, the Supabase function bodies, the vault, and `docs/plans`. `package.json` was read only for scripts and dependencies.

---

## 0. Bottom line

The repo is more desktop-ready than PRODUCT.md implies. PRODUCT.md (§Platform, §Operating Context) says "ios" and iPhone portrait only. In code, a separate desktop shell already exists. `App()` switches on `(min-width: 1024px)` at `src/App.tsx:84` and `:240`. That shell is a 3-column grid with a left rail, a main column and a right "Today so far" panel (`App.tsx:1139-1200`, `src/styles/app.css:1974-2085`).

- **Reusable screens.** The same screens (Diary, Search, Portion, Quick Log, Custom Food, Nutrients, Preferences and others) are mounted in both shells. They share one reducer and one `localStorage` payload.
- **What is missing is polish.** There is no URL routing, no cross-tab storage sync, no hover/pointer pass, and uneven modal semantics across sheet surfaces.
- **No cloud sync of diary data exists.** The Supabase schema has diary tables, but the client does not read or write them. That is the largest scope question for a web version.
- **Hosting.** Nothing in the repo deploys the Vite app. The two hosting files cover only the `landing/` beta page.

---

## 1. Navigation, routing and state

| Finding | Evidence | Label |
|---|---|---|
| **There is no URL router.** The current screen is `state.view`, a string union of 13 values. | `src/state/AppStateContext.tsx:26-39` | code |
| No `react-router` or similar in dependencies. The only `history` use is `replaceState` to scrub Supabase auth tokens out of the URL hash. | `package.json` (deps list); `src/lib/supabaseAuth.ts:392-394` | code |
| The only other URL reads are `#<hash>` on the Help screen and the `?splash=1` and `?pause=1` debug params. | `src/components/HelpFaqScreen.tsx:67`; `src/components/ColdStartSplash.tsx:32`; `src/components/LogToRingMotion.tsx:56` | code |
| **Consequence.** Refresh and a bookmarked app URL enter the default app flow. A browser Back press follows browser history. Direct links to a Trends view or nutrient detail are unavailable. | Follows from the rows above. | infer |
| Beyond `view`, the "route" is composed from overlay flags: `search.open`, `portion`, `customOpen`, `quickLog.open`, `nutrientDetail`, `mealIdeaKey` and `mikeChatOpen`. | `AppStateContext.tsx:124-192`, `:536-558` | code |
| The `navigate` reducer resets most of those flags (portion, search, nutrientDetail, mikeChat) on every navigation. | `AppStateContext.tsx:536-558` | code |
| **Nav model on phone.** Three tabs (Today, Trends, Mike) in a floating glass dock, plus a separate "+" that opens Quick Log. | `src/components/navItems.ts:15-23`; `AppShell.tsx:411-461` | code |
| "You"/Settings is reached from the header avatar. Rhythm, reminders, account, signin, education, timing and help sit under Settings. | `navItems.ts:13-14`; `App.tsx:425-440`; `AppShell.tsx:464-471` | code |
| **Nav model on desktop.** A left rail with four buttons (Today, Trends, Mike, You). It is a separate hard-coded list and does not reuse `NAV_ITEMS`. | `App.tsx:1174-1200` | code |
| Rail active state is `state.view === t.view` only. On any sub-view (account, help, mealIdea and the rest) no rail item is highlighted. The phone dock does highlight Mike for `dailyPlan`/`mealIdea` (`AppShell.tsx:469`). | `App.tsx:1190`; `AppShell.tsx:467-471` | code |
| **Phone-only gestures are tied to routing.** The pager (`PRIMARY_TABS`, `useInteractiveTabSwipe`, `RouteBlend`, `TabPeek`) and edge-swipe-back exist only in `MobileApp`. | `App.tsx:267-530`, `:959`, `:966-1009` | code |
| Desktop has no equivalent back affordance in the shell. Whether each overlay screen carries its own in-page close or back button needs checking. | `App.tsx:1107-1137` (`PageContent` has no chrome) | infer |
| **Possible routing gap.** `View` includes `"dailyPlan"` and `closeMealIdea` sets `view: "dailyPlan"`. Neither `MobileBaseContent` nor `PageContent` has a `dailyPlan` case; both fall through to `default: <DiaryScreen/>`. | `AppStateContext.tsx:36`, `:1051-1052`; `App.tsx:1082-1104`, `:1114-1136` | code (gap), infer (user-visible effect) |
| Runtime check suggested: open a Meal idea, then close it, and see what renders. | — | — |
| **Shell swap at 1024 px.** `FirstMealHost` renders `<DesktopApp/>` or `<MobileApp/>` as alternates. Resizing across 1024 px unmounts one tree and mounts the other. | `App.tsx:240` | code |
| Reducer state survives the swap, but component-local `useState` (open menus, in-progress form text, scroll position) does not. | `App.tsx:240` | infer |
| **Width is the only form-factor signal.** The 1024 px query is width-only, with no pointer or height check. | `App.tsx:84`, `:1283-1296` | code |
| An iPad in landscape (≥1024 pt) in the Capacitor shell would get the desktop layout. `ScoreRing3D.tsx:203` mentions an "iPad Simulator" case, so iPad is already a considered surface. | `ScoreRing3D.tsx:203` | code (comment), infer (consequence) |
| **State shape.** One `useReducer` in `AppStateProvider`, with the diary and the rest of persisted state inside it. | `AppStateContext.tsx:1223-1254` | code |
| Persisted slice: `diary`, `customFoods`, `customRecipes`, `preferences`, `demo`, `savedPortions`, `completedDays`, `firstMeal` and the food-log drafts. | `AppStateContext.tsx:356-371` | code |
| Everything else (view, search, toast, rewards, motion) is transient and not persisted. | `AppStateContext.tsx:220-255` | code |
| Other providers wrap it: `MikeCustomizationProvider`, `WeeklyMealPlanProvider`, `ReminderProvider`. `AuthProvider` sits outside `App` in `AppBootstrap`. | `App.tsx:161-173`; `src/AppBootstrap.tsx:2,48` | code |

**Implication.** A web version could keep the reducer unchanged. Adding real routes means mapping `view`, `nutrientDetail`, `search.open` and `mealIdeaKey` to URLs and back. The flag-composed overlay model makes that mapping non-trivial. `navigate` also clears overlays on purpose, so a deep link would need to set several flags at once.

---

## 2. Current width and breakpoints

| Finding | Evidence | Label |
|---|---|---|
| **The phone shell is capped at a phone column.** `.phone-shell` is `position: fixed` and starts with `max-width: 390px`. | `src/styles/app.css:1034-1035`, `:1054-1060` | code |
| A later rule raises that to `max-width: 560px`. On an 800 px window the phone shell would be a centred 560 px strip. | `app.css:2552-2553` | code (rules); infer (resulting layout) |
| **Only two `min-width` media queries exist in 18.8k lines of `app.css`**, both at 768 px. One centres `.lf-welcome` (`:6180`). The other turns the `.mike-nt-sheet` into a centred modal (`:16655-16668`). | `app.css:6180`, `:16655` | code |
| Other width queries are `max-width` 24rem, 359, 560 and 340 px. All of them are small-screen fixes. | `app.css:8593`, `:12771`, `:15539`, `:15554` | code |
| **Desktop appears at exactly one place: `min-width: 1024px` in `App.tsx`, not in CSS.** Between 561 and 1023 px the phone shell (560 px max) is shown, and tablets between 768 and 1023 px get a letterboxed phone. | `App.tsx:84`; `app.css:2553` | code, infer |
| **Desktop grid:** `216px minmax(0, 808px) minmax(0, 416px)`, `gap: var(--space-6)`, `max-width: 1480px`, centred. The three columns plus gaps and padding come to about 1480 px at their maxima. | `app.css:1974-1982` | code |
| At 1024 px the two flexible tracks must shrink. How the main column and the right panel split at 1024 to 1280 px is unobserved. | `app.css:1974-1982` | infer |
| **Rail and panel are sticky at `100vh`.** The panel has `overflow-y: auto`. The main column uses the document scroll plus `.desktop-main-inner`. | `app.css:1984-1992`, `:2055-2064`, `:2024-2036` | code |
| **Fixed pixel sizes inside content.** There are many `max-width` values of 390, 410, 430, 440, 470, 480 and 560 px on onboarding, sheets and modals. | `app.css:1035`, `:3089`, `:3099`, `:5942`, `:6420`, `:6780`, `:8775`, `:11286`, `:12219`, `:12493`, `:13943`, `:16412` | code |
| Whether each of these centres or hugs the left edge inside the 808 px main column is unobserved. | — | infer |
| **Desktop reuses `AppHeader` inside the rail.** The header is a fixed 58 px band (`.ms-header.app-header { height: 58px }`) with wordmark, streak counter and avatar, built for a 390 px-wide band. A 216 px rail is narrower. | `App.tsx:1183-1185`; `app.css:2566-2574` | code (usage); infer (fit) |
| **Unit mix.** Desktop rules use `100vh`. Phone rules use `100dvh`, `--vv-visible`, `--vv-pan` and safe-area insets. | `app.css:1981`, `:1991`, `:2028`, `:2062` vs `:1055-1058`, `:10955` | code |
| **Keyboard handling is phone-only.** The visual-viewport and keyboard logic (`--vv-pan`, `--vv-visible`, `kb-open`) is installed inside `MobileApp`, so desktop is spared it. | `App.tsx:552-857` | code |
| Anything outside the phone shell that reads `--vv-visible` still falls back to `100dvh`. That is fine on desktop. | `app.css:6669`, `:11534` | code |
| **Test coverage is phone-first.** Playwright uses `Desktop Chrome` as its device profile, but most specs set 390×844, 402×874 or the `PHONE` constant. Only a few set 1280×900. | `playwright.config.ts:10`; `tests/e2e/mike-audit-regressions.spec.ts:260`; `tests/e2e/tracking-streaks.spec.ts:167` | code |

---

## 3. Reusable surfaces versus desktop variants

**Reused on desktop as-is [code]** (`PageContent`, `App.tsx:1107-1137`):

- `SearchScreen`, `PortionScreen`, `CustomFoodScreen`, `QuickLogScreen`.
- `NutrientsScreen`, `RecommendationsScreen`, `PreferencesScreen`, `EducationScreen`, `AccountScreen`, `SigninScreen`, `MealIdeaScreen`, `HelpFaqScreen`.
- `DiaryScreen`, wrapped in `DesktopDiary` (`App.tsx:1202-1220`).

**Already desktop-specific [code]:**

- `DesktopApp`, `DesktopRail`, `DesktopDiary` and `GuidancePanel` (`App.tsx:1139-1271`). `DesktopDiary` adds "Add food" and "Create food" buttons.
- `DesktopQuickLogActions`, an inline commit bar. The phone `QuickLogActions` sit in the sticky footer (`App.tsx:1152-1164`; `app.css:2510-2520`).
- `GuidancePanel` computes totals itself and renders its own `NutrientCard` list. It does not reuse `DiaryNutrientPreview` or `NutrientMap`, so there are now two takes on the same summary.

**Phone-only, not mounted on desktop [code]:**

- `AddFoodSheet`, the full-screen slide-up modal that hosts Search, Portion, Custom food and Quick Log on phone (`App.tsx:950`; `AddFoodSheet.tsx:40-285`).
- `BottomNav` and its glass dock, `BottomActionLayer`, the route footer, `PostOnboardingHelpCoach`, `TabPeek` and the pager. On desktop, the same search, portion, custom food and quick log screens replace the whole main column instead of opening in a sheet.

**Diary, Search and Targets: what to expect in the 808 px column [infer]:**

- Search and Portion are single-column forms designed for ~390 px and will work in the wider column. They are likely to look sparse, and they take over the main column with no overlay or split view.
- Targets/Trends: the nutrient screens (`NutrientsScreen`, 233 lines) and `NutrientMap` render in the same column. `GuidancePanel` duplicates a slice of that data beside them. Those two surfaces could be reconciled into one at desktop width.
- **Gap against the design notes.** The code comment at `App.tsx:81-82` cites "design: 09 · Desktop layout". That design file was not in my allowed reads, so I could not compare the layout against it.

**Dead or stale styling risk [infer].** The desktop rules use legacy `--color-*` tokens (`--color-muted`, `--color-soft`, `--color-primary`). These alias into Stone & Tide (`app.css:116-122`, `:156`), so they resolve. But DESIGN.md §1 lists Stone & Tide tokens (`--mike-*`) as canonical and the legacy ones as compatibility aliases. New desktop CSS should use `--mike-*` directly.

**Design-token source.** PRODUCT.md "Brand Commitments" names coral and emerald as the signature accent. DESIGN.md §1 (and `app.css` §0) defines the live palette as Stone & Tide with a teal accent. DESIGN.md says legacy coral names alias to Stone & Tide. **The two notes disagree**, and a web brand pass would need to pick one. I did not resolve this.

---

## 4. Modal and sheet affordances: keyboard and mouse

**Good news [code].** Several surfaces already handle `Escape` and use real modal semantics:

- Native `<dialog>` with `showModal()`: `FoodLogDraft.tsx:42,118,181`, `PortionScreen.tsx:614,885` (`alertdialog`), `DayCompletion.tsx:72`, `BarcodeScan.tsx:60`, `DataExportPanel.tsx:249`.
- `role="dialog"` with `aria-modal="true"`: `NutrientMap.tsx:225`, `MeasureGuideSheet.tsx:87-88`, `CopyMealSheet.tsx:166-167`, `StreakCommitmentModal.tsx:88-89`, `SpotlightTutorial.tsx:200-201`, `EssentialNutrientsTutorial.tsx:533-534`, `MealIdeasSection.tsx:1540-1545`.
- `Escape` handlers: `MeasureGuideSheet.tsx:50`, `NutrientMap.tsx:214`, `WeightLogSheet.tsx:52`, `CopyMealSheet.tsx:59`, `CustomMealSheet.tsx:128`, `StreakCommitmentModal.tsx:58`, `DiaryScreen.tsx:521` (meal menu), `src/components/ui/MikeSelect.tsx:185`.

**Gaps [code unless noted]:**

1. **`AddFoodSheet` has no dialog semantics.** The sheet root has `aria-hidden` while exiting and a `data-testid`, but no `role`, no `aria-modal`, no label, no `Escape` handler and no focus trap or focus return (`AddFoodSheet.tsx:246-282`). It is a phone-only surface, so it matters for web only if it is ever mounted there. Its dismiss is touch drag only (`onTouchStart/Move/End`, `:149-223`).
2. **Several phone sheets dismiss by touch drag with no mouse equivalent.** The pull-down uses touch events. The tab pager and edge-back go through `useInteractiveTabSwipe`.
3. **Swipe-to-delete rows are touch-driven.** `SwipeableFoodRow.tsx` uses `onTouchStart/Move/End`. A visible `aria-label="Delete …"` button exists at `:286-299`. Whether that button is reachable without a swipe gesture on a mouse is unobserved. Inference: it is revealed by swipe, so a mouse user may not see it.
4. **Backdrop and scrim behaviour is mixed.** Weight-log and add-sheet backdrops are fixed full-viewport (`.mike-sheet-backdrop`, `app.css:18699-18735`; `.mike-add-sheet-backdrop`, `:10935-10948`). The bottom-sheet style (`.mike-sheet`, `width: 100%`, radius only on top) would span a whole desktop viewport. The only centred-modal treatment is `.mike-nt-sheet` at ≥768 px (`app.css:16655-16668`).
5. **Focus visibility.** There are 89 `:focus-visible` rules in `app.css`, including a global one for `button` and `a` (`app.css:1585-1589`: 2 px outline with `--color-focus`). There are also 17 `outline: none` or `outline: 0` declarations (for example `app.css:343`, `:376`, `:1395`, `:3888`, `:6697`, `:11413`). Which of those have a replacement focus style was not checked.
6. **Hover is thin.** `:hover` appears 17 times and `@media (hover: hover)` once (`app.css:15402`, Mike chat only). In TSX, only `ui/MikeSelect.tsx`, `ui/MikeMultiSelect.tsx` and `StickyActions.tsx` use mouse enter/leave. The rail has a hover style (`app.css:2015`). Touch-first styling (for example `:active` press scale in DESIGN.md §4) with no desktop cursor states is the expected result [infer].
7. **Keyboard navigation of the dock.** The dock is buttons, so it is keyboard-focusable, and activation by keyboard is handled deliberately (`AppShell.tsx:375-390`). It does not exist on desktop, where the rail replaces it. The rail buttons are plain `<button>`s with no arrow-key roving [code]. That is acceptable for a nav list; it matters only if a tablist pattern is wanted.
8. **Camera and voice.** Barcode and photo use `capture="environment"` inputs (`BarcodeScan.tsx:342`, `FoodPhotoEstimator.tsx:456`) and a `getUserMedia` path with `BarcodeDetector` or `@zxing/browser` (`barcodeCapture.ts:181`, `:348`). On desktop a file picker would show instead of a camera for the `capture` inputs [infer]. Speech uses the Web Speech API when native speech is absent (`nativeSpeech.ts:82-85`). Browser support is uneven [infer].
9. **Three.js score ring.** `ScoreRing3D.tsx` probes WebGL and has a fallback path (`:197-223`). `three@0.187.0` is a runtime dependency (`package.json`). Bundle and GPU cost on desktop is unmeasured.

---

## 5. Offline and localStorage

| Finding | Evidence | Label |
|---|---|---|
| **The actual key is `bloom:v1`**, matching PRODUCT.md. It is also duplicated as a literal in `main.tsx` (the first-launch check) and re-exported from the state module. | `src/lib/storage.ts:115`; `src/main.tsx:21`; `AppStateContext.tsx:1393` | code |
| One JSON blob holds the diary, custom foods, recipes, preferences, saved portions, completed days, onboarding state and food-log drafts. Version is the literal `1`. A different version is treated as unreadable. | `storage.ts:80-115`, `:134-146` | code |
| **Every write rewrites the entire blob** with `JSON.stringify` into `localStorage.setItem`. A failed write returns an error string and the reducer surfaces a sticky error toast. | `storage.ts:284-292`; `AppStateContext.tsx:444-449` | code |
| localStorage is about 5 MB per origin in most browsers. A long diary history plus custom data in one blob is a cap risk on web. The cap was not measured. | `storage.ts:284-292` | infer |
| **There is no `storage` event listener for `bloom:v1`.** The `storage` listeners in the repo cover other keys (streak preference, nutrition profile and others: `AppShell.tsx:177`, `PreferencesScreen.tsx:105,365`, `useNutritionProfile.ts:115,147`). `AppStateContext.tsx` has none. | grep over `src` | code |
| **Consequence for multiple tabs.** Two browser tabs would each hold their own in-memory diary. Each save merges only `completedDays` and `firstMeal` from disk (`mergeWithDisk`, `AppStateContext.tsx:401-438`), then overwrites the diary with the tab's own snapshot. Entries added in tab A can be lost when tab B next saves. | `AppStateContext.tsx:388-438` | infer (high confidence) |
| The `mergeWithDisk` comment documents a hook-versus-reducer race inside one tab. It does not describe cross-tab behaviour. | `AppStateContext.tsx:401-418` | code |
| A phone WebView has one instance, so this was never exercised there. | — | infer |
| `reloadDiary` is a read-only reload action for pull-to-refresh. It could be reused for a cross-tab refresh. | `AppStateContext.tsx:335-338`, `:1160-1170` | code |
| **Offline support in the web sense is absent.** No service worker or web manifest was found in `src`, `index.html` or `public`. | grep over `src`, `index.html`, `public` | code |
| The "works 100% offline" claim in PRODUCT.md is true of data (the food catalogue is bundled and the diary is on device). Installable-PWA offline loading is not present. | `PRODUCT.md` §Operating Context; `public/` listing | code |
| **Session and account keys** are also in localStorage: `mike:auth-session:v1` (`supabaseAuth.ts:14`) and `mike:local-accounts:v1` (`:201`). A web build would hold the Supabase session token in `localStorage`, which is readable by any script on the origin. | `supabaseAuth.ts:14`, `:201`, `:533-550` | code |
| **Bundle shape.** `main.tsx` has a fast path for fresh launches that paints a welcome and lazy-loads `AppBootstrap` (the comment says about 2.5 MB plus the offline USDA catalog). First load over a real network on web is unmeasured. | `main.tsx:25-35` | code (comment) |

---

## 6. Supabase sync and multi-device implications

**What exists [code]:**

- Server schema. Migrations define `profiles`, `preferences`, `diary_days`, `diary_entries` (with `client_entry_id` as an idempotency key, `edit_version`, soft delete, `unique (owner_id, client_entry_id)`), `diary_day_totals`, `custom_foods`, `guest_migrations`, `audit_log` and `account_deletion_jobs`. Row-level security is enabled on them (`supabase/migrations/202611150002_core_schema.sql:43-211`, `202611150003_rls.sql`). Further migrations add meal reminders, TestFlight signups and barcode label submissions. There are RLS test files in `supabase/tests/`.
- Auth client. `src/lib/supabaseAuth.ts` talks to GoTrue by plain `fetch` (`/auth/v1/signup`, `/token`, `/verify`, `/logout`, `/user`). There is no `@supabase/supabase-js` dependency in `package.json`.
- Other Supabase touch points: barcode lookup via `/rest/v1/verified_barcode_foods` (`barcodeLookup.ts:224-231`), the recipe assistant, and the `mike-chat` and `testflight-signup` edge functions.

**What does not exist [code].** A grep of `src` and `backend` for `diary_entries`, `diary_days`, `guest_migrations` and `custom_foods` returned only comments about meal reminders. **The client never reads or writes the diary tables.** The diary exists only in `bloom:v1`. PRODUCT.md says accounts are "required only when saving custom nutrition labels or cloud sync", but I found no cloud-sync code path.

**Implications for a web version:**

1. **No multi-device continuity today.** The same person on iPhone and a laptop browser would have two unrelated diaries. This is the most important product-scope fact for a web launch. If a web version is meant to complement the app, sync is new work and not an adaptation. The schema (idempotency key, `edit_version`, soft delete) looks designed for it [infer].
2. **Auth redirects are origin-aware.** `authRedirectUrl()` returns `origin + pathname` for http(s) and nothing otherwise. Email confirmation links and the web OAuth URL use `window.location` (`supabaseAuth.ts:299-305`, `:505-514`). The callback reads tokens from the URL hash once and strips them (`:372-395`). The native path uses a `mike://auth-callback` scheme with PKCE (`:517-530`).
3. **A web origin must be allow-listed in Supabase Auth** (redirect URLs). I did not inspect `supabase/config.toml` for this and made no account calls.
4. **Guest to account migration.** A `guest_migrations` table exists server-side. Nothing client-side calls it, so there is no tested path to move a local diary into an account [code].
5. **The session token model differs.** On iOS the token lives in a WKWebView localStorage. On the web it would be in a normal browser profile, shared by anything on that origin [infer]. A web launch should review XSS surface and CSP before treating that as equivalent.
6. **Cross-tab auth.** `AuthProvider` reads the session once at mount. I found no `storage` listener for `mike:auth-session:v1`. Signing out in one tab would not sign out another [infer, from `AuthContext.tsx:74-80`].
7. **Edge functions and CORS.** The recipe assistant (`mikeRecipeAssistant.ts:311`) and barcode lookup call Supabase from the browser with the anon key. Whether the deployed functions accept a new web origin was not inspected.

---

## 7. Hosting configured in repo

| Finding | Evidence | Label |
|---|---|---|
| `wrangler.jsonc` configures **Cloudflare Pages** for project `mike-beta` with `pages_build_output_dir: "./landing"`. Its comment says it covers only the standalone TestFlight beta landing page, kept separate from the root Vite app (`dist/`) and the Capacitor build (`native/`). | `wrangler.jsonc:1-6` | code |
| `landing/vercel.json` sets `cleanUrls: true` plus headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`, and a one-year `immutable` cache on `/assets/*`. It contains **no `rewrites`**. | `landing/vercel.json:1-19` | code |
| So there are two hosting files for the same landing folder, one Cloudflare and one Vercel. Which one is live is not stated in the repo. | — | code |
| **Neither file deploys the app.** No config, workflow or script in the files I read serves the Vite `dist/` output. `package.json` scripts are `dev`, `build`, `typecheck`, `test`, `e2e` and `preview`. | Root `package.json:6-13` | code |
| Because the app has no URL routing, it does not need SPA rewrites yet. The moment real routes are added, `/trends` and similar would need a fallback to `index.html`. `landing/vercel.json` has none, and `wrangler.jsonc` has no `_redirects` equivalent. | — | infer |
| **`X-Frame-Options: DENY` and no CSP appear on the landing config only.** The app has no security-header config in the files I read. | `landing/vercel.json:5-9` | code |
| `vite.config.ts` was not read, so `base`, the dev server and asset hashing for a web deploy are unknown. | — | — |
| Absolute asset URLs such as `/design-assets/v4/…` are used in the app (`App.tsx:1255-1256`). They need a root-served deploy, not a sub-path [infer]. | `App.tsx:1254-1258` | code |

---

## 8. Ranked risks

Rank is by likelihood of harming a web release, weighted by cost to fix. "Evidence" cites the section above.

| # | Risk | Why it matters | Evidence | Confidence |
|---|---|---|---|---|
| 1 | **No diary sync. Web and iPhone would be separate diaries.** | Users will expect their data on both. Schema exists (`diary_entries`, idempotency key); no client code uses it. Building sync is a project, not a layout change. | §6, `supabase/migrations/202611150002_core_schema.sql:138-165`; no client references | High (code) |
| 2 | **Multi-tab data loss.** Two tabs overwrite each other's diary in `bloom:v1`. | Web users open multiple tabs, which a phone WebView never does. A silent loss of logged food contradicts the product's honesty rules. | §5; `AppStateContext.tsx:388-438`; no `storage` listener | High (inference from code) |
| 3 | **No URL routing.** Back button, refresh and deep links all go to Today. | Breaks basic web expectations. Retrofit touches the overlay-flag model, which has about eight interacting flags. | §1; `AppStateContext.tsx:536-558` | High |
| 4 | **Hosting for the app is not configured, and the landing config has no SPA rewrites or CSP.** | There is nothing to deploy the product with yet. Adding routes (risk 3) also needs a fallback rule. Headers for an app that stores tokens in localStorage need a decision. | §7 | High |
| 5 | **localStorage ceiling, and a token in localStorage.** A single JSON blob rewritten on every save, about 5 MB cap, and a readable session token. | A long-lived web diary could hit the cap, and the failure surface is a sticky "couldn't save" toast. XSS exposure is a different threat model from a WKWebView. | §5 | Medium (cap unmeasured) |
| 6 | **Touch-only gestures with no pointer or keyboard equivalent** (swipe-to-delete rows, pull-down sheet dismiss, tab pager, edge back). | Desktop users could not reach some actions. The delete button exists in `SwipeableFoodRow` but may only be revealed by swiping. | §4 items 2-3; `SwipeableFoodRow.tsx:152-299` | Medium (reveal behaviour unobserved) |
| 7 | **Width-only shell switch at 1024 px, with phone shell at 561 to 1023 px.** Tablets and half-width desktop windows get a letterboxed phone. Resizing across 1024 remounts the whole tree and drops local state. | Common desktop window sizes sit right at the threshold. A narrow desktop window shows a 560 px column. | §2; `App.tsx:84`, `:240`; `app.css:2553` | Medium (not observed) |
| 8 | **Possible `dailyPlan` fall-through to Diary.** | It would be a navigation bug on any shell if confirmed, and the web bundle inherits it. Cheap to verify. | §1; `App.tsx:1082-1104`, `:1114-1136` | Medium (needs a runtime check) |
| 9 | **Desktop shell is unfinished and thinly tested.** The rail omits sub-view highlighting. Overlays replace the main column with no close chrome in the shell. `GuidancePanel` duplicates the nutrient summary. Few specs run at 1280 px. | The code exists but looks like a first pass. Expect layout bugs at widths nobody has loaded. | §2, §3; `App.tsx:1107-1200`; e2e viewport counts | Medium |
| 10 | **Sheet and dialog semantics are inconsistent.** `AddFoodSheet` and the bottom sheets have no modal role, focus trap or Escape. Others do. | Keyboard and screen-reader users on web would hit uneven behaviour. The phone-only `AddFoodSheet` is not mounted on desktop, which limits exposure today. | §4; `AddFoodSheet.tsx:246-282` | High (code), exposure depends on design choice |
| 11 | **Focus and hover styling are partial.** 89 focus-visible rules but 17 `outline: none/0`; one hover media query. | Keyboard focus may vanish on some controls. Desktop cursor states are mostly absent. | §4 items 5-6 | Medium |
| 12 | **Brand-token disagreement between PRODUCT.md (coral/emerald) and DESIGN.md/`app.css` (Stone & Tide, teal).** | A web brand pass starts from an unresolved source of truth. | §3 | High (documents disagree) |
| 13 | **Capture features degrade on desktop.** `capture="environment"` inputs, `getUserMedia` barcode scanning and Web Speech support differ by browser. | The camera-first flows would behave differently without a phone. | §4 item 8 | Medium |
| 14 | **Heavy first load.** 2.5 MB app chunk plus bundled USDA catalogue, plus `three`. | Fine in a WebView, noticeable on a cold web visit. The fresh-launch fast path helps first paint only. | §5 last row | Low (unmeasured) |
| 15 | **Landing hosting ambiguity** (Cloudflare Pages config and a Vercel config for the same folder). | Low impact on the app, but it blurs which platform a web build should target. | §7 | High (code) |

---

## 9. What a first desktop-web pass could safely lean on

These are observations about the code, not recommendations to change anything.

- The reducer, persistence helpers (`loadState`, `saveState`, `readRawState`) and the screens are shared between shells. A web build can reuse all of them.
- `reloadDiary` (`AppStateContext.tsx:1160`) is a ready action for a "re-read from disk" step. It is the natural hook for a cross-tab refresh.
- `DesktopApp` shows where desktop-specific code is expected to go. It is small (about 60 lines) and self-contained.
- The 768 px centred-modal treatment (`.mike-nt-sheet`, `app.css:16655`) is the one existing pattern for sheet to modal at wider widths.

## 10. Open questions this audit could not answer

- What does the desktop layout look like at 1024, 1280 and 1440 px? None of it was rendered.
- Does closing a Meal idea really land on Today (risk 8)?
- Are the `outline: none` rules each paired with a replacement focus indicator?
- How does the Capacitor build treat iPad width? `native/` was out of scope.
- What do `vite.config.ts` and `supabase/config.toml` say about base path and allowed redirect URLs?

## Proposed design choices

None. This audit proposes no values, colours or visual changes.
