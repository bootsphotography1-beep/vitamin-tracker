# Mike iOS Redesign & Cal AI Photo-to-Log — Final Verification Handoff (2026-11-22 / 2026-11-23)

## Executive Summary

Mike (`vitamin-tracker`) has completed its Impeccable + `design-taste-frontend` iOS redesign, de-carded open-canvas polish, opaque 1024×1024 App Store/TestFlight studio icon update, native Swift Capacitor **Apple Vision Photo-to-Log** integration (`MikeFoodVisionPlugin.swift`), repository cleanup (`docs/` reduced from **168 MB → < 1 MB**), and multi-round independent 4-tester critical-human black-box iOS audits on **iPhone 18 Pro (`iOS 27.0`)**.

- **Working Tree State:** Uncommitted on `main` (no commits, pushes, PRs, or TestFlight uploads performed).
- **Simulator Hygiene:** All prior Mike/Bloom builds uninstalled before every install; only **`com.bootsphotography.Mike.audit10r25`** is installed on `iPhone 18 Pro` (`359EC926-1A26-4A7E-9BE7-A7796A54FA36`).
- **Frozen Build Fingerprint (`audit10r25`):** `c828f0ea19334726ea03d7f46472ada132548bd063e7496aa1b3297e605303d9`

---

## Visual Identity & Key Changes

1. **Crisp Clinical Daylight × Signature Coral (Zero Violet, De-Carded Open Canvas)**
   - Palette: `#F6F6F4` light / `#0C0E10` dark canvas, Signature Coral (`#D94632` / `#FF6F59`), Botanical Emerald (`#14805A`), Calm Teal (`#0E7C86` / `#3CC8D6`), Warm Amber (`#C97A16`), zero violet/lavender anywhere (`--color-field-caret` cleaned, WCAG AAA secondary ink `#444D49` / `#B2BCB8`).
   - De-carded Diary, Meals, Search results/empty state, First-Meal Steps 1–3 (`.fm-option`, `.fm-card`), Nutrients, You/Settings, Unfinished Drafts, and Cal AI Meal-estimate sheet into clean whitespace + 1px hairlines.
   - Calm Teal fills for below-DV micronutrients (eliminated alarm red); centered dominant-macro readout inside `MacroRing`; generous bottom-dock scroll clearance (`padding-bottom: calc(96px + var(--safe-bottom))`, `112px` at AXL).

2. **Studio Complete-M Mascot & TestFlight/App Store App Icon**
   - Updated opaque 1024×1024 8-bit RGB PNG (`hasAlpha: no`, non-interlaced) across:
     - `native/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`
     - `assets/mike-icon.png`
     - `native/assets/icon-1024.png`
     - `public/mike-icon.png` (192×192, `hasAlpha: no`)
   - Visually verified on the iPhone 18 Pro Home Screen as the sole Mike app.

3. **Cal AI–Style On-Device Apple Vision Photo-to-Log + Native Camera Permission**
   - Native Swift plugin `native/ios/App/App/MikeFoodVisionPlugin.swift` registered in `SceneDelegate.swift` and added to `App.xcodeproj/project.pbxproj`, with `NSCameraUsageDescription` and `NSPhotoLibraryUsageDescription` in `Info.plist`.
   - Requests iOS Camera permission on demand (`AVCaptureDevice.requestAccess(for: .video)`), supports live camera capture (`UIImagePickerController`) and privacy-preserving photo selection (`PHPickerViewController`), and runs `VNClassifyImageRequest` + `VNGenerateForegroundInstanceMaskRequest` (iOS 17+, saliency fallback) strictly on-device.
   - 2-step Cal AI sheet (`FoodPhotoEstimator.tsx`) with pinned header (`Close` always accessible), clean reset on reopen, AXL-safe wrapping, `±15%` visual range honesty, inline `− / +` gram stepper, collapsible refinement drawer with zero footer overlap, and 1-tap `Log to <meal>`.
   - **Physical iPhone verification note:** iOS Simulator does not ship the Neural Engine classification model for `VNClassifyImageRequest`; the app falls back honestly without fabricating matches. Verify live camera + Vision recognition on a physical iPhone via TestFlight before App Store submission.

