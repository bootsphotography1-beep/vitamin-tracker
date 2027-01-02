# Mike: App Privacy answers, privacy manifest and App Review notes

Written 2026-12-09 for the Guideline 5.1.2(i) rejection of version 1.0 (140)
(submission `fbf1ce68-2d3e-419e-bb50-a70abf0ae9bb`). App Store Connect said the
app collects Purchase History, Other Usage Data and Other Data Types **to track
users**, but the app never asks for App Tracking Transparency permission.

**Finding: Mike does not track.** The label answers were wrong. The fix is
Apple's option (a): correct the App Privacy answers. No ATT prompt is needed.

Keep three things in step whenever data handling changes:

1. App Store Connect › App Privacy (the answers below)
2. `native/ios/App/App/PrivacyInfo.xcprivacy` (the same data types)
3. `landing/privacy.html` (deployed to https://mike-beta.pages.dev/privacy)

## Why nothing here is "tracking"

Apple defines tracking as linking data from this app with data from other
companies' apps, websites or offline properties for targeted advertising or
advertising measurement, or sharing it with data brokers. Checked on
2026-12-09:

- No ad, attribution or analytics-for-ads SDK in the app: no Meta/Facebook,
  Google Ads/Firebase, TikTok, AppsFlyer, Adjust or Branch. The only native
  packages are Capacitor and RevenueCat (`purchases-ios`, since Build 162).
- No IDFA. Mike never asks for ATT permission, so the advertising identifier is
  all zeros. Mike never turns on RevenueCat's attribution or AdServices token
  collection, so RevenueCat receives no advertising or attribution data.
- RevenueCat (subscriptions): receives purchase history, the account UUID as
  its app user id (never an email; an anonymous RevenueCat id for guests) and
  device data the SDK needs to validate purchases (including the identifier
  for vendor). No ad-network integrations are connected.
- Crash reports (Build 162): Mike's own code sends crash details, scrubbed on
  the device (no emails, tokens, food names, typed text, nutrition, health or
  GLP-1 values, no URL queries), to Supabase `crash_reports` and PostHog error
  tracking, with the account UUID when signed in. There is no crash SDK. The
  PostHog flag `crash_reporting_enabled` turns it off.
- PostHog: first-party product analytics only. No autocapture, replay,
  heatmaps or surveys. Events carry the Supabase account UUID once the person
  signs in. PostHog derives coarse location (country, region, city) from the
  IP address (GeoIP); the app sends nothing that turns this off. For it to
  work, PostHog's project setting "Discard client IP data" must be OFF.
- Google Gemini (through `supabase/functions/mike-chat`) is used only to log
  food. Mike's AI answers and recipes are off (`src/lib/mikeFeatures.ts`), so
  the shipping build sends Gemini only `voice_log` (the words of a typed or
  spoken food line, plus the hour) and `label_ocr` (a label photo, plus the
  barcode). No diary summary, targets or Apple Health data, and nothing
  derived from Health, goes to Gemini.
- Meal photos (Build 218, 2027-01-01): Mike Pro and founding members only.
  `services/llm-gateway` (Cloudflare) checks Pro, strips photo metadata and sends
  the photo to Gemini's **paid** tier, or Cloudflare Workers AI during outages.
  It refuses Gemini unless `GEMINI_BILLING_TIER=paid`. Mike stores no photo. The
  app asks separately, the first time a Pro account opens photo logging. Typed
  logs, labels and Coach do not use this gateway.
- The `mike-chat` key's billing tier could not be confirmed from this Mac (no gcloud, and
  Supabase secrets are write-only). The wording assumes Google's **free
  (unpaid) tier**: Google may use the content to improve its products,
  including human review. That is disclosed in the consent sheet, More ›
  Privacy and policy section 4. It is not advertising and not tracking.
- PostHog: no destinations or exports to any ad platform (confirmed by Fin,
  2026-12-09).

## App Privacy answers (App Store Connect)

"Do you or your third-party partners collect data from this app?" **Yes.**

For every type below, "Used to track you" is **No**.

