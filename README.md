<img src="assets/icon.svg" width="64" height="64" alt="">

# Mike — the nutrition diary that counts what makes you feel good

Mike is a food-first nutrition diary for iPhone (with the same app on the web).
It tracks calories and macros like other apps, and also the vitamins and
minerals in every meal, with Mike — a small green mascot — as your guide and
coach.

> **Not medical advice.** Targets are general estimates from published
> references (FDA Daily Values, NASEM DRIs) and the profile you give. They are
> not a diagnosis or a treatment plan.

## What's in it

- **Onboarding** — your name, age, height, weight, goal and pace, activity
  (set by Apple Health once you sync it), foods to leave out, then your first
  meal (breakfast by default) logged before you create an account to keep it.
  The first sign-in plays a welcome — "Hi, <name>." — that ends on a wheel of
  everyday foods with their calories, macros and top micronutrients.
- **Today** — calories and macros, a daily micronutrient score, check-ins on
  how you feel, a Getting Started checklist, streaks and the day's meals.
- **Logging** — a Log sheet with search across the USDA catalogue, "Your usual"
  ranking for foods you pick again and again, barcode scanning, photo meal
  estimates, quick log, custom label foods and portion scaling with measuring
  guides (cups, spoons, food scale).
- **Nutrients** — every vitamin and mineral against your targets, with the
  foods that contributed. Unknown values stay unknown, never zero.
- **Ask Mike** — a nutrition coach in chat, with meal ideas and recipes.
- **Apple Health** — reads active and resting energy and workouts (Apple
  Health sets your activity level once synced and keeps it current); can save
  logged meals' calories and macros back when you turn that on.
- **Sound and touch** — an onboarding sound kit with haptics timed to each
  sound (You › Sound effects turns the sound off; haptics stay).
- **iPhone extras** — native Sign in with Apple and Google, meal reminders,
  home-screen widgets.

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
npm run e2e        # Playwright tests (tests/e2e)
```

### iPhone app (Capacitor)

```sh
cd native
npm ci
npm run bundle:build   # vite build → native/web (+ provenance manifest)
npx cap sync ios       # copies native/web into the Xcode project
open ios/App/App.xcodeproj
```

Xcode Cloud runs the same steps in `native/ios/App/ci_scripts/ci_post_clone.sh`,
so every cloud build ships the web app from the commit it builds. Built bundles
(`dist/`, `native/web/`, `native/ios/App/App/public/`) are never committed.

## Stack

- React 18 + TypeScript + Vite; one stylesheet with the Stone & Tide tokens
  (`src/styles/app.css`, see [`DESIGN.md`](DESIGN.md)).
- Capacitor 8 iOS shell with native plugins in `native/ios/App/App/`:
  Apple Health, notifications, barcode, food vision, on-device models and
  sign-in; WidgetKit widgets in `native/ios/App/MikeWidgets/`.
- Supabase for accounts and the `mike-chat` Edge Function (the coach);
  PostHog product analytics when a key is configured.

## Data provenance

Catalogue nutrition comes from USDA FoodData Central — the SR Legacy release
(April 2018) with exact FDC IDs, plus Foundation Foods and branded label
records (`src/data/`).

- Folate is carried only as **mcg DFE**; vitamin A only as **mcg RAE**; niacin
  as reported (mg), so no percent of an NE reference is shown for it.
- `null` means the source does not report the nutrient; `0` means it was
  reported as zero. The two are never conflated.

## Verification

`npm run typecheck` and `npm run build` are green; `npm test` runs 1,445 unit
tests across 80 files (2026-12-01).

## Privacy

- Your diary lives on your device (`localStorage`). Creating an account
  (email, Sign in with Apple or Google) goes through Supabase.
- Apple Health is read only after you allow it, and meals are written to it
  only when you turn that on.
- Mike's cloud AI is used only to log food (AI answers and recipes are off in
  `src/lib/mikeFeatures.ts`): typed or spoken food lines and nutrition-label
  photos go through the `mike-chat` Edge Function to Google's Gemini API, and
  only after the person taps Allow on the consent sheet
  (`src/lib/aiConsent.ts`). More › Privacy turns it off again; declining
  keeps everything on the device.
- Subscriptions run through RevenueCat (StoreKit, `purchases-ios` via SPM,
  entitlement `mike_pro`) behind Mike's own paywall screens; purchase events
  also go to PostHog. Premium can also come from Supabase `user_entitlements`
  (grandfathered, RevenueCat or manual grants). Product analytics (PostHog) run
  only when a PostHog key is configured.
- Crashes are reported, scrubbed of personal and health details on the device,
  to Supabase `crash_reports` and PostHog error tracking
  (`src/lib/crashReporting.ts`), behind the `crash_reporting_enabled` flag.
- Mike does not track: no ad or attribution SDK, no IDFA, no ATT prompt. The
  privacy manifest (`native/ios/App/App/PrivacyInfo.xcprivacy`), the App
  Privacy answers and the policy (`landing/privacy.html`) must stay in step;
  see [`docs/launch/app-privacy.md`](docs/launch/app-privacy.md).

Created in [T3 Code](https://t3.codes).