4. **Nutrition Accuracy, Recovery & Accessibility Hardening**
   - `PortionScreen.tsx`: Added `FDC <id>` provenance, above-the-fold `Save portion` + Quick Log reuse caption, unified `formatAmountWithUnit` precision (so sub-`0.1 mg` micronutrients match `NutrientsScreen` e.g. `0.04 mg` instead of rounding to `0 mg`), and expandable `Show all reported micronutrients (N more)` revealing every USDA-reported vitamin/mineral.
   - `NutrientDetail.tsx` & `NutrientsScreen.tsx`: Made `Foods that contribute` rows tappable straight into the logged food's portion editor.
   - `foodLogDraft.ts`: Fixed query-agnostic semantic draft deduplication even when a second session's `id` was created during Search before transitioning to Portion (`tests/food-log-dedupe.test.ts`).
   - `SigninScreen.tsx`, `AccountScreen.tsx`, `CustomFoodScreen.tsx`, `supabaseAuth.ts`: Guest-primary CTA hierarchy when cloud auth is unavailable and clean consumer copy (zero `"local build"` / `"in this build"` / `"preview"` jargon).
   - `mike-ios-redesign.css`: Sticky AXL `Close` header when numeric keyboard + `0 g` validation error are active, single-surface AXL `Scan barcode` button, and AXL-safe Cal AI modal header/button wrapping.

---

## Verification Matrix (Final `audit10r25` Build)

| Check | Result |
|---|---|
| `npm run typecheck` | PASS |
| `npm test` (Vitest) | **39 / 39 files, 861 / 861 tests PASS** |
| `npx playwright test tests/e2e/mike-audit-recovery.spec.ts` | **27 / 27 PASS** |
| `node native/ios/App/ci_scripts/verify-embedded-assets.mjs` | **100 / 100 files match** |
| `diff -qr native/ios/App/App/public App.app/public` | **0 diffs** |
| `impeccable detect --viewport 390x844 --json` | **`[]` (0 findings)** |

---

## Independent 4-Tester Critical-Human iOS Audit Results (Round 24 Frozen Build `com.bootsphotography.Mike.audit10r24`)

All 4 testers verified identical pre- and post-close Manifest SHA-256 (`8b4f6c0aa719d440c9b89fe6a0dab1babbfdf783be297f0eafcdffb1a5b5953a`) with zero source reads and zero bundle modifications.

| Reviewer | Model | Focus | Score | Key Verified Wins | Remaining Defect Fixed in `audit10r25` |
|---|---|---|---|---|---|
| 1 of 4 | `minimax/MiniMax-M3.1-Flash` | First-time user, Icon, Onboarding, Cal AI, Guest gate | **8/10** (dim sum **9/10**: D1=2, D2=2, D3=2, D4=1*, D5=2) | Single Complete-M icon, flat hairline onboarding/review/diary, calm Teal bars, 250px bottom clearance, 3×-verified zero footer overlap, Guest-primary gate, zero dev jargon | Pinned Cal AI modal header (`Close` stays reachable when Refine expanded) + clean camera-stage reset on reopen (`F2`, `F4`). *(`D4=1` was Simulator Apple Vision unavailability; honest fallback verified.)* |
| 2 of 4 | `opencode-go/hy4-flash-free` | Dark Mode, AXL Dynamic Type, Keyboard `0 g` & Clearance | **9/10** (D1=2, D2=2, D3=1, D4=2, D5=2) | Crisp Dark Mode parity, generous Large & AXL bottom clearance across Diary/Nutrients/You, single-surface AXL `Scan barcode`, sticky AXL `Close` reachable with keyboard + `0 g` error | Fixed Cal AI modal header `Close` vertical wrap and AXL button wrapping (`D3`). |
| 3 of 4 | `minimax/MiniMax-M3.1-Flash` | USDA Accuracy, Missing-data Honesty, Past-day, DRI & Micros | **9.5/10** (D1=2, D2=1.5, D3=2, D4=2, D5=2) | 100% match vs live USDA FDC API (`173944`, `173904`, `2517161`), airtight `Sat Nov 21` isolation, exact NASEM DRI Female 19–30 (`Mg 310 mg`), tappable Folate contributor drill-down + 20-micro expansion | Unified `PortionScreen` with `formatAmountWithUnit` so sub-`0.1 mg` micros match `NutrientsScreen` (`0.04 mg` vs `0 mg`, `DEF-1`). |
| 4 of 4 | `opencode-go/hy4-flash-free` | Safe-Exit Guards, `Save portion`, Draft Dedup, Cold Relaunch & Undo | **8/10** (D1=2, D2=2, D3=1, D4=2, D5=1) | Both safe-exit guards exact, `Save portion` above fold with zero Diary/dock collision, cold-relaunch persistence verified, Cal AI 1-tap log + `Entry removed` / `Restore entry` snackbar rock solid | Fixed `upsertFoodLogDraft` to deduplicate peer drafts even when `byId` matches after a Search→Portion transition (`D3`), locked with `tests/food-log-dedupe.test.ts`. |

---

## Remaining Post-Handoff Verification Item (Hardware Only)

- **Physical iPhone / TestFlight Check:** Test `Snap meal photo → Take photo` on a real iPhone to confirm live `UIImagePickerController` capture and on-device Neural Engine `VNClassifyImageRequest` food classification end-to-end.
