# Product

<!-- impeccable:product-schema 1 -->

## Platform

ios

## Users

Health-conscious iPhone users who want the logging speed and clean minimalism of Hevy and MacroFactor paired with the serious micronutrient depth of Cronometer — without forced account walls, diet guilt, or fabricated nutrition estimates.

## Product Purpose

Mike is a fast, privacy-first nutrition and micronutrient diary for iOS (built with React, Vite, and Capacitor). Users log whole foods, USDA branded packaged groceries, barcodes, or visual photo/portion estimates to see real macronutrient balance and vitamin/mineral coverage against FDA Daily Values or optional personalized DRI references.

## Positioning

- **Hevy × MacroFactor clarity with Cronometer micronutrient rigor:** uncluttered clinical-daylight screens, instant single-tap logging, tabular numbers, and deep vitamin/mineral tracking where unknown values always stay `—` (never fabricated zeros).
- **Guest-first, offline-capable, zero sign-up wall:** search the full offline USDA whole-food and branded packaged catalog, scan barcodes, estimate food portions from photos, and track daily nutrients privately on-device. Accounts (real Supabase Auth) are optional and required only when saving custom nutrition labels or cloud sync.
- **Visual photo portion estimation:** snap or upload a food photo and estimate grams transparently using visual hand/plate anchors, preparation/density factors, and verified USDA scaling before adjusting or logging.

## Operating Context

- Primary target: iPhone portrait (390×844 / 402×874) inside Capacitor WKWebView, supporting Light Mode, Dark Mode, Dynamic Type up to Accessibility Extra Large (`accessibility-extra-large`), and `prefers-reduced-motion: reduce`.
- Works 100% offline with local storage persistence (`bloom:v1`) and durable unfinished-log recovery.

## Capabilities and Constraints

- Offline USDA SR Legacy + Foundation + Branded packaged food catalog (41 verified branded items with GTIN/UPCs + curated & expanded whole foods).
- Real barcode lookup, guest custom-food sign-up gate (real Supabase GoTrue REST when configured, honest unconfigured disclosure locally), and visual photo-to-gram food estimator.
- **Hard honesty rules:** never invent unreported nutrient values (blanks stay `—`), never claim AI camera certainty when estimating portions visually, never fake OAuth or sign-in success, never auto-shift stale drafts silently.
- Preserve existing Capacitor/React/Vite shell and all core logging/recovery/accessibility invariants.

## Brand Commitments

- **Name:** Mike
- **Signature Accent:** Vibrant Coral (`#D94632` light / `#FF6F59` dark) paired with Botanical Emerald (`#14805A` / `#38D194`) on Crisp Clinical Daylight surfaces — unmistakable, never generic black-and-white, and **never violet or lavender**.
- **Mascot:** Complete capital **"M"** character colored by the three macronutrients (Protein teal-emerald, Carbs warm amber, Fat signature coral), wearing round glasses with a botanical sprout, **animated legs that light up with energy**, and **micronutrient orbital focus** (floating vitamin/mineral pips). Used as a bespoke studio-illustrated hero asset on Welcome/Result and a crisp minimal emblem in the header.
- **Voice:** Direct, warm, truthful, non-judgmental. Controls name their action; estimates and limits are stated plainly.

## Evidence on Hand

- Verified offline USDA catalog (`src/data/foods.ts`, `src/data/brandedFoods.ts`, `src/data/usdaExpanded.ts`).
- Authoritative FDA Daily Values & NIH/NASEM DRI reference tables (`src/data/nutrientReferenceTables.ts`).
- 845+ Vitest unit tests and 121+ Playwright E2E regression tests.
- Absence: cloud Supabase credentials are intentionally unset in local development builds and must never be faked.

## Product Principles

1. **Speed first, depth on demand:** empty states and logging flows stay compact and effortless; Cronometer-grade micronutrient breakdowns are always one glance or tap away.
2. **Radical nutritional honesty:** show exact grams, exact sources, rounding notes, and dashes for unknown data.
3. **Native iOS restraint:** crisp grouped inset lists, clear hairlines, tabular numbers, 44pt+ touch targets, zero web-wrapper clutter.
4. **Recognizable coral-and-emerald identity:** calm clinical surfaces let the signature coral CTA, macro colors, and energized M-mascot stand out immediately.

## Accessibility & Inclusion

- WCAG AA minimum (`>= 4.5:1` body text, `>= 3:1` non-text UI/tracks) in both Light and Dark Mode.
- Full Dynamic Type scaling through Accessibility Extra Large without overlap, truncation, or clipped validation errors.
- `prefers-reduced-motion: reduce` keeps all state transitions immediate and clear without decorative motion.
