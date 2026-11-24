# Mike iOS Redesign, Flat Mascot Motion & Cal AI Photo-to-Log — Final Verification Handoff (2026-11-24)

## Executive Summary

Mike (`vitamin-tracker`) has completed its Impeccable + `design-taste-frontend` iOS redesign, **flat Duolingo-style SVG Complete-M mascot** (replacing the 3D AI hero artwork), **approved Option B · Daylight Cream (`#F6F6F4`) opaque 1024×1024 App Store/TestFlight App Icon**, **4 fluid GPU-composited character animations** (`walk`, `smile`, `thumbs-up`, `chill`), **unified 24 px scroll-compacting `[M]ike` header**, native Swift Capacitor **Apple Vision Photo-to-Log** (`MikeFoodVisionPlugin.swift`), repository cleanup (`docs/` reduced from **168 MB → < 1 MB**), and full 4-persona critical-human black-box iOS sign-off audits on **iPhone 18 Pro (`iOS 27.0`)** across Rounds 31–34.

- **Figma Design Board (Editable R31 Master):** [Mike R31 Flat Mascot, Icons & Motion Board](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=176-446) (page `175-446`, approved cream icon `176-530`, 4 poses `176-572`, wordmark `176-740`, timelines `178-798` / `178-838` / `178-886` / `178-937`, header compaction `179-798`, 8 Light/Dark screens `176-746`).
- **Simulator Hygiene:** All prior Mike/Bloom builds uninstalled before every install; only **`com.bootsphotography.Mike.audit10r34`** is installed on `iPhone 18 Pro` (`359EC926-1A26-4A7E-9BE7-A7796A54FA36`).
- **Final Frozen Build Fingerprints:**
  - `com.bootsphotography.Mike.audit10r33`: `f905978a7ee6d7613e898a828672f4b5cb78206204e408405f2109d5be1c4105` (signed off by Maya, Dr. Priya, Sam)
  - `com.bootsphotography.Mike.audit10r34`: `a2466796c9944abd06eb599746a0e4044c3bf6c4f2862566acad919ae2d07497` (final Welcome AXL headline polish signed off by Devon)

---

## Visual Identity, Mascot & Key Changes

1. **Crisp Clinical Daylight × Signature Coral (Zero Violet, De-Carded Open Canvas, Anti-Pill Discipline)**
   - Palette: `#F6F6F4` light / `#0C0E10` dark canvas, Signature Coral (`#C43424` AA light / `#FF6F59` dark), Botanical Emerald (`#14805A`), Calm Teal (`#0E7C86` / `#3CC8D6`), Warm Amber (`#C97A16`), Neutral Micronutrient Slate (`#52646C`), WCAG AAA secondary ink (`#444D49` / `#B2BCB8`), zero violet/lavender, zero gradients, zero underlined secondary links, rounded-rectangle chips & segmented controls (zero stadium pills).
   - De-carded Diary, Meals, Search results/empty state, First-Meal onboarding, Nutrients, Eat better, You/Settings, Unfinished Drafts, and Cal AI Meal-estimate sheet into clean whitespace + 1 px hairlines.
   - Generous bottom-dock scroll clearance (`padding-bottom: calc(96px + var(--safe-bottom))`, `112px` at AXL).

2. **Flat Duolingo-Style SVG Complete-M Mascot & 4 Fluid GPU-Composited Animations**
   - Deleted the 3D AI raster hero (`src/assets/mike-mascot-hero.jpg`). Implemented pure flat 500×500 SVG (`src/components/motion/MikeMascot.tsx`) with continuous connected mint (`#31DEB6`) + lime (`#AFF36A`) M body, aligned legs under center stem at hips `(237, 376)` & `(301, 376)`, round glasses, rosy cheeks, two-leaf sprout, rounded sneakers, and crisp Dark Mode limbs (`--mike-mascot-limb: #D8FCE4`, `--mike-mascot-sole: #5FA88B`).
   - All 4 GPU-composited (`transform`/`opacity` only, zero permanent `will-change`, pauses cleanly when `document.hidden`) poses implemented across `motionModel.ts`, `MikeStage.tsx`, `useMascotMood.ts`, `LaunchIntro.tsx`, and `motion.css`:
     - **`walk`**: 720 ms stride, inward 3° hip cap keeping sneakers separate, ±13° arms, body rise, 45 ms delayed sprout follow-through.
     - **`smile`**: 220 ms settle, 120 ms expression crossfade.
     - **`thumbs-up`**: 260 ms spring raise on every food log for 1,800 ms + held on First-Meal Celebration.
     - **`chill`**: 12 s idle in main app (28 s on Welcome), 3,200 ms breathing, 6,400 ms blink loop, instant capture-phase `document` + `window` tap/scroll wake (~470 ms verified).
   - **Unified `[M]ike` Scroll-Compacting Header (`MikeWordmark.tsx`, `AppShell.tsx`):** `role="img" aria-label="Mike"` (unified VoiceOver node, raw `textContent === "Mike"`), 24 px `rAF` compaction (`58 → 46 px`, `0.85×` lockup scale, ≤ 3° scroll lean), stable 44×44 profile target, zero jumping pull-to-reload, and `-webkit-tap-highlight-color: transparent`.

