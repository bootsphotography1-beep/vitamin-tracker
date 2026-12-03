# MyFitnessPal — visual reference for Mike (WEB-02)

Pattern-level reference only. Nothing here is to be copied into Mike's branding, artwork or copy. Every observation cites a screenshot in `screens/myfitnesspal/` or a source URL. Items marked **UNVERIFIED** were not seen in a capture.

## 1. Evidence scope (read this first)

- **No logged-in product was observed on desktop web.** I did not log in, create an account or submit forms.
- The `app.myfitnesspal.com` link on the homepage redirected back to the logged-out homepage in my capture (no account used).
- The Support Center (`support.myfitnesspal.com`) and blog (`blog.myfitnesspal.com`) returned a Cloudflare "Just a moment..." challenge to headless Chromium. I did not try to get past it. Help-center content below comes only from a web-search snippet and is **UNVERIFIED**.
- **Desktop evidence = logged-out marketing pages and the public BMR calculator** (`01`–`06`).
- **Product UI evidence:** eight phone-sized mobile app renderings served on the homepage and premium page (`07`–`12`, `14`–`15`). The retained promotional photo mockup (`13`) is contextual evidence.
- Nothing about keyboard behaviour, empty states, or desktop density was observable. Those are **UNVERIFIED**.

## 2. Screenshot provenance map

Capture method for `01`–`06`: repo-installed `@playwright/test` 1.65.1 (headless Chromium), viewport 1440×900, DPR 1, no zoom, no upscale. The cookie banner (a third-party consent iframe) was closed with its X control only. I did not click Accept or Manage.

| File | Source URL | Surface | Native size / treatment |
|---|---|---|---|
| `01-home-desktop-hero.png` | https://www.myfitnesspal.com/ | Desktop, logged-out home, top of page | 1440×900 viewport capture |
| `02-home-desktop-features.png` | https://www.myfitnesspal.com/ (scrolled to "Nutrition tracking made effortless") | Desktop, logged-out home, feature cards | 1440×900 viewport capture |
| `03-home-desktop-food-database.png` | https://www.myfitnesspal.com/ (scrolled to "Restaurant menus…") | Desktop, logged-out home; the app-screen strip is shown inside desktop phone frames | 1440×900 viewport capture |
| `04-premium-desktop-top.png` | https://www.myfitnesspal.com/premium | Desktop, Premium landing | 1440×900 viewport capture |
| `05-premium-desktop-compare.png` | https://www.myfitnesspal.com/premium (scrolled to "Compare Free vs Premium") | Desktop, feature-comparison table | 1440×900 viewport capture |
| `06-bmr-calculator-desktop.png` | https://www.myfitnesspal.com/tools/bmr-calculator | Desktop, public tool (form shown, **not submitted**) | 1440×900 viewport capture |
| `07-app-today-diary-mobile.png` | https://www.myfitnesspal.com/premium — asset `/_next/static/media/hero-phone-large.10b599b0.png` | Mobile app, Today/diary | 490×1032, unmodified asset |
| `08-app-strip-today-diary.png` | https://www.myfitnesspal.com/ — asset `/_next/static/media/restaurant-app-screens.51e6982e.png` | Mobile app, Today/diary (cropped) | Crop 262×464 from 1428×464 strip, x=3; no resize |
| `09-app-strip-recipes.png` | same strip | Mobile app, Recipes (cropped) | Crop 275×464, x=280 |
| `10-app-strip-barcode-scan.png` | same strip | Mobile app, Barcode scan (cropped) | Crop 275×464, x=572 |
| `11-app-strip-plan.png` | same strip | Mobile app, Plan/Meal planner (cropped) | Crop 270×464, x=862 |
| `12-app-strip-progress.png` | same strip | Mobile app, Progress/Overview (cropped) | Crop 268×464, x=1160 |
| `13-mockup-ai-coach-mobile.png` | https://www.myfitnesspal.com/ — asset `/pages/home/logged-out-v2/feature-card-mockup-1.png` | AI coach promotional photo mockup, excluded from product UI count | 504×434, unmodified |
| `14-mockup-meal-scan-mobile.png` | same host — `feature-card-mockup-2.png` | Mobile app, Meal scan review | 511×501, unmodified |
| `15-mockup-barcode-scan-mobile.png` | same host — `feature-card-mockup-5.png` | Mobile app, Barcode scan result | 378×498, unmodified |

Not used: `feature-card-mockup-3.png` (a person photo) and `-4.png` (a GLP-1 photo with tiles). These are mostly photography, not product UI. The homepage hero, user-submitted photos and the store badges were also excluded.

