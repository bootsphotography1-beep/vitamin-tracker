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
  Google Ads/Firebase, TikTok, AppsFlyer, Adjust, Branch, RevenueCat or crash
  SDK. The only native packages are Capacitor and SuperwallKit.
- No IDFA. Mike never asks for ATT permission, so the advertising identifier is
  all zeros. SuperwallKit drops an all-zero IDFA, so it never receives one.
- Superwall (subscriptions): has no integrations and no webhooks connected
  (Superwall API `integration_connections` is empty, 0 webhooks). It receives
  purchase events, the account UUID and the identifier for vendor (IDFV). It
  also sends Apple's AdServices attribution token, which Apple provides
  without ATT and does not count as tracking.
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
- The key's billing tier could not be confirmed from this Mac (no gcloud, and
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
| User Content | Photos or Videos | No | App Functionality | Nutrition-label photos read by Gemini. Not stored |
| User Content | Other User Content | Yes | App Functionality | Typed or spoken food logs (to Gemini), and barcode products a signed-in person contributes |
| Search History | Search History | No | App Functionality | Food searches to USDA and Open Food Facts |
| Identifiers | User ID | Yes | App Functionality, Analytics | Supabase account UUID, shared with Superwall and PostHog |
| Identifiers | Device ID | Yes | App Functionality, Analytics | Identifier for vendor (Superwall) and PostHog's random install ID. Never the IDFA |
| Purchases | Purchase History | Yes | App Functionality, Analytics | Superwall subscription status and purchase events, mirrored as PostHog events |
| Usage Data | Product Interaction | Yes | Analytics | Screens viewed, time on screen, named taps (PostHog) |
| Usage Data | Other Usage Data | Yes | Analytics | App open and close, local hour, weekday and time zone (PostHog) |
| Other Data | Other Data Types | Yes | App Functionality, Analytics | Diet pattern, foods to avoid, founding-member status (Supabase, Superwall, PostHog) |

**Not collected:** Phone Number, Physical Address, Other User Contact Info,
Payment Info, Credit Info, Other Financial Info, Precise Location, Sensitive
Info, Contacts, Emails or Text Messages, Audio Data (speech is turned into text
by Apple; Mike never gets the audio), Gameplay Content, Customer Support,
Browsing History, Advertising Data, Crash Data, Performance Data, Other
Diagnostic Data.

Coarse Location is kept on purpose (owner, 2026-12-09). It is IP-derived
only: Mike asks for no location permission and does not use Core Location.

## Review notes (App Review Information › Notes)

> Tracking: Mike does not track users and does not use AppTrackingTransparency.
> It contains no advertising or attribution SDK and never accesses the
> advertising identifier. Superwall (subscriptions) and PostHog (first-party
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
> subscriptions (Superwall) and for our own product analytics (PostHog). For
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
