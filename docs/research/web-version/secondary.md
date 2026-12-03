# WEB-03 Secondary competitor evidence: nutrition diary patterns

Scope: pattern-level reference for Mike's desktop nutrition diary. No branding, art or copy is carried over. Observed on 2026-12-03.

Source tags: **[site]** official company page or help center. **[store]** App Store listing (iOS, US). **[help-2018]** Nutritionix help article dated 27 Mar 2018, so treat as stale. **Unverified** means the claim comes from marketing copy only, or the source was blocked.

Access limits: the Lose It! help center (help.loseit.com) and the Yazio help center (help.yazio.com) returned a Cloudflare bot challenge (HTTP 403). I did not bypass it, so their help content is unverified. The Nutritionix consumer site says it is "temporarily offline". No Android/Play listings were captured.

## MacroFactor
- **Nav/IA:** Bottom tabs for Dashboard, Food Log, Strategy and More. Food Log is a timeline by hour. [site] help.macrofactorapp.com/en/articles/218 (timeline config); [site] help.macrofactorapp.com/en/articles/215
- **Diary:** Hour-by-hour timeline with a date strip; each day shows calorie and P/F/C totals per hour. Totals use a "consumed" or "remaining" toggle, switched by swiping. [site] articles/101, 42
- **Add food:** Search bar with barcode and AI icons at the bottom. Logging launches from widgets and long-press actions. Quick-add accepts calories and macros with no food created. Multi-add and "Describe" are also available. [site] articles/215, 40, 41, 216
- **Nutrient targets:** Macro targets with an adaptive plan. Nutrition Overview lists micronutrients and day/week/month averages. Setting: "Show overages" versus "No overages". [site] articles/101, 139, 218
- **Charts:** Expenditure and weight-trend pages with range chips (1W/1M/3M/6M/1Y/All) and a flux band. [site] macrofactor.com/macrofactor/ (3-panel image)
- **Notable:** Configurable timeline hour range, hour-level alignment, and a Hourly Macro Totals toggle. Empty states and keyboard behaviour are **unverified**.

## Lose It!
- **Nav/IA:** Bottom nav with Dashboard, Log, Goals and Discover. [store] apps.apple.com/us/app/id297368629 (screenshots)
- **Diary:** Meal sections with a budget header (Budget, Food, Exercise, "Under/Over" ring) and Protein/Fiber bars. [store] screenshot "Log Every Meal"
- **Add food:** Log tab with multiple entry modes: photo ("Snap your food"), voice ("Listening…" with a live transcript), and search/barcode. [store] listing text: "AI voice & photo meal logging". [site] loseit.com/how-it-works
- **Nutrient targets:** Set macro goals (protein, carbs, fat, sugar), plus "25+ macronutrient and health goals" [store]. [site] "Macro Tracking" blurb.
- **Charts:** Goals screen with range chips 1W–Plan, weight, rate and milestone tiles, and a "Journey" progress bar. [store] "Lose Weight" screenshot
- **Notable:** GLP-1 medication log (new, per listing). Empty states and density are **unverified**.

## Yazio
- **Nav/IA:** Bottom tabs with Diary, Recipes, Fasting, Profile and Pro (from the site mockup). [site] site mockup of the Today screen (yazio.com/en) and [store] listing.
- **Diary:** "Today" summary with Eaten, Remaining (ring) and Burned, plus Carbs/Protein/Fat progress bars, then Breakfast/Lunch/Dinner cards with AI tags. [site] diary mockup
- **Add food:** AI camera with a "Search" tab next to it. Camera guidance copy: "Make sure your meal is well lit and fully within the frame." [site] AI camera mockup. Barcode also listed [store].
- **Nutrient targets:** Macro split is a Pro/free feature; reviewers ask for custom day-specific splits [search summary, unverified].
- **Charts:** Not verified beyond the listing ("visual insights based on calorie tracker history") [store].
- **Notable:** Meal-status rings on each meal card. Empty states are **unverified**.