The **15 captures** include **6 logged-out desktop pages or tools**, **8 product UI images** (`07`–`12`, `14`–`15`), and **1 promotional photo mockup** (`13`). To count as product UI, a capture must show a readable screen with controls, data, or a workflow as its primary subject. The report falls two short of the 10-image target. The public product evidence accessible for this pass came from the premium diary render, one homepage strip, and two usable feature mockups. The live desktop product requires an account, and the Help Center and blog were blocked. The strip crops (`08`–`12`) are about 270 px wide at native size. [Public homepage](https://www.myfitnesspal.com/) · [Premium page](https://www.myfitnesspal.com/premium)

## 3. Navigation and information architecture

**Logged-out desktop header and chrome**
- Homepage header shows only the wordmark and an account icon. Primary CTA is "START FOR FREE" in the hero [01] and "START TODAY" in the sticky header [02, 03].
- A sticky sub-nav of pill links appears while scrolling on the homepage: Reviews, Apps, Advertise With Us, Partnerships [02, 03].
- Premium page sub-nav pills: Features, Compare Premium, Pricing, Reviews [05]; header CTA is "START FREE TRIAL" [05].
- BMR page header: Log In | Sign Up, then a full-width blue bar with COMMUNITY, BLOG, PREMIUM [06].
- PREMIUM is a top-level item in the blue bar on the BMR tool page [06]; footer lists Resources (Premium, Blog, Community, Contact Us, Support Center) and Company (About, Careers, Press, Advertise, Partnerships, For Employers) — source: https://www.myfitnesspal.com/ (text extraction, not a screenshot).

**Logged-in IA** — **UNVERIFIED.** No logged-in desktop capture exists. The mobile bottom bar (Today, Plan, + (centre FAB), Progress, More) is visible in [07] and is the only tab structure I could observe for the product.

## 4. Home / dashboard

Observed only in mobile captures.
- **Top bar:** title "Today" with a dropdown caret, and a number with a bolt icon at the top right [07, 08]. Its meaning is **UNVERIFIED**.
- **Week strip:** seven day letters (S M T W T F S) with check marks on logged days and a dot above one day. The dot is likely "today" — **UNVERIFIED** [07, 08].
- **Calorie card:** "976 cal / 2,074" with a progress bar and "1,098 left" [07]. The same layout shows "598 cal / 2,074 … 1,476 left" in a different capture [08]. The "left" figure sits on the right of the card's top row [07].
- **Macro card:** Carbs, Fat, Protein each show "consumed g / target g" (125/260, 32/70, 47/104), a coloured progress bar, and a swap icon at the top right [07]. Capture 08 shows 45/102, 54/77, 72/130.
- **Diary section below the cards:** "Diary" header with "View all" link [07, 08].

Mike-relevant pattern: calorie summary, then macro row, then per-meal list — all above the fold. This is observed in the mobile app only.

## 5. Diary: meal sections, totals, goal/remaining, add links

Observed in mobile captures only. **Desktop diary layout: UNVERIFIED.**
- **Meal rows, not columns.** Each meal is a card row with an icon, meal name, a summary line of the first items plus "and N more", and a kcal line [07, 08].
  - Breakfast: "Oatmeal and 2 more", 430 cal, C 52% / F 26% / P 22% [07]. Capture 08 shows 256 cal, C 56% / F 32% / P 12%.
  - Lunch: "Chicken Cobb Salad and 3 more", 546 cal, C 50% / F 33% / P 17% [07].
  - A Dinner row is cut off at the bottom [07].
- **Per-meal totals** are shown as kcal plus macro percentages, not as grams [07].
- **Add links:** each meal row has a light-blue pill button labelled "Log" on the right and a "⋯" overflow menu [07, 08]. The global "+" floating action button sits in the bottom bar [07].
- **Daily goal / remaining:** shown in the calorie card, not inside the diary list [07].
- **Meal-level sub-totals in the logging flow:** the meal scan review sheet shows the meal selector as "Lunch ›" with items listed as name + kcal + quantity, each with a green verified dot and a red trash icon [14].

## 6. Search, portion and add

Observed indirectly. A search screen itself was **not** captured.
- **Barcode scan:** viewfinder over a product; the result sheet shows a category selector ("Snacks ›") and a result row with a blue "+" add button. The sample row reads "Oat & Almond Bar — Bite Best · 210 cal" [15]. Camera UI in [10].
- **Meal scan:** camera view with a bracket overlay; the result sheet has a meal selector ("Lunch ›") and per-item rows with a verified state and delete control [14].
- **Recipes browse:** horizontal recipe cards, each with a kcal line and a bookmark icon, grouped under headings such as "Mediterranean" and "Plant-Based Protein" with "View More ›" [09].
- **Plan:** Meal Planner / Groceries / Recipes sub-tabs; "Create", "Edit", "More" buttons; dated day header ("Tuesday, July 23") with meal cards [11].
- **Premium gating on logging helpers:** the Premium comparison lists "Barcode Scan & Meal Scan", "Voice Log (New!)", and "Macro Tracking with Custom Goals" as Premium-only; Free has "Nutrition & Weight Tracking" and "Exercise Tracking" [05].
- **Portion and search-result UI:** **UNVERIFIED.** Official help-center text is not reachable. A search-result snippet (not an official page) describes a search field, selecting an item, and an "Add Food to Diary" action. Treat that as unverified.

## 7. Targets and nutrients

- Calorie target is the denominator of the calorie card, e.g. "/ 2,074" [07, 08].
- Macro targets are shown per macro in grams, e.g. "/ 260", "/ 70", "/ 104" [07]. The Premium table lists "Macro Tracking with Custom Goals" [05].
- Homepage copy says tracking covers "calorie, macro & micronutrient data" [01–03 text, source: https://www.myfitnesspal.com/].
- Progress has a "Nutrients" tab among its sub-tabs (Overview, Calories, Nutrients, Macros, Steps, and a cut-off tab) [12].
- **Editing goals:** UNVERIFIED (no capture).
- **Public BMR tool** (desktop, not submitted): fields for current weight (lbs toggle to kg/stone), height in feet and inches (toggle to cm), age, sex radio buttons, and a CALCULATE button. A side column explains BMR and says the calculator uses Mifflin-St Jeor [06].

## 8. Reports / progress

- **Progress tab header:** title "Progress" with an external-link icon top right; sub-tabs Overview, Calories, Nutrients, Macros, Steps, and a cut-off tab [12].
- **Overview insight card:** a "Tuesday's insight" card with headline "Breakfast shows up daily, later meals don't", supporting text, and a "Tell me more" button [12].
- **Calories bar chart:** a seven-bar weekly chart (S–S) with a "This week's avg 461 cal" label and a chevron to drill in [12]. Bars are blue for filled days and grey for empty days.
- **GLP-1 progress:** the homepage markets a GLP-1 feature ("Manage your GLP-1 progress") with three tiles, Tracking, Reminders and Side effects. Source: https://www.myfitnesspal.com/ (text) and asset `feature-card-mockup-4.png` (viewed in scratch, **not** saved to `screens/`). This is a photo with tiles, not a product screen.
- **Premium:** "Food Insights & Comparison" is Premium-only [05].
- Desktop progress charts: **UNVERIFIED.**

## 9. Keyboard, empty states, density

- **Keyboard / focus:** UNVERIFIED. Not observable from logged-out marketing pages.
- **Empty states:** UNVERIFIED. No empty diary or empty progress capture exists.
- **Density (mobile):** cards are generously padded with large type and few items per screen [07, 08]. Desktop density: UNVERIFIED.
- **Cookie consent:** during capture, the homepage presented a full-width consent banner that blocked scrolling until dismissed. The retained homepage images were taken after dismissal. [Public homepage](https://www.myfitnesspal.com/)

## 10. Public pricing (context only)

From https://www.myfitnesspal.com/premium: Monthly plan $19.99/month; Annual plan $79.99/year, shown as "67% savings over the Monthly Plan". Shown as a plain text fact; the price itself is not evidence of product UI.

## 11. Pattern-level takeaways for Mike (no branding, art or copy)

1. Put the day's calorie summary and macro goals in one summary block above the diary, with a "remaining" figure next to the goal. Observed in [07, 08].
2. Diary rows per meal, each with a kcal line, macro percentages and a single primary "Log" action. Observed in [07].
3. A bottom tab bar with a centred add action. Observed in [07].
4. Logging helpers (scan, voice) are separate entry points with a meal selector in the review sheet. Observed in [14, 15].
5. Keep weekly calorie charts simple: one bar per day, average stated as text. Observed in [12].

## 12. Open issues

- Desktop logged-in diary, search, add-food and reports are **not** observed. A future WEB-02 pass with an authorized test account could check them. Login and account creation are out of scope here.
- Help-center and blog content is blocked by a Cloudflare challenge. Official help text needs a non-challenged route or an owner-approved source.
- Keyboard, empty and density behaviour are not verified.
- Cookie banner was closed via its X control. The resulting consent state was not checked.