3. **Approved Option B · Daylight Cream (`#F6F6F4`) Opaque 1024×1024 App Icon**
   - Identical SHA-256 (`a41a68e78e593c8438aebe72c2bc1e8106de46da4f755514d5d3c25ccfb261ee`, 1024×1024 8-bit RGB, `hasAlpha: no`) across:
     - `native/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`
     - `assets/mike-icon.png`
     - `native/assets/icon-1024.png`
     - `public/mike-icon.png` (192×192, `hasAlpha: no`)
   - Visually verified on the iPhone 18 Pro Home Screen as the sole Mike app.

4. **Cal AI–Style On-Device Apple Vision Photo-to-Log + Native Camera Permission**
   - Native Swift plugin `native/ios/App/App/MikeFoodVisionPlugin.swift` registered in `SceneDelegate.swift` and added to `App.xcodeproj/project.pbxproj`, with `NSCameraUsageDescription` and `NSPhotoLibraryUsageDescription` in `Info.plist`.
   - 2-step Cal AI sheet (`FoodPhotoEstimator.tsx`) with opaque elevated `.estimator-header` (`z-index: 4`, `Close` always readable over scrolled content), 44 pt chips & retake button, generous AXL viewfinder padding, `±15%` visual range honesty, inline `− / +` gram stepper, collapsible refinement drawer, and 1-tap `Log to <meal>` triggering live header `thumbs-up`.

5. **Clinical Nutrition, Quick Log State, AXL & iOS Accessibility Hardening (Rounds 31–34)**
   - **Atomic Quick Log Deduplication (`AppStateContext.tsx`, `tests/quicklog.test.ts`):** Per-food saved-portion deduplication atomically re-points `quickLog.selection` to the replacement `savedId` (eliminating stale `"That shortcut is no longer in your diary."` errors).
   - **Clinical Accuracy & Honesty (`DiaryNutrientPreview.tsx`, `DiaryScreen.tsx`, `RecommendationsScreen.tsx`, `PortionScreen.tsx`):** DRI AMDR disclosure (`130 g RDA` Carbs min, `50 g` 10% AMDR Protein lower bound, `78 g` 35% AMDR Fat upper limit), visible + VoiceOver `"No calories logged"` on empty days, single-dash empty macro rows (`Energy · — / 2,000 kcal`), non-breaking `\u00A0g` / `\u00A0kcal` tokens, dynamic `activeTableLabel(profile)` reference footer in Eat better, varied non-templated nutrient rationales, `#52646C` neutral slate gains, unified `formatAmountWithUnit` precision, NASEM 1,000 mg vs FDA 1,300 mg Calcium parity.
   - **iOS Accessibility & AXL (`FirstMealWelcome.tsx`, `TrackingStreaks.tsx`, `MacroChart.tsx`, `SigninScreen.tsx`, `InputField.tsx`, `DateNav.tsx`, `SearchScreen.tsx`, `mike-ios-redesign.css`):** Welcome AXL headline (`clamp(19px, 5.4vw, 22px)`, `"micronutrient."` cleanly fitted with period & ~90 pt margin), Welcome Slide 2 vertical centering, native `[button]` for `How streaks work`, non-switch segmented/picker semantics (`aria-current` / `role="tab"`), disabled Email input accessible name `"Email address"`, clean 2-line AXL OAuth wrapping, structured `dayTotalParts` without stray leading `"·"`, and ≥ 44 pt touch targets across DateNav (22 px chevrons), carousel (20 px chevrons), `Ring/Bars`, meal collapse, `Change portion`, `Vitamin guide`, and `See today's plan ›`.

---

