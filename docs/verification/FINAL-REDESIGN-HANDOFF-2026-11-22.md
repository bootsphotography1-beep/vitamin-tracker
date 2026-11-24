# Mike iOS Redesign, Flat Mascot Motion, Cal AI Vision & Real-Device TestFlight Hardening — Final Verification Handoff (2026-11-24)

## Executive Summary

Mike (`vitamin-tracker`) has completed its Impeccable + `design-taste-frontend` iOS redesign, **flat Duolingo-style SVG Complete-M mascot**, **approved Option B · Daylight Cream (`#F6F6F4`) opaque 1024×1024 App Icon**, **4 fluid GPU-composited animations** (`walk`, `smile`, `thumbs-up`, `chill`), **unified 24 px scroll-compacting `[M]ike` header**, native Swift Capacitor **Apple Vision Photo-to-Log** (`MikeFoodVisionPlugin.swift`), AND all **12 real-device TestFlight iPhone feedback fixes** verified across Rounds 35–38 on **iPhone 18 Pro (`iOS 27.0`)** with **0 P0 · 0 P1** across all 4 independent black-box personas (Maya, Devon, Dr. Priya, Sam).

- **Figma Design Board (Editable R31 Master):** [Mike R31 Flat Mascot, Icons & Motion Board](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=176-446)
- **Simulator Hygiene:** Only **`com.bootsphotography.Mike.audit10r38`** is installed on `iPhone 18 Pro` (`359EC926-1A26-4A7E-9BE7-A7796A54FA36`), left cleanly on Diary Today (Light + `large`), Device panel closed (`shutdown: false`).
- **Final Frozen Build Fingerprints (Rounds 36–38):**
  - `com.bootsphotography.Mike.audit10r36`: `d7d756c2e096de90518158a681794f101fdeeecc278fe9cac4639dd9e2efef28` (Maya 9.4/10 SHIP, Devon 8.8/10 SHIP, Sam 9.6/10 SHIP, Dr. Priya 9.6/10 conditional)
  - `com.bootsphotography.Mike.audit10r37`: `f11d086097bd53d05762a7559830d616a8e4e0b33440c9fd99810fdc649ab9e2` (Dr. Priya verified 11/11 R36 P1+P2 fixes PASS)
  - `com.bootsphotography.Mike.audit10r38`: `5e45a5ed3d93d1c0364b3aaa17cefb4a53bafc2cdd58510931690b4c47eeddb5` (Dr. Priya 9.2/10 — 0 P0 · 0 P1, **300/300 AX nodes byte-identical pre- vs post-keyboard**, 7/7 @3x right-edge crops pixel-identical)

---

## Round 35–38 Real-Device TestFlight Fixes (All 12 Items Verified)

1. **Required Account Sign-Up (No Guest Bypass) & Onboarding Food Preservation (`supabaseAuth.ts`, `AuthContext.tsx`, `SigninScreen.tsx`, `AccountScreen.tsx`, `FirstMealFlow.tsx`, `FirstMealResult.tsx`):**
   - Removed `"Continue as guest"` / `"Go to diary"` bypass from Welcome, Result, and Sign-in flows.
   - Real persisted on-device salted SHA-256 account store (`mike:local-accounts:v1`) when hosted Supabase env vars are absent, seamlessly using real Supabase GoTrue REST when configured; zero dead OAuth buttons when unconfigured.
   - Food logged during onboarding (`Banana 118 g · 105 kcal`) and saved exclusions (`Dairy`) are already logged and active in Diary the instant the user creates their account and persist cleanly across cold relaunches and sign-out/sign-in cycles.
2. **Decluttered "Make it yours" (`NutritionSetup.tsx`, `NutritionProfileForm.tsx`, `mike-nutrition-setup.css`):**
   - Stripped bloated explanatory copy down to concise single-screen fields with ≥ 44 pt controls (`Skip for now` 47 pt, `How targets work` 45 pt) and clean border contrast.
