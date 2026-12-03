# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios and web

iOS is the primary platform (Capacitor WKWebView). Web is the same React and Vite app in a desktop or tablet browser; its status and limits are in Operating Context.

## Users

Health-conscious iPhone users (and, on the web, desktop and tablet browser users) who want the logging speed and clean minimalism of Hevy and MacroFactor paired with the serious micronutrient depth of Cronometer — without forced account walls, diet guilt, or fabricated nutrition estimates.

## Product Purpose

Mike is a fast, privacy-first nutrition and micronutrient diary for iOS (built with React, Vite, and Capacitor) and for the web (the same app in a browser). Users log whole foods, USDA branded packaged groceries, barcodes, or visual photo/portion estimates to see real macronutrient balance and vitamin/mineral coverage against FDA Daily Values or optional personalized DRI references.

## Positioning

- **Hevy × MacroFactor clarity with Cronometer micronutrient rigor:** uncluttered clinical-daylight screens, instant single-tap logging, tabular numbers, and deep vitamin/mineral tracking where unknown values always stay `—` (never fabricated zeros).
- **Guest-first, offline-capable, zero sign-up wall:** search the full offline USDA whole-food and branded packaged catalog, scan barcodes, estimate food portions from photos, and track daily nutrients privately on the device or in the browser. Accounts (real Supabase Auth) are optional and required only when saving custom nutrition labels or cloud sync. Guests stay local-only.
- **Visual photo portion estimation:** snap or upload a food photo and estimate grams transparently using visual hand/plate anchors, preparation/density factors, and verified USDA scaling before adjusting or logging.

## Operating Context

- Primary target: iPhone portrait (390×844 / 402×874) inside Capacitor WKWebView, supporting Light Mode, Dark Mode, Dynamic Type up to Accessibility Extra Large (`accessibility-extra-large`), and `prefers-reduced-motion: reduce`.
- Works 100% offline with local storage persistence (`bloom:v1`) and durable unfinished-log recovery.
- Web (desktop and tablet, 768 px and up): a rail, main column and context panel shell with fixed width presets and a tablet layout between 768 and 1023 px (`DESIGN.md` §5). Phones below 768 px keep the phone app unchanged. Each page has its own URL when URL routing lands (plan W-01). Web is loaded online; an offline app shell (service worker, manifest) is not part of this release. Account sync between web and iPhone is planned (`docs/plans/web-version-plan.md` §8.3) and not yet shipped.
- Web diary storage: the diary is stored in this browser only. Nothing syncs between tabs, devices or accounts in this release. Two-tab safety (plan W-02) is part of the web build and is pending integration.

## Capabilities and Constraints

- Offline USDA SR Legacy + Foundation + Branded packaged food catalog (41 verified branded items with GTIN/UPCs + curated & expanded whole foods).
- Real barcode lookup, guest custom-food sign-up gate (real Supabase GoTrue REST when configured, honest unconfigured disclosure locally), and visual photo-to-gram food estimator.
- Web limits: barcode and photo capture fall back to a file picker on desktop. The web build does not promise camera or speech input. Account and guest UI stay local-only in M1; the sign-in and sync states are shown truthfully.
- **Hard honesty rules:** never invent unreported nutrient values (blanks stay `—`), never claim AI camera certainty when estimating portions visually, never fake OAuth or sign-in success, never auto-shift stale drafts silently, never claim sync, camera or account abilities the platform does not have. On the web, the diary says "Stored in this browser only" until a sync round trip has succeeded.
- Preserve existing Capacitor/React/Vite shell and all core logging/recovery/accessibility invariants.

## Brand Commitments

- **Name:** Mike
- **Signature Accent:** Stone & Tide (`DESIGN.md` §1, canonical values in `src/styles/app.css` §0). Ink CTA (`#111417` light / `#F1F3F4` dark) on Crisp Clinical canvas (`#F4F5F6` / `#0E1012`), with the Tide accent (`#0A6C74` / `#5CC6CC`) for focus, selection and verified states. Macro colours are Protein `#4169D8`, Carbs `#B8780E`, Fat `#CF5F5F` (dark variants in `DESIGN.md` §1). Calm and clinical on both platforms, and **never violet or lavender**.
- **Mascot:** Complete capital **"M"** character colored by the three macronutrients (Protein, Carbs, Fat, as drawn in the current artwork; new UI uses the Stone & Tide macro tokens), wearing round glasses with a botanical sprout, **animated legs that light up with energy**, and **micronutrient orbital focus** (floating vitamin/mineral pips). Used as a bespoke studio-illustrated hero asset on Welcome/Result and a crisp minimal emblem in the header.
- **Voice:** Direct, warm, truthful, non-judgmental. Controls name their action; estimates and limits are stated plainly.

## Evidence on Hand

- Verified offline USDA catalog (`src/data/foods.ts`, `src/data/brandedFoods.ts`, `src/data/usdaExpanded.ts`).
- Authoritative FDA Daily Values & NIH/NASEM DRI reference tables (`src/data/nutrientReferenceTables.ts`).
- 845+ Vitest unit tests and 121+ Playwright E2E regression tests.
- Absence: cloud Supabase credentials are intentionally unset in local development builds and must never be faked.

## Product Principles

1. **Speed first, depth on demand:** empty states and logging flows stay compact and effortless; Cronometer-grade micronutrient breakdowns are always one glance or tap away.
2. **Radical nutritional honesty:** show exact grams, exact sources, rounding notes, and dashes for unknown data.
3. **Native iOS restraint:** crisp grouped inset lists, clear hairlines, tabular numbers, 44pt+ touch targets, zero web-wrapper clutter. On desktop web, dense table rows (40 px) and icon buttons (32 px) are allowed only for a fine pointer; touch keeps 44–48 px (`DESIGN.md` §5).
4. **Recognizable Stone & Tide identity:** calm clinical surfaces let the ink CTA, Tide accent, macro colors, and energized M-mascot stand out immediately.

## Accessibility & Inclusion

- WCAG AA minimum (`>= 4.5:1` body text, `>= 3:1` non-text UI/tracks) in both Light and Dark Mode.
- Full Dynamic Type scaling through Accessibility Extra Large without overlap, truncation, or clipped validation errors (iOS).
- Web: every action reachable by keyboard alone, a visible 2 px focus ring, and no serious or critical axe findings (`DESIGN.md` §5). These are checked by the tester tickets (plan W-T1), not yet verified for the whole web build.
- `prefers-reduced-motion: reduce` keeps all state transitions immediate and clear without decorative motion.