## Carb Manager
- **Nav/IA:** Bottom tabs: Daily Log, Goals, Meal Plans, Connect. [site] feature-details pages; screenshots show this tab bar.
- **Diary:** Daily Log with a Today/streak header, a macro-ring summary and meal sections. Each meal header shows Carbs/Protein/Fats/Calories as "x of y g" with coloured underlines. [site] screenshots: file `01-daily-log-rings-site.png` shows the Breakfast Details screen, and file `02-breakfast-details-site.png` shows the Daily Log rings. Filenames are kept as saved and do not describe content. Help: help.carbmanager.com/docs/view-progress-charts-of-daily-nutrition-goals-and-totals
- **Add food:** Food tracker is "Scan, or even speak". Recipes and meal plans are linked. Recipe view has "Log Meal" with a servings picker. [site] feature-details/food-tracker; screenshot "recipe log meal"
- **Nutrient targets:** Net carbs and macros are free. The macro-calc sets targets from height and weight. [site] feature-details/macros-tracker
- **Charts:** "My Week" bar chart for net carbs, Mon–Sat, against a faint prior-week series. [site] macros-tracker screenshot
- **Notable:** Meal detail shows a "Meal Nutrition Info" table with % of goal per nutrient, with Net Carbs and Diabetes Carbs as sub-rows (source: `carb-manager/01-daily-log-rings-site.png`, whose content is the Breakfast Details screen). Good pattern for dense nutrient detail. Keyboard and empty states are **unverified**.

## Nutritionix
- **Nav/IA:** Track app tabs: Dashboard, Stats, Track (green central button), Help, Preferences. [help-2018] screenshot "Track tab" crop
- **Diary:** Dashboard is the daily log. Basket-based logging. [help-2018] help.nutritionix.com/articles/7665-logging-your-first-food (full slug recovered from a search index, title "Logging Your First Food"; page not fetched, consumer site offline)
- **Add food:** Search bar with predictive suggestions; sections for Restaurant, Grocery, Common and History; barcode icon beside the search. [help-2018] "Optimized Search" screenshot
- **Nutrient targets:** Calorie and macro goals, and nutrient totals. [store] apps.apple.com/us/app/id1061691342
- **Charts:** Stats view. Details **unverified** (no capture).
- **Notable:** The database claim ("800K+ foods", "1m+ foods") differs between sources. Current app UI is **unverified**; the site is offline.

## Transferable patterns (priority order)
1. Hour timeline with per-hour P/F/C totals (MacroFactor).
2. Budget ring plus "Food / Exercise / Under" summary (Lose It!, Yazio).
3. Consumed/remaining toggle on the summary (MacroFactor).
4. "Meal Nutrition Info" table with % of goal per nutrient (Carb Manager).
5. Multi-mode add (search, barcode, photo, voice) at one entry point (all).

## Screenshots
Files under docs/research/web-version/screens/<product>/. Mapping:
- macrofactor/01-food-log-timeline-help.png <- help.macrofactorapp.com/en/articles/101
- macrofactor/02-food-log-settings-help.png <- help.macrofactorapp.com/en/articles/218
- macrofactor/03-trends-three-panel-site.png <- macrofactor.com/macrofactor/
- lose-it/01..04-*-appstore.jpg <- apps.apple.com/us/app/id297368629 (marketing-framed)
- yazio/01-diary-today-site.png, 02-ai-camera-site.png <- yazio.com/en
- yazio/03-ai-scan-appstore.jpg <- apps.apple.com/us/app/id946099227 (marketing-framed)
- carb-manager/01-daily-log-rings-site.png (filename says Daily Log rings; content is the Breakfast Details screen) <- carbmanager.com/feature-details/…/food-tracker. Full URL not recovered: the original note truncated the ID to "yqjs…". A search-index food-tracker page with a different ID (`x5-75raaacaaoe2g`) does not match that prefix, so it is not used.
- carb-manager/02-breakfast-details-site.png (filename says Breakfast Details; content is the Daily Log rings with "Good Morning James") <- same food-tracker page, same unrecovered status as 01.
- carb-manager/03 <- macros-tracker; 04 <- food-tracker (04 URL also truncated as above).
- nutritionix/01-search-help-2018.png, 02-track-tab-crop-help-2018.png <- help.nutritionix.com/articles/7665-logging-your-first-food [help-2018; slug recovered from search index, page not fetched]

Count: MacroFactor 3, Lose It! 4, Yazio 3, Carb Manager 4, Nutritionix 2 (one a crop, both from 2018). Nutritionix target not met: the consumer site is offline and the App Store listing had no screenshot assets captured.

Excluded: MacroFactor marketing iPhone-back image and Lose It! poster (no UI). Yazio App Store image 1 (duplicate of the site diary). Carb Manager screens 3, 5, 10 (not reviewed).