3. **"Foods to leave out" Built Into Onboarding (`NutritionSetup.tsx`, `PreferencesScreen.tsx`, `FoodPhotoEstimator.tsx`, `RecommendationsScreen.tsx`):**
   - Added Eating pattern (63 pt rows) + `Foods to leave out` allergen chips (45–48 pt, coral border + checkmark) directly in onboarding; removed the interrupting Apple Health detour (kept in `You → Apple Health`).
   - Exclusions persist to `You`, drive `Eat better` (`Excluding Dairy`), and filter Cal AI quick-picks (`Plain yogurt` excluded when `Dairy` is checked).
4. **Gentle First-Meal Lead-In (`FirstMealChooseMeal.tsx`, `FirstMealWelcome.tsx`):**
   - Guided flow: Welcome → Make it yours → Foods to leave out → `Let's log your first meal` → add food → review → celebration → Create your account → Diary.
5. **Eliminated Swipe Snap-Back Glitches & Enabled Full-Zone / All-Tab Swipes (`usePageSwipe.ts`, `transitionOnboarding.ts`, `FirstMealWelcome.tsx`, `onboarding-motion.css`, `DiaryNutrientPreview.tsx`):**
   - Replaced double-firing `document.startViewTransition` with single-pass directional CSS animations (`opacity: 0.78` floor → **0 blank frames**).
   - Welcome swipe works across the full card + heading + body zone; Slide 3 balanced with 3 rows.
   - Removed `button` from `usePageSwipe` `nonSwipeable` list + added capture-phase click suppression so horizontal tab swipes work cleanly across **all 4 tabs** (`Diary ↔ Nutrients ↔ Eat better ↔ You`) even when starting on interactive list rows (**239 frames, 0 snap-back**).
6. **Optimized Apple Vision Photo Food Identification (Sourdough+ Accuracy) (`MikeFoodVisionPlugin.swift`, `nativeFoodVision.ts`, `foodEstimator.ts`):**
   - Upgraded Swift `VNClassifyImageRequest` to Revision 2 (iOS 17+), top-25 labels down to `0.03`, **multi-view classification** (full frame + tight foreground subject crop with `+15%` cropped boost), and masked pixel **`visualCues`** (`meanLuminance`, `centerLuminance`, `edgeLuminance`, `warmBrownRatio`, `paleCrumbRatio`, `greenRatio`, `crustContrast`).
   - Fixed `"bread"` blindly mapping to whole wheat: explicit sourdough/baguette/ciabatta/artisan labels map directly to verified USDA `usda-172675` (`Bread, french or vienna (includes sourdough)`), generic `"bread"` disambiguates via `visualCues` (pale crumb + crust contrast → sourdough; dark warm brown → whole wheat) while offering 4 variety chips, and corrected mappings for salmon (`175168`), white rice (`168878`), pasta (`169737`), tomato (`170457`), cucumber (`168409`), bell pepper (`170108`), bagel (`174899`), blueberries (`171711`), quinoa (`168917`), beef (`174031`), tortilla (`167535`), and croissant (`174987`).
7. **Calibrated Gram Weighting & `±5 g` Steppers (`MikeFoodVisionPlugin.swift`, `foodEstimator.ts`, `FoodPhotoEstimator.tsx`, `PortionScreen.tsx`):**
   - Recalibrated foreground-area portion buckets (`thumb <0.10`, `palm <0.22`, `cupped-hand <0.48` centered at `0.36`, `fist <0.70`, `plate >=0.70`) so standard single-serving framing stays `cupped-hand` (~1×) instead of inflating +20 g to `fist`.
   - Sourdough defaults to realistic **`~50 g` medium slice** (`43–58 g` ±15% range, exact decimal rounding) instead of `139 g` loaf wedge.
   - `−` / `+` steppers are **≥ 44×44 pt** (`Decrease/Increase portion by 5 grams`) stepping cleanly in `±5 g` increments with lock-step `±15%` range and verified USDA scaling.
   - Added `% of calories (4/4/9 kcal/g)` basis caption to `PortionEnergyRing` so macro calorie share is never confused with `% Daily Value`.