## Verification Matrix (Final `audit10r34` / Shipped `main`)

| Check | Result |
|---|---|
| `npm run typecheck` | **PASS** (0 errors) |
| `npm test` (Vitest) | **39 / 39 files, 869 / 869 tests PASS** |
| `npx playwright test tests/e2e/mike-audit-recovery.spec.ts` | **27 / 27 PASS** |
| `cd native && npm run bundle:build && npm run bundle:verify` | **PASS** (`98 files`, `treeSha256=dee807bc183b8d6fa2d6c8238370bd3f956d7e4b0b6fd84f879b8dceb6c93e9f`) |
| `node native/ios/App/ci_scripts/verify-embedded-assets.mjs` | **PASS** (99 / 99 checks — all 98 manifest hashes + non-placeholder `index.html`) |
| `sips` App Icon opacity check (all 4 repo icon PNGs) | **PASS** (`hasAlpha: no`, 1024×1024 SHA `a41a68e7…61ee` × 3 + 192×192 `public/mike-icon.png`) |

---

## Independent 4-Persona Critical-Human iOS Sign-Off Audit (Rounds 33–34 · Avg **9.40 / 10** · **0 P0 · 0 P1 · 54 / 54 Gates PASS**)

All 4 black-box reviewers verified identical pre- and post-audit installed app SHA-256 fingerprints with zero app source/CSS/test reads and zero build modifications.

| Reviewer | Model | Frozen Build & SHA-256 | Score | Deslopify (21-pt) | Gates | Key Verified Wins |
|---|---|---|---|---|---|---|
| **1 · Maya** (Visual, Motion & Deslopify) | `minimax/MiniMax-M3.1-Flash` | `audit10r33` (`f905978a…4105`) | **9.4 / 10** | **21 / 21 clean** | **14 / 14 PASS** | Direct mascot tap wakes `chill → smile` in ~470 ms; Daylight Cream icon; flat SVG & all 4 fluid poses; zero gradients (`0/0/0`); zero underlines (`7/7`); anti-pill selectors; zero pull-to-reload jump; `#52646C` Eat better gains |
| **2 · Devon** (Dark Mode, AXL & iOS A11y) | `opencode-go/hy4-flash-free` | `audit10r34` (`a2466796…7497`) | **9.2 / 10** | **20 / 21 clean** | **11 / 11 PASS** | Welcome AXL `"micronutrient."` with visible period & ~90 pt right margin; Email/Password AX labels; unified `[image] "Mike"`; `How streaks work` native `[button]`; non-switch pickers; bright Dark Mode SVG limbs; opaque Cal AI header on scroll; unbroken `1.3 g`/`27 g`/`0.4 g`; 45 pt Eat better links; `0 g` keyboard error |
| **3 · Dr. Priya** (Clinical Nutrition & Mobile UX) | `minimax/MiniMax-M3.1-Flash` | `audit10r33` (`f905978a…4105`) | **9.6 / 10** | **21 / 21 clean** | **21 / 21 PASS** | Visible + VO `"No calories logged"`; single-dash empty macro rows; dynamic Eat better reference footer; 44 pt `Vitamin guide`/`See today's plan ›`/`Ring–Bars`/meal collapse/chevrons; DRI AMDR disclosure; NASEM 1,000 mg vs FDA 1,300 mg Calcium; exact round-trip & unrounded running totals (`257 kcal / 54 g Carbs`); sub-2 mg 2-dp precision; contributor drill-down |
| **4 · Sam** (Power-User State, Safety & Motion) | `opencode-go/hy4-flash-free` | `audit10r33` (`f905978a…4105`) | **9.4 / 10** | **20 / 21 clean** | **8 / 8 PASS** | Atomic Quick Log selection after dedup (`150 g → 160 g`) with zero stale error; 44 pt Cal AI chips & `Change portion`; 8 px non-pill Quick Log bar; cold-relaunch persistence; dirty Search/Portion guards; 1-tap Cal AI log + live header `thumbs-up` + flat `Last addition`; Delete confirm + `Restore entry` Undo; 12 s idle `chill` + direct tap wake |

---

## Remaining Post-Handoff Verification Item (Hardware Only)

- **Physical iPhone / TestFlight Check (after Xcode Cloud build):** Test `Snap meal photo → Take photo` on a real iPhone to confirm live `UIImagePickerController` capture and on-device Neural Engine `VNClassifyImageRequest` food classification end-to-end.