| Category | Data type | Linked to the user? | Purposes | Where it comes from |
|---|---|---|---|---|
| Contact Info | Name | Yes | App Functionality | Sign in with Apple or Google may share a name (Supabase Auth) |
| Contact Info | Email Address | Yes | App Functionality | Account sign-in (Supabase Auth) |
| Health & Fitness | Health | Yes | App Functionality, Analytics | Diary, goals, age, sex, height, weight backed up to the account; coarse setup choices in PostHog. Nothing Health-related goes to Gemini; Apple Health records never leave the phone |
| Health & Fitness | Fitness | Yes | App Functionality, Analytics | Activity level (chosen, or set from Apple Health) in the profile and as a category in PostHog |
| Location | Coarse Location | Yes | Analytics | PostHog estimates country and city from the IP address |
| User Content | Photos or Videos | No | App Functionality | Nutrition-label photos, and meal photos from Mike Pro photo logging (Build 218), read by Gemini. Mike does not store them; Google keeps paid-tier requests for a limited time (55 days) for abuse checks |
| User Content | Other User Content | Yes | App Functionality | Typed or spoken food logs (to Gemini), and barcode products a signed-in person contributes |
| Search History | Search History | No | App Functionality | Food searches to USDA and Open Food Facts |
| Identifiers | User ID | Yes | App Functionality, Analytics | Supabase account UUID, shared with RevenueCat and PostHog |
| Identifiers | Device ID | Yes | App Functionality, Analytics | Identifier for vendor (RevenueCat) and PostHog's random install ID. Never the IDFA |
| Purchases | Purchase History | Yes | App Functionality, Analytics | RevenueCat subscription status and purchase events (package, coarse error category), mirrored as PostHog events; Premium status in Supabase `user_entitlements` |
| Diagnostics | Crash Data | Yes | App Functionality | Scrubbed crash reports (error type, message and stack with personal details removed, app version, screen name) in Supabase `crash_reports` and PostHog error tracking |
| Diagnostics | Performance Data | Yes | App Functionality, Analytics | Coarse launch time (rounded to 100 ms, bucketed) in PostHog |
| Usage Data | Product Interaction | Yes | Analytics | Screens viewed, time on screen, named taps (PostHog) |
| Usage Data | Other Usage Data | Yes | Analytics | App open and close, local hour, weekday and time zone (PostHog) |
| Other Data | Other Data Types | Yes | App Functionality, Analytics | Diet pattern, foods to avoid, founding-member and Premium status (Supabase, PostHog) |

**Not collected:** Phone Number, Physical Address, Other User Contact Info,
Payment Info, Credit Info, Other Financial Info, Precise Location, Sensitive
Info, Contacts, Emails or Text Messages, Audio Data (speech is turned into text
by Apple; Mike never gets the audio), Gameplay Content, Customer Support,
Browsing History, Advertising Data, Other Diagnostic Data.

Coarse Location is kept on purpose (owner, 2026-12-09). It is IP-derived
only: Mike asks for no location permission and does not use Core Location.

## Review notes (App Review Information › Notes)

> Tracking: Mike does not track users and does not use AppTrackingTransparency.
> It contains no advertising or attribution SDK and never accesses the
> advertising identifier. RevenueCat (subscriptions) and PostHog (first-party
> product analytics) are not used for tracking and are not connected to any ad
> network or data broker. The App Privacy answers now say "Not used to track
> you" for every data type, and the privacy manifest declares
> NSPrivacyTracking = false with no tracking domains. Coarse location is
> estimated from the IP address by our analytics provider; the app does not
> request location permission.
>
> Third-party AI: Mike uses cloud AI only to log food. When a user types or
> says what they ate, the words (and the hour of the day) go to Google Gemini
> through our server to work out the foods and portions; when they photograph
> a nutrition label, the photo and barcode number go the same way. Mike's AI
> chat answers and recipe suggestions are switched off in this build, and no
> Apple Health data, or anything calculated from it, is sent to Gemini. We use
> Google's free Gemini API tier, so Google may use the content to improve its
> products, which can include human review. Before the first request the app
> shows "Use Google's AI to log food?", which says what is sent, that it goes
> to Google Gemini, and that Google may use it to improve its products
> including human review. Nothing is sent until the user taps Allow; "Don't
> allow" keeps logging working on the device. To see it, open the Mike tab and
> type a food, for example "2 eggs and toast". The choice can be changed in
> More (tap the profile picture on Today) › Privacy, which also links to the
> privacy policy.
>
> Meal photos: accounts with Mike Pro can photograph a meal. The photo and any
> note go through our server to Google Gemini's paid tier, or Cloudflare Workers
> AI during outages, to suggest foods and portions. Our server does not store
> the photo. Before the first photo the app shows "Use cloud AI for meal
> photos?", and nothing is uploaded unless the user taps Allow. Accounts without
> Mike Pro do not see photo logging.

## Reply to App Review (Resolution Center)

> Hello, and thank you for reviewing Mike.
>
> Mike does not track users. The "Used to track you" answers for Purchase
> History, Other Usage Data and Other Data Types in our App Privacy
> information were set by mistake. We have corrected them in App Store
> Connect, and the app's privacy information no longer lists any data used to
> track you.
>
> Mike has no advertising or attribution SDK, does not access the advertising
> identifier, does not combine app data with other companies' data for
> targeted advertising or advertising measurement, and does not share data
> with data brokers. Purchase and usage data are used only to run
> subscriptions (RevenueCat) and for our own product analytics (PostHog). For
> that reason the app does not ask for App Tracking Transparency permission.
>
> In the new build we also added a privacy manifest that declares no tracking,
> an in-app Privacy page (More › Privacy) with a link to our privacy policy,
> and a consent step before any data is sent to our third-party AI provider,
> Google Gemini. Mike uses Gemini only to log food: the words a user types or
> says to log a meal, and nutrition-label photos. No Apple Health data is sent
> to it. Because we use Google's free Gemini tier, the consent step and our
> privacy policy tell users that Google may use what is sent to improve its
> products, which can include human review. Nothing is sent to Google unless
> the user taps Allow. The privacy policy at
> https://mike-beta.pages.dev/privacy has been updated to match.
>
> Thank you.