8. **iOS Safe Area, Swipe-Down Bottom Dock Lock, Horizontal Bottom-Edge Lock & Post-Keyboard X+Y Viewport Lock (`SceneDelegate.swift`, `global.css`, `mike-ios-redesign.css`, `App.tsx`):**
   - UIKit `MikeSafeArea` bridge pushes real `safeAreaInsets` into `--mike-safe-top` / `--mike-safe-bottom` from frame 0, combined with `env(safe-area-inset-*)` (`36 pt` Welcome clearance, `y = 71 pt` Diary header, `y = 74–83 pt` Tutorial header).
   - Locked `WKWebView.scrollView` (`bounces = false`, `isScrollEnabled = false`, `minimumZoomScale = maximumZoomScale = 1.0`, `allowsBackForwardNavigationGestures = false`, `NSKeyValueObservation` locking `contentOffset = .zero` on both X and Y, plus post-keyboard zoom/offset reset).
   - Enforced `font-size: 16px` on `.estimator-search` and global `font-size: max(16px, 1em)` on text inputs/selects so iOS WebKit never auto-zooms (`382 → 402 pt`) on focus (**300/300 AX nodes Δ = 0 px pre- vs post-keyboard**!).
   - Bottom dock drift **0.287 px y / 0.059 px x** over 114 swipe-down frames; bottom-edge horizontal pan drift **0.251 px** (zero website-like horizontal sliding).
9. **Removed "Load sample diary" Completely (`PreferencesScreen.tsx`, `DiaryScreen.tsx`, `DateNav.tsx`):**
   - Zero `Load sample diary` / `Clear sample diary` buttons or sample-data copy across all 5 tabs and walkthrough.
10. **Essential Nutrients 6-Step Walkthrough Tutorial (`EssentialNutrientsTutorial.tsx`, `mike-nutrients-tutorial.css`, `NutrientsScreen.tsx`):**
    - Auto-opens on first visit to **Nutrients** (`mike:nutrients-tutorial-seen:v1`), stays dismissed on cold relaunch, and replays on demand via `Essential nutrients guide`.
    - Flat SVG step emblems, real live today amounts from `totals`, explicit `0 = reported zero in logged foods · — = not reported (never guessed)` legend and non-medical scope disclosures on all 6 cards, and clean safe-area clearance.
11. **Additional AXL & Settings Hardening (`ReferenceSettings.tsx`, `PreferencesScreen.tsx`, `AccountScreen.tsx`):**
    - `ReferenceSettings` resets scroll to top on open, focuses `<h1>Nutrient references</h1>` with word-boundary wrapping at AXL, and keeps both top and bottom ≥ 44 pt `Back` controls.
    - `You` displays the signed-in email under `Account and sync` and hides the redundant `Sign in` row when authenticated; `Account & sync` subtitle reads honestly (`Manage your account on this device.`).

---

## Verification Matrix (Final `audit10r38` / Shipped `main`)

| Check | Result |
|---|---|
| `npm run typecheck` | **PASS** (0 errors) |
| `npm test` (Vitest) | **40 / 40 files, 874 / 874 tests PASS** |
| `npx playwright test tests/e2e/mike-audit-recovery.spec.ts` | **28 / 28 PASS** |
| `cd native && npm run bundle:build && npm run bundle:verify` | **PASS** (`98 files`, `treeSha256=b1cb92395822decba439f3367b45c7b208d45fc3386fa26a865742d88118f6f1`) |
| `node native/ios/App/ci_scripts/verify-embedded-assets.mjs` | **PASS** (99 / 99 checks — all 98 manifest hashes + non-placeholder `index.html`) |

---

## Independent 4-Persona Critical-Human iOS Sign-Off Audit (Rounds 36–38 · **0 P0 · 0 P1**)

All 4 black-box reviewers verified identical PRE / MID / POST installed `.app` SHA-256 fingerprints with zero source/CSS/Swift/test reads and zero repository modifications.

| Reviewer | Model | Frozen Build & SHA-256 | Score | Deslopify (21-pt) | Blocking Issues | Key Verified Wins |
|---|---|---|---|---|---|---|
| **1 · Maya** (Onboarding, Safe Area, Swipe Physics & Deslopify) | `minimax/MiniMax-M3.1-Flash` | `audit10r36` (`d7d756c2…efef28`) | **9.4 / 10 (SHIP)** | **21 / 21 clean** | **0 P0 · 0 P1** | 36 pt cold-launch safe area; full-zone Welcome swipe w/ 0 blank frames; 45–63 pt onboarding targets & coral-checked Dairy chip; 0 Apple Health detour; 6/6 all-tab swipes (239 frames, 0 snap-back); 0.287 px dock drift; 0.251 px bottom-edge lock |
| **2 · Devon** (Dark Mode, AXL Dynamic Type & iOS A11y) | `opencode-go/hy4-flash-free` | `audit10r36` (`d7d756c2…efef28`) | **8.8 / 10 (SHIP)** | **20 / 21 clean** | **0 P0 · 0 P1** | Dark + AXL safe area & dock; 45×49 pt Cal AI `±5 g` steppers w/ exact gram AX labels; 0 AXL footer overlap on Cal AI & Portion; `Nutrient references` top/bottom `Back` (no trap) + R37 AXL word-boundary wrap verified; honest Account copy |
| **3 · Dr. Priya (RD)** (Clinical Nutrition, USDA Math & Post-Keyboard Viewport Lock) | `minimax/MiniMax-M3.1-Flash` | `audit10r36` (`d7d756c2…efef28`) → `audit10r37` (`f11d0860…9e2`) → **`audit10r38` (`5e45a5ed…eeddb5`)** | **9.6 / 10** (clinical) · **9.2 / 10** (R38) | **20.5 / 21 clean** | **0 P0 · 0 P1** | 14/14 USDA Banana & 23/23 micro rows exact; Sourdough `~50 g` (`43–58 g`) + exact `±5 g` stepping; `% of calories (4/4/9 kcal/g)` basis; `Excluding Dairy` & 0 dairy quick-picks; **300/300 AX nodes & 7/7 @3x crops pixel-identical pre- vs post-keyboard** (`y = 71 pt`, `x_max = 381–383 pt`) |
| **4 · Sam** (Cold Relaunch, Account Lifecycle, Persistence & Gestures) | `opencode/beam-free` | `audit10r36` (`d7d756c2…efef28`) | **9.6 / 10 (SHIP)** | **19 / 21 clean** | **0 P0 · 0 P1** | Cold relaunch preserves Banana + Dairy + signed-in account; tutorial stays dismissed & replays on tap; sign-out → wrong-password validation → sign-back-in preserves Diary & exclusions; custom food unlocked; Cal AI 1-tap log + Undo; rapid gestures clean |

---

## Non-Blocking Post-Handoff Notes

- **Physical iPhone / TestFlight Check (after Xcode Cloud build):** Test `Snap meal photo → Take photo` on a real iPhone with sourdough bread vs whole-wheat bread to verify live Neural Engine `VNClassifyImageRequestRevision2` + foreground-mask `visualCues` + calibrated gram framing on real camera captures.
- **Minor documented P2 polish (non-blocking):** In Cal AI manual search, typing a query on compact screens leaves the first result row partially behind the iOS keyboard accessory bar until scrolled ~120 pt (`R37-P2-01`, reachable and functional).

---

## R39–R42 Addendum — "Levitating Feast" First-Launch Welcome Redesign (`audit10r42` · **SHIP · 21/21 Deslopify Clean**)

Replaced the stiff 3.6-second blocking mascot splash + boxed first-launch screen with a full-bleed, interactive **"Levitating Feast"** editorial welcome inspired by the reference motion study and built on Mike's authentic USDA SR Legacy data (`Avocado sourdough · 346 kcal = Sourdough 136 + Avocado 120 + Soft-boiled egg 78 + Tomatoes 12`, Carbs `35 g` · Fat `18 g` · Protein `14 g`):

- **Editorial Food Photography Collage & Interactive Hero Card (`FirstMealWelcome.tsx`, `levitating-feast.css`, `src/assets/welcome/*`):**
  - 9 curated/bespoke studio overhead photographs (5 pastel-matched collage tiles + 4 Apple Vision alpha-cutout transparent PNG layers).
  - Full-bleed `-25deg` tilted collage with subtle GPU sinusoidal float (paused when expanded, hidden, or under `prefers-reduced-motion: reduce`), seamless bottom dissolve into `--mike-canvas`, editorial headline `"Better eating, beautifully simple."`, Signature Coral `"Get started"` pill (`#C43424` / `#FFFFFF` 5.44:1 light; `#FF6F59` / `#140705` 7.22:1 dark), `"Already have an account? Sign in"`, and **zero guest bypass**.
  - One-shot choreographed arrival lifts and un-tilts the centerpiece card, physically separates the 4 food layers, counts up once to `346 kcal` with an energy-proportional 3-segment macro bar and 4 hairline callouts with contrast-ringed anchor dots, then rests calmly (no unattended attract loop). Tap toggles cleanly between tilted collage and exploded `346 kcal` breakdown; replay mode (`fromYou`) preserves `Close`, `Log a meal`, and `Personalize nutrition`.
- **Native Zero-Black Cold Launch & 17× Smaller First-Paint Entry (`Info.plist`, `SceneDelegate.swift`, `LaunchCanvas.colorset`, `LaunchMark.imageset`, `src/main.tsx`, `src/AppBootstrap.tsx`, `src/data/catalog.ts`):**
  - Switched from failing `UILaunchStoryboardName` to Apple's native `UILaunchScreen` dictionary (`#FAF6EF` warm ivory `LaunchCanvas` + `112×115 pt` `LaunchMark`), paired with a pixel-identical native UIKit `launchVeilView` in `MikeBridgeViewController` that cross-dissolves seamlessly on `mikeFirstPaint` (zero pure-black launch frames).
  - Split `src/main.tsx` into a **155 KB** first-paint entry chunk (`index.js` + `FirstMealWelcome`, `domContentLoaded = 0.240 s`) while hydrating the 2.09 MB `AppBootstrap` + lazily-parsed USDA SR Legacy catalog (`src/data/catalog.ts`) asynchronously in the background with shared state.
- **Additional Accessibility & Contrast Hardening (`FirstMealFlow.tsx`, `SigninScreen.tsx`, `NutritionProfileForm.tsx`, `mike-ios-redesign.css`, `mike-nutrition-setup.css`, `global.css`):**
  - Raised form placeholder contrast to **6.47:1** (`#4E5753` on `#EFEFE9`), added clean example placeholders (`e.g. 32`, `e.g. 172`, `e.g. 70`), matched Sign-in dialog AX container label (`Log your first meal — Sign in`), included macros in the hero card AX label, removed the redundant zero-area `"Welcome."` AX node, widened `[M]ike` wordmark kerning, and kept AXL Dynamic Type scaling crisp with a 36 px (12 pt) leader-line clearance before `"Soft-boiled egg"`.

### Final R42 Verification Matrix & Black-Box Sign-Off (`com.bootsphotography.Mike.audit10r42`)

| Check | Result |
|---|---|
| `npm run typecheck` | **PASS** (0 errors) |
| `npm test` (Vitest) | **40 / 40 files, 875 / 875 tests PASS** (incl. R41 P0-1 tap-pin regression) |
| `npx playwright test tests/e2e/mike-audit-recovery.spec.ts` | **28 / 28 PASS** |
| `cd native && npm run bundle:build && npm run bundle:verify` | **PASS** (`111 files`, `treeSha256=fc3f06db6f12e7bfb2affa672841e428552a5c441461c416253f513eb83e6c7a`) |
| **Maya (Black-Box iOS Sign-Off, `minimax/MiniMax-M3.1-Flash` API)** | **SHIP · 6 / 6 Gates PASS · 21 / 21 Deslopify Clean (0 patterns found) · Craft 9.0 / 10 · 0 P0 · 0 P1 · 0 P2** · Frozen SHA-256 PRE/MID/POST match `fe414cd1325830974a0950a0493b9aa5fec362a663ee445b9149bc28007bc87f` |
