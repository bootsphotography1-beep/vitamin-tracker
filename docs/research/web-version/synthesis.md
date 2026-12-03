# WEB-05 Synthesis: pattern matrix and desktop IA for Mike (1440 px)

**Date:** 2026-12-03. **Type:** research synthesis plus ASCII wireframes. It is an input to the orchestrator's plan, not a plan, and it contains no UI, code or config. No competitor brand, art or copy is reused.

**Inputs (the only ones read):** [DESIGN.md](../../../DESIGN.md), [cronometer.md](cronometer.md), [myfitnesspal.md](myfitnesspal.md), [secondary.md](secondary.md), [codebase-readiness.md](codebase-readiness.md), plus the screenshots linked below. Viewed directly by the author: CRO-03, CBM-02, MCF-01, MFP-07. Re-viewed in fix round WEB-05-FIX1 (findings SYN-F1–F8 in [tester-report.md](tester-report.md)): CRO-03, CRO-07, CRO-08, CBM-01, CBM-02, CBM-03.

**Labels used throughout.** *Observed* = visible in a linked screenshot or stated in a report with a source URL. *Report-only* = a report states it and I did not re-verify it. *Unverified* = no evidence. *Mike fact* = cited to a section of DESIGN.md or the audit. *Proposal* = a design choice made here, not evidence of any competitor.

---

## 1. Evidence limits (read first)

1. **No competitor was observed in an authenticated desktop session.** Cronometer's evidence is 8 files of official public product-UI illustrations, 7 distinct because one file duplicates the core UI of CRO-03 ([cronometer.md](cronometer.md) "Evidence limits", "Screenshot provenance"); the web app is account-gated and its help centre was behind a Cloudflare challenge. MyFitnessPal's evidence is 8 mobile product-UI images (MFP-07…12, 14, 15), 1 photo mockup that is not counted as product UI (MFP-13) and 6 logged-out desktop web captures (marketing pages, a premium compare table, a public BMR tool); logged-in desktop is not observed ([myfitnesspal.md](myfitnesspal.md) §1–§2). The five secondary products are mobile apps, store listings, marketing mockups and one 2018 help article ([secondary.md](secondary.md)); Lose It! and Yazio help centres were blocked and the Nutritionix consumer site was offline.
2. **Consequence.** Claims about a *classic desktop diary table*, column sets, row hover and keyboard behaviour, desktop search-plus-portion flow, desktop breakpoints, empty states and density are **unverified for every competitor**. Every wireframe below therefore rests on Mike's own shell and tokens plus mobile and promotional patterns, adapted. The dense table in Wireframe 1 is a **Mike design choice**; no competitor is credited with it.
3. **Counts, as reported.** Cronometer 8 files, 7 distinct (CRO-07 repeats the diary UI in CRO-03; target 10 missed by 3). MyFitnessPal 15 = 6 desktop-web + 8 product-UI + 1 photo mockup (MFP-13). Secondary: MacroFactor 3, Lose It! 4, Yazio 3, Carb Manager 4, Nutritionix 2 (both 2018).
4. **Mike side is read-only inspection.** [codebase-readiness.md](codebase-readiness.md) states nothing was run or opened in a browser: every `[infer]` row there is a hypothesis, and no desktop layout at 1024, 1280 or 1440 px has been rendered (§10). The wireframes are not renders of the current shell.
5. **Example data in wireframes is illustrative** (food names, kcal, percentages). Within each wireframe the numbers are made to reconcile with each other; they are not Mike data.

---

## 2. Evidence register

Each ID is a file under `screens/`. The "Exact public source" column is the original public URL the report gives. Capture class: **illus** = official promotional product illustration; **mobile** = mobile-app image; **web** = logged-out desktop page; **site** = vendor marketing/help page; **store** = App Store listing; **help-2018** = stale help article.

| ID | Screenshot | Exact public source | Class | Observed (per report; viewed ones marked ✓) |
|---|---|---|---|---|
| CRO-03 | [diary](screens/cronometer/03-diary.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Updated_Diaryviewmargins_home.svg | illus | ✓ Date control, Energy Summary link, Target control, Consumed/Expenditure/Remaining rings; Breakfast expanded with header "kcals, protein, carbs, fat"; rows with time/serving and right-aligned kcal; Lunch/Dinner collapsed; mobile bottom bar |
| CRO-01 / 04 | [energy](screens/cronometer/01-energy-summary.png), [gold](screens/cronometer/04-energy-summary-gold.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/New_EnergySummary_Home.svg ; https://cdn1.cronometer.com/wf-2026-11-10/images/Energy-Summary_Gold--270x140.svg | illus | Report-only: energy summary panels |
| CRO-02 / 05 | [home graph](screens/cronometer/02-home-graph.png), [weight](screens/cronometer/05-weight-graph.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Home_Graph_270x255.svg ; https://cdn1.cronometer.com/wf-2026-11-10/images/Weight-Graph_home.svg | illus | Report-only: graph cards |
| CRO-06 | [dashboard](screens/cronometer/06-dashboard.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/New_Dashboardview_home.svg | illus | Report-only: segmented Dashboard / Charts / Reports / Snapshots |
| CRO-07 | [07](screens/cronometer/07-diary-analysis.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Updated_New_Diary_analyze.svg | illus | Repeats the energy rings and breakfast rows in CRO-03, so it adds no distinct UI evidence |
| CRO-08 | [08](screens/cronometer/08-nutrient-detail.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/New_imageOverlay_Home.svg | illus | Meal and activity rows beside a Calories Consumed stacked bar chart. Range chips and nutrient drill-in are unverified |
| MFP-07 | [today](screens/myfitnesspal/07-app-today-diary-mobile.png) | https://www.myfitnesspal.com/premium (asset `/_next/static/media/hero-phone-large.10b599b0.png`) | mobile | ✓ Calorie card "976 cal / 2,074" + "1,098 left"; Carbs/Fat/Protein g/target bars; "Diary" list of meal rows with kcal and C/F/P %, "Log" pill and ⋯ per row; bottom bar Today/Plan/+/Progress/More |
| MFP-12 | [progress](screens/myfitnesspal/12-app-strip-progress.png) | https://www.myfitnesspal.com/ (asset `/_next/static/media/restaurant-app-screens.51e6982e.png`, crop) | mobile | Report-only: Progress sub-tabs Overview/Calories/Nutrients/Macros/Steps; insight card; weekly bar chart with stated average |
| MFP-14 / 15 | [meal scan](screens/myfitnesspal/14-mockup-meal-scan-mobile.png), [barcode](screens/myfitnesspal/15-mockup-barcode-scan-mobile.png) | https://www.myfitnesspal.com/pages/home/logged-out-v2/feature-card-mockup-2.png ; https://www.myfitnesspal.com/pages/home/logged-out-v2/feature-card-mockup-5.png (host and path as given in the report) | mobile | Report-only: result sheet with meal selector, per-item verified dot and delete; barcode result with "+" add |
| MFP-13 | [AI coach](screens/myfitnesspal/13-mockup-ai-coach-mobile.png) | https://www.myfitnesspal.com/pages/home/logged-out-v2/feature-card-mockup-1.png (host and path as given in the report) | mobile (photo mockup; not counted as product UI) | Report-only: AI coach intro shown in a photo of a hand holding a phone |
| MFP-05 | [compare](screens/myfitnesspal/05-premium-desktop-compare.png) | https://www.myfitnesspal.com/premium | web | Report-only: Premium-only list includes barcode/meal scan, voice log, custom macro goals, food insights |
| MFP-06 | [BMR tool](screens/myfitnesspal/06-bmr-calculator-desktop.png) | https://www.myfitnesspal.com/tools/bmr-calculator | web | Report-only: public tool, form not submitted; names Mifflin-St Jeor |
| MFP-01…04 | [01](screens/myfitnesspal/01-home-desktop-hero.png) … [04](screens/myfitnesspal/04-premium-desktop-top.png) | https://www.myfitnesspal.com/ ; https://www.myfitnesspal.com/premium | web | Marketing chrome only; **not** product IA ([myfitnesspal.md](myfitnesspal.md) §3) |
| MCF-01 | [food log](screens/macrofactor/01-food-log-timeline-help.png) | https://help.macrofactorapp.com/en/articles/101 | site | ✓ Day strip with kcal and P/F/C bars; hour rows with per-hour totals; food rows with kcal, P/F/C, serving and a pencil edit button; bottom "Search for a food" field with barcode and AI buttons; tab bar Dashboard/Food Log/+/Strategy/More |
| MCF-02 | [settings](screens/macrofactor/02-food-log-settings-help.png) | https://help.macrofactorapp.com/en/articles/218 | site | Report-only: timeline configuration |
| MCF-03 | [trends](screens/macrofactor/03-trends-three-panel-site.png) | https://macrofactor.com/macrofactor/ | site | Report-only: expenditure/weight trend with range chips 1W–All |
| MCF-txt | n/a (report text) | https://help.macrofactorapp.com/en/articles/139 ; https://help.macrofactorapp.com/en/articles/42 ; https://help.macrofactorapp.com/en/articles/215 | site | Report-only: Nutrition Overview with day/week/month micronutrient averages; consumed/remaining toggle; multi-add and quick-add |
| LIT-01…04 | [01](screens/lose-it/01-log-every-meal-appstore.jpg) [02](screens/lose-it/02-snap-food-appstore.jpg) [03](screens/lose-it/03-goals-weight-appstore.jpg) [04](screens/lose-it/04-voice-logging-appstore.jpg) | https://apps.apple.com/us/app/id297368629 ; https://loseit.com/how-it-works | store | Report-only: budget ring with Food/Exercise/Under; photo and voice logging; Goals range chips 1W–Plan |
| YAZ-01…03 | [01](screens/yazio/01-diary-today-site.png) [02](screens/yazio/02-ai-camera-site.png) [03](screens/yazio/03-ai-scan-appstore.jpg) | https://yazio.com/en ; https://apps.apple.com/us/app/id946099227 | site/store | Report-only: Eaten/Remaining ring/Burned, macro bars, meal cards with AI tags; AI camera plus Search tab |
| CBM-01 | [breakfast details](screens/carb-manager/01-daily-log-rings-site.png) (filename says "daily-log-rings"; content is Breakfast Details) | https://carbmanager.com/feature-details/ … food-tracker (page path and image file URL are truncated in secondary.md and not recoverable from allowed reads) | site (mobile promotional capture) | ✓ "Breakfast Details" screen: Meal Macros donut with Carbs / Protein / Fats "x of y g" bars, then a **Meal Nutrition Info table** with Nutrient / Value / % Goal columns (Total Calories, Protein, Total Carbs, Net Carbs, with a Diabetes Carbs sub-row partly cut by the tab bar). Observed in a promotional phone-width capture only |
| CBM-02 | [daily log](screens/carb-manager/02-breakfast-details-site.png) (filename says "breakfast-details"; content is the Daily Log) | https://carbmanager.com/feature-details/food-tracker (image file URL is truncated in secondary.md and not recoverable from allowed reads) | site | ✓ Daily Log: "Today" date stepper, streak line, macro ring ("1,462 cals left") with Carbs / Protein / Fats "x of y g" and an over note; Breakfast meal header shows Carbs/Protein/Fats/Calories as "x of y" with coloured underlines; one food row below; tab bar Daily Log/Goals/Meal Plans/Connect |
| CBM-03 | [week](screens/carb-manager/03-net-carbs-week-site.png) | https://carbmanager.com/feature-details/macros-tracker (path as given in the report) | site | ✓ "My Week" Net Carbs bar chart, S–Sa, with a faint prior-week series behind it; no range chips |
| CBM-04 | [recipe](screens/carb-manager/04-recipe-log-meal-site.png) | https://carbmanager.com/feature-details/food-tracker ; https://help.carbmanager.com/docs/view-progress-charts-of-daily-nutrition-goals-and-totals (paths as given in the report) | site | Report-only: recipe "Log Meal" with servings picker |
| NTX-01 / 02 | [search](screens/nutritionix/01-search-help-2018.png) [track](screens/nutritionix/02-track-tab-crop-help-2018.png) | https://help.nutritionix.com/articles/7665-logging- (as written in the report) | help-2018 | Report-only, stale: predictive search; sections Restaurant/Grocery/Common/History; barcode icon beside the field |

**Mike facts used** (verify at source): palette and tokens [DESIGN.md §1](../../../DESIGN.md); type scale and tabular numerals §2; card 16 px / button 48 px / 14 px radius / Summary Console / 52 px empty meal slot §3; motion §4. Shell and state: desktop grid `216px minmax(0, 808px) minmax(0, 416px)`, max 1480 px ([audit §2](codebase-readiness.md)); three-column desktop shell with rail, main and "Today so far" panel, shared reducer and screens ([audit §0, §3](codebase-readiness.md)); no URL router ([§1](codebase-readiness.md)); one `bloom:v1` localStorage blob, no cross-tab sync ([§5](codebase-readiness.md)); no diary sync client ([§6](codebase-readiness.md)); no app hosting configured ([§7](codebase-readiness.md)).

---

## 3. Pattern matrix

Legend: **A** adopt as seen · **P** adapt · **S** skip · **–** no evidence in that product's material · **?** mentioned but not verifiable. IDs refer to §2. Verdicts are about what Mike should do with the *pattern*, judged from mobile/promotional evidence only.

| # | Pattern | Cronometer | MyFitnessPal | MacroFactor | Lose It! | Yazio | Carb Manager | Nutritionix |
|---|---|---|---|---|---|---|---|---|
| 1 | Day summary (target, consumed, remaining) next to the diary | P CRO-03 | P MFP-07 | P MCF-01 | P LIT-01 | P YAZ-01 | P CBM-02 | – |
| 2 | Meal groups with disclosure and a compact header total | P CRO-03 | P MFP-07 | S (hour timeline) | P LIT-01 | P YAZ-01 | P CBM-02 | – |
| 3 | Per-meal or per-day nutrient table with % of goal | ? | – | – | – | – | P CBM-01 (mobile promo capture) | – |
| 4 | Row anatomy: name, serving, kcal, visible edit/delete action | P CRO-03 | P MFP-07, MFP-14 | P MCF-01 | – | – | P CBM-02 | – |
| 5 | Time-ordered (hourly) log | – | – | S MCF-01 | – | – | – | – |
| 6 | One add entry with several modes (search, barcode, photo, voice) | ? | P MFP-14/15 | P MCF-01 | P LIT-02/04 | P YAZ-02 | P CBM-txt | P NTX-01 |
| 7 | Premium-gated logging helpers | – | S MFP-05 | – | – | – | – | – |
| 8 | Grouped / predictive search results | – | – | – | – | – | – | P NTX-01 |
| 9 | Portion picker with meal selector and live effect | ? | P MFP-14/15 | P MCF-txt | – | – | P CBM-04 | – |
| 10 | Consumed / remaining toggle | – | S (fixed "left") MFP-07 | A MCF-txt | – | – | – | – |
| 11 | Range-chip trend charts | ? (CRO-02/05 bar and line charts, no chips observed) | P MFP-12 (weekly bars; no chips observed) | P MCF-03 (report-only) | P LIT-03 (report-only) | ? | P CBM-03 (weekly bars; no chips observed) | ? |
| 12 | Micronutrient overview with averages | ? | P MFP-12 | P MCF-txt | ? | ? | – | – |
| 13 | Nutrient drill-in page | ? (none observed; CRO-08 filename misleading) | ? MFP-12 | – | – | – | – | – |
| 14 | Insight / recommendation / assistant | – | P MFP-12; MFP-13 (photo mockup) | P MCF-01 (AI button) | P LIT-02/04 | P YAZ-02 | – | – |
| 15 | Top-level navigation | S (bottom bar) CRO-03; top segmented nav CRO-06 | S (bottom bar) MFP-07 | S MCF-01 | S LIT-txt | S YAZ-txt | S CBM-txt | S NTX-02 |
| 16 | Target and profile settings | ? CRO-03 | P MFP-06 | P MCF-02 | ? | ? | ? | – |
| 17 | Dense classic desktop diary table | ? | ? | ? | ? | ? | ? | ? |

`txt` = from report text in [secondary.md](secondary.md) with the URL in §2, no matching screenshot. Row 17 is deliberately all **?**: no source observed a desktop table.

### Rationale

| # | Mike decision | Why | Evidence class |
|---|---|---|---|
| 1 | **Adapt.** Put the day summary in the context panel beside the diary, not above it; keep Mike's Summary Console contents (kcal, three-macro bar, six micronutrient bars). Skip Expenditure/Burned. | Every product with evidence (six of seven; none for Nutritionix) puts the summary first, but all observed examples are phone-width where "above" is the only option. At 1440 px a beside panel keeps rows above the fold. Mike already has a panel and a duplicate summary ([audit §3](codebase-readiness.md) "two takes on the same summary"). Expenditure has no stated source in Mike's docs. | Mobile and illus only |
| 2 | **Adapt (already in Mike).** Keep collapsible meal groups and the 52 px empty slot ([DESIGN §3](../../../DESIGN.md)). Header adds kcal, P/C/F grams and "% of day". | Cronometer and Carb Manager both show header macros; MFP shows macro percentages instead of grams ([myfitnesspal.md](myfitnesspal.md) §5). Mike's tabular grams match its target-in-grams model; % of day answers "how big is this meal" at a glance. | Mobile and illus only |
| 3 | **Adapt as a Mike choice.** Add `% of target` for the six tracked micronutrients on the meal header's disclosure and in the context panel. | Carb Manager's Breakfast Details capture (CBM-01) shows a per-meal "Meal Nutrition Info" table with Value and % Goal columns for calories, protein and carbs. That is a mobile promotional image, not a desktop table, and it covers calories and macros, not micronutrients; it is the only competitor evidence and is not the source of Mike's D3 table. Mike's six-micronutrient strip ([DESIGN §3](../../../DESIGN.md)) is the product's identity, so a per-meal view of it is a natural extension. | Observed once (CBM-01, promotional mobile capture); desktop and micronutrient use unverified |
| 4 | **Adapt.** Rows show name, serving, kcal, P, C, F and an always-visible ⋯ button; Edit and Delete appear inline on hover and keyboard focus. | Mobile evidence shows visible but small or unlabelled row controls (MCF-01 pencil on every food row; MFP-07 ⋯ on each meal row), not hidden actions. Mike's own delete is swipe-revealed and may be unreachable by mouse ([audit §4 item 3](codebase-readiness.md), risk 6). A visible control is required, not optional. | Mobile and illus; desktop unverified |
| 5 | **Skip for v1.** | MacroFactor's hour timeline is its core model; Mike groups by meal ([DESIGN §3](../../../DESIGN.md)). Whether entries carry time is not established in the inputs. Revisit only with data. | Help article |
| 6 | **Adapt.** One "Add food" entry with mode chips: Search, Barcode, Photo, Voice, Quick log, Custom. Barcode and Photo use a file picker on desktop; voice depends on browser support. | Six products converge on one entry with modes (Cronometer unverified; Nutritionix from 2018). Desktop degradation of `capture` inputs and Web Speech is a Mike fact ([audit §4 item 8](codebase-readiness.md)), so claiming camera-first on web would overpromise. Quick log and Custom already exist as screens. | Mobile/store; desktop unverified |
| 7 | **Skip.** | Gating scan and voice behind a plan is MFP's business model, not a pattern Mike should copy. Mike's docs state accounts are only for custom labels or cloud sync ([audit §6](codebase-readiness.md)). | Logged-out web table |
| 8 | **Adapt.** Tabs under the search field: Results, Recent, Saved portions, Mine. Not Restaurant/Grocery sections. | Nutritionix's sections need a restaurant database Mike is not shown to have (bundled catalogue only, [audit §0, §5](codebase-readiness.md)). Recent and saved portions use state that already persists (`savedPortions`, [audit §1](codebase-readiness.md)). Source is a 2018 article. | help-2018, stale |
| 9 | **Adapt.** Portion lives in the context panel beside results, with a live "this adds" and "day after add" readout and a meal selector. | MFP shows a meal selector in its result sheets (MFP-14/15) and Carb Manager a servings picker (CBM-04); none shows a desktop split. Today portion replaces the whole main column on desktop ([audit §3](codebase-readiness.md), infer), so a split is new layout work built on the existing screen. | Mobile; desktop unverified |
| 10 | **Adopt.** `Eaten / Left` toggle on the summary. | Cheap, local, no new data. MFP fixes "left" and MacroFactor lets users toggle; both are observable in text/screens. | Report text, mobile |
| 11 | **Adapt.** Range chips 7d / 30d / 90d, bars against a target line; optional previous-period comparison. Skip 1Y/All. | Range chips are described, report-only, for MacroFactor (1W–All) and Lose It! (1W–Plan); Cronometer, MyFitnessPal and Carb Manager captures show weekly or unlabelled-range charts with no chips, so chips are an adaptation, not a convergent pattern. Mike's history is local and capped by `bloom:v1` size ([audit §5](codebase-readiness.md)), so long ranges are not promised. | Site and mobile; chips report-only |
| 12 | **Adapt.** Range table of nutrients: bar, average % of target, days met, mini trend. | MacroFactor lists micronutrients with day/week/month averages (report-only). Mike's Nutrients screen exists ([audit §3](codebase-readiness.md)). | Report text |
| 13 | **Mike choice.** Dedicated detail page: today value, range chart, top sources, target basis, Mike's note. | No competitor drill-in is verified; MFP's progress sub-tabs and "Tell me more" are the nearest, on mobile. `NutrientMap` and a `nutrientDetail` flag exist ([audit §1, §4](codebase-readiness.md)). Needs a route to be linkable. | Unverified |
| 14 | **Adapt.** Recommendations list with a visible "Why this?" showing the log values behind each suggestion; an Ask Mike chat in the context panel. Every add action prefills only. | MFP/Lose It!/Yazio market AI features; none shows its reasoning in the evidence. "Why" is a Mike honesty choice. Ask Mike calls a hosted function ([audit §6](codebase-readiness.md) edge functions), so it is network-dependent and its CORS for a web origin is unchecked. | Mobile/marketing |
| 15 | **Skip** the bottom bar. Keep Mike's left rail (Today, Trends, Mike, You). | Competitor evidence is a phone tab bar, except Cronometer's segmented top navigation (Dashboard / Charts / Reports / Snapshots, CRO-06), a separate promotional panel whose desktop relationship is unknown; Mike already has a desktop rail ([audit §1](codebase-readiness.md)). Adding tabs like Strategy/Plans/Discover would be a new product promise. | Mobile; one promo top-nav panel |
| 16 | **Adapt.** Targets and preferences stay under You; the Nutrition profile stays the target source. | MFP's public BMR tool and MacroFactor's timeline settings are the only observed settings material. Mike's settings sections exist ([audit §1](codebase-readiness.md)). | Web tool, help |
| 17 | **Mike choice, unverified attribution.** Dense meal table in the main column, 40 px rows with a pointer, columns Food / Serving / kcal / P / C / F / ⋯. | A desktop window can show seven columns that a phone cannot; table semantics give keyboard and screen-reader row navigation; Mike's numbers are already tabular ([DESIGN §2](../../../DESIGN.md)). No competitor table was seen, so this is risk-bearing and should be user-tested. | Proposal |

---

## 4. Desktop information architecture

**Shell.** Reuse the existing three regions: left rail, main, right context panel ([audit §0, §3](codebase-readiness.md)). Proposal: fix them as two width presets so the shell does not shift between routes, with 24 px outer margins and 24 px gaps. Existing grid is `216px minmax(0, 808px) minmax(0, 416px)` with `gap: var(--space-6)` and max 1480 px; its flexible tracks must shrink at 1440 px by an amount not observed ([audit §2](codebase-readiness.md)). I did not read `--space-6`'s value, so the 24 px gap is a proposal, not a claim about the current value.

| Preset | Used by | Outer margin | Rail | Gap | Main | Gap | Context | Outer margin | Total |
|---|---|---|---|---|---|---|---|---|---|
| **S** | Today, Add food, Nutrient detail, Mike | 24 | 216 | 24 | 760 | 24 | 368 | 24 | **1440** |
| **W** | Trends, You | 24 | 216 | 24 | 840 | 24 | 288 | 24 | **1440** |

Rail 216 is the existing rail track. Main and context change from the existing maxima (808 / 416) to preset values; this is a proposal and the current split at 1440 is unobserved.

**Map of destinations** (rail items are the existing four; others are sub-views):

| Rail item | Main | Context panel |
|---|---|---|
| Today (+ "Add food" button) | Meals table (WF1); Add food search and results (WF2) | Summary (WF1); Portion and effect on the day (WF2) |
| Trends | Nutrients Daily \| Range (WF3); Nutrient detail (WF4) | Filters and selection (WF3); Target basis, contributors, note (WF4) |
| Mike | Recommendations (WF5) | Ask Mike chat (WF5) |
| You | Settings sections (WF6) | Data, sync and account status (WF6) |

**Rail behaviour.** Proposal: highlight the parent item for sub-views (Add food and Meal idea under their parents, Nutrient detail under Trends, Account/Help under You). Today the rail highlights only an exact `state.view` match, so sub-views highlight nothing ([audit §1](codebase-readiness.md)). Add an "Add food" primary button in the rail; Mike's header (wordmark, streak, avatar) sits in a band built for 390 px and may not fit 216 px ([audit §2](codebase-readiness.md), infer).

**Routing prerequisite (proposal, not built).** There is no router and no deep links ([audit §1](codebase-readiness.md)). If desktop is meant to feel like a web app, map views to URLs (for example `/`, `/trends`, `/trends/iron`, `/mike`, `/you/account`) and add an SPA fallback. No app hosting or rewrite exists ([audit §7](codebase-readiness.md)). Until then Back, refresh and links all land on Today. The wireframes do not depend on this, but the "Esc / Back" controls assume overlays map to flags in the reducer.

**Honest constraints that apply to every screen**

- **Local-only.** The diary is in `bloom:v1` in this browser; no client path syncs it ([audit §5–§6](codebase-readiness.md)). Web and phone would be separate diaries. UI must not imply sync.
- **Multi-tab.** Two tabs can overwrite each other's diary (high-confidence inference, [audit §5](codebase-readiness.md), risk 2). Proposal: a "changed in another tab, reload" notice using the existing `reloadDiary` action, not an auto-merge. A notice alone does not stop the stale tab from overwriting newer data on its next save, so the plan must also guard stale writes (mechanism not designed here).
- **Storage ceiling.** About 5 MB per origin is unmeasured; long ranges are bounded by it ([audit §5](codebase-readiness.md)).
- **Offline.** Data is offline-capable; installable offline loading (service worker/manifest) is absent ([audit §5](codebase-readiness.md)).
- **Shell swap.** Crossing 1024 px remounts the tree and drops component-local state ([audit §1](codebase-readiness.md), infer). iPad landscape would get this layout and has coarse pointers.
- **Possible `dailyPlan` fall-through** to Diary when a Meal idea closes ([audit §1](codebase-readiness.md), risk 8). Verify before relying on the Mike → meal idea path in Wireframe 5.

---

## 5. Token and type reference used in the wireframes

All names are real tokens from [DESIGN.md §1](../../../DESIGN.md); "reuse" means used as defined there. **No new tokens are proposed.**

| Role | Token (light / dark in DESIGN §1) | Use below |
|---|---|---|
| App ground | `--mike-canvas` | Behind rail, main, context; the 24 px margins and gaps |
| Panels, rows, cards | `--mike-surface` + `1px solid var(--mike-rule)` | Rail, main cards, context panel; 16 px radius |
| Wells, inactive controls | `--mike-sunken`, `--mike-track` | Table header band, segmented control inactive, bar tracks |
| Ink | `--mike-ink`, `--mike-ink-2`, `--mike-ink-3` | Names and values; serving/meta; captions and placeholders |
| Primary action | `--mike-cta` / `--mike-on-cta` | "Add to Lunch", rail "Add food" |
| Tide accent | `--mike-accent`, `--mike-accent-text`, `--mike-accent-soft` | Active rail item, selected row, (v) verified tag, focus ring, micronutrient fill |
| Macros | `--mike-protein`, `--mike-carbs`, `--mike-fat` (+ `-soft`) | P/C/F column ticks and the three-macro bar |
| Errors / destructive | `--mike-validation`, `--mike-validation-bg` | "Delete all local data", save failures |

**Type scale (reuse, [DESIGN §2](../../../DESIGN.md)):** Page title 30 / 700 / -0.03em; Section heading 18 / 600 / -0.015em; Body 15–16 / 400 / 1.45; Metadata and labels 13 / 500; `font-variant-numeric: tabular-nums` on every kcal, gram, mg and percentage. Table rule (proposal, no new size): food name Body 15, serving and column headers 13 / 500 in `--mike-ink-2`, numbers Body 15 tabular and right-aligned.

**Component dimensions.** Reuse: card 16 px radius, button 48 px min height, 14 px radius, 52 px empty meal row ([DESIGN §3](../../../DESIGN.md)). **Proposal:** table row 40 px and inline icon buttons with a 32 px hit area under `(pointer: fine)`; keep 48 px and the 44 pt floor under `(pointer: coarse)`. This is a deliberate departure from the 48 px rule for dense desktop rows (24 × 24 CSS px is the WCAG 2.2 minimum, a general standard and not from the inputs). **Focus ring (proposal):** 2 px `--mike-accent` outline with 2 px offset on every row, chip and button; the repo has a global focus rule using a legacy `--color-focus` and 18 `outline: none` declarations whose replacements were not checked ([audit §4 item 5](codebase-readiness.md)).

Wireframe scale: 1 character ≈ 12 CSS px horizontally. The rulers above and below each diagram give exact px; box widths are rounded to whole characters.

---

## 6. Wireframes at 1440 CSS px

Ruler key: `m` outer margin 24 px, `g` gap 24 px. Placeholders in the example data are illustrative.

### Wireframe 1: Today / Diary (preset S)

```text
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
  +- RAIL ---------+  +- MAIN 760: meals table -------------------------------------+  +- CONTEXT 368: summary ------+  
  | Mike  [7]  (me)|  | Today           < Thu 3 Dec >  [Cal]  [Quick log] [+ Add]   |  | Today so far                |  
  |                |  |                                                             |  |                             |  
  | > Today        |  | v Breakfast   372 kcal | P 22 C 59 F 7 | 18% of day   [+]   |  | 1,176 kcal of 2,074         |  
  |   Trends       |  | Food                 Serving      kcal    P   C   F         |  | [########------]  57%       |  
  |   Mike         |  | Rolled oats, dry     60 g        228    8  41   4   [..]    |  | [Eaten | *Left*]  898 left  |  
  |   You          |  | Greek yogurt, plain  150 g        98   13   6   3   [..]    |  |                             |  
  |                |  | Blueberries          80 g         46    1  12   0   [..]    |  | Protein  55/104 g  53%      |  
  | [ + Add food ] |  |                                                             |  | Carbs   166/260 g  64%      |  
  |   key: A       |  | v Lunch       709 kcal | P 30 C 97 F 23 | 34% of day  [+]   |  | Fat      35/70  g  50%      |  
  |                |  | Food                 Serving      kcal    P   C   F         |  |                             |  
  |                |  | Lentil soup          1 bowl      310   18  45   6   [..]    |  | Micronutrients              |  
  |                |  | Whole wheat bread    2 slices    217   11  37   3   [..]    |  | Fiber         41% [##...]   |  
  | Local data only|  | > Olive oil          1 tbsp      120    0   0  14   [..]    |  | Iron          52% [###..]   |  
  | on this browser|  |    ^ focused: [Edit E] [Copy D] [Delete Del] + Undo toast   |  | Vitamin C    104% [#####]   |  
  |                |  | Orange               1 medium     62    1  15   0   [..]    |  | Calcium       38% [##...]   |  
  |                |  |                                                             |  | Magnesium     55% [###..]   |  
  |                |  | > Dinner      empty                                 [+ Add] |  | Vitamin D     12% [#....]   |  
  |                |  | > Snacks      95 kcal | 1 item | 5% of day          [+ Add] |  |                             |  
  |                |  |                                                             |  | [ Open nutrients > ]        |  
  |                |  | Day  1,176 kcal  P 55  C 166  F 35         57% of 2,074     |  | Mike: 2 gaps today  [View]  |  
  |                |  |                                                             |  |                             |  
  |                |  |                                                             |  |                             |  
  +----------------+  +-------------------------------------------------------------+  +-----------------------------+  
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
```

| Region | Role and controls | Tokens and type | Reuse / proposal |
|---|---|---|---|
| Rail 216 | Four destinations, "Add food" button (key `A`), local-data note | `--mike-surface`; active item `--mike-accent-soft` + `--mike-accent-text`; button `--mike-cta` / `--mike-on-cta`; labels 13/500 | Rail reuse; Add-food button, key hint, sub-view highlight **proposal** |
| Title row | Date stepper, calendar, Quick log, Add food | Page title 30/700; buttons 48 px, 14 px radius, secondary on `--mike-sunken` | Reuse buttons ([audit §3](codebase-readiness.md) `DesktopDiary` has Add/Create buttons) |
| Meal table | Per meal: disclosure, kcal, P/C/F g, % of day, `+`; rows with ⋯; focused row shows Edit, Copy, Delete with Undo toast | Header 18/600 sentence-case; name 15; serving 13/500 `--mike-ink-2`; numbers 15 tabular; P/C/F tick `--mike-protein` / `--mike-carbs` / `--mike-fat`; row hover `--mike-sunken`; selected `--mike-accent-soft` | Table, 40 px rows, % of day, inline actions **proposal** (no competitor desktop table verified) |
| Empty meal | One compact 52 px row with `+` | `--mike-surface`, `--mike-rule` | Reuse ([DESIGN §3](../../../DESIGN.md)) |
| Context | Eaten/Left toggle, kcal bar, P/C/F progress, six micronutrient bars with exact %, link to Nutrients, Mike gap link | `--mike-track` tracks; micronutrient fill `--mike-accent`; headings 18/600; labels 13/500 | Content reuse from Summary Console; relocation beside the table and merge with `GuidancePanel` **proposal** ([audit §3](codebase-readiness.md)) |

**States.** *Row:* default, hover, keyboard focus (accent ring), selected. *Empty day:* all meal rows collapse to 52 px slots; context shows 0 and full "left". *Over target:* bar and % use the existing over-target treatment (not read; unverified). *Save failure:* sticky error toast ([audit §5](codebase-readiness.md)), `--mike-validation-bg`. *Another tab changed data:* notice with Reload (proposal).

**Keyboard and mouse (proposal).** Table uses roving tabindex: Up/Down move between rows, Enter opens the portion editor, `E` edit, `D` copy, Delete removes with Undo, `A` opens Add food. Hover reveals the same controls the keyboard reveals on focus. Swipe-to-delete remains for touch; a visible button already exists in `SwipeableFoodRow` ([audit §4](codebase-readiness.md)).

**Risks.** Table columns at 760 px are fine at 1440 but the 1024–1279 px behaviour is unobserved. Seven columns will not fit the 63-character main at larger text sizes without column hiding (unmeasured).

### Wireframe 2: Add Food, search + portion (preset S)

```text
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
  +- RAIL ---------+  +- MAIN 760: search + results --------------------------------+  +- CONTEXT 368: portion ------+  
  | Mike  [7]  (me)|  | Add food                       to: [Lunch v]   [Esc] close  |  | Portion                     |  
  |                |  |                                                             |  |                             |  
  | > Today        |  | +--------------------------------------------------------+  |  | Oatmeal, cooked (v)         |  
  |   Trends       |  | | (/) oat                                            [x] |  |  |                             |  
  |   Mike         |  | +--------------------------------------------------------+  |  | Amount  [ 1 ]  [-] [+]      |  
  |   You          |  | [Search*] [Barcode] [Photo] [Voice] [Quick log] [Custom]    |  | Unit    [ cup        v ]    |  
  |                |  | Results | Recent | Saved portions | Mine                    |  | Meal    [ Lunch      v ]    |  
  | [ + Add food ] |  |                                                             |  | Saved: 1 cup *  [Measures]  |  
  |   key: A       |  | 7 results for "oat"      per default serving     P   C   F  |  |                             |  
  |                |  | Oats, rolled, dry     100 g    379 kcal  13  68   7  (v)    |  | This adds                   |  
  |                |  | > Oatmeal, cooked     1 cup    166 kcal   6  28   4  (v)    |  |  166 kcal  P 6  C 28  F 4   |  
  |                |  | Oat milk, unsweetened 1 cup    120 kcal   3  16   5  (v)    |  |  Fiber +4.0 g   41% -> 58%  |  
  | Local data only|  | Oat bran, raw         1/4 cup   58 kcal   4  16   2  (v)    |  |  Iron  +1.9 mg  52% -> 63%  |  
  | on this browser|  | Granola, oat & honey  1/2 cup  210 kcal   5  34   7         |  |                             |  
  |                |  | Oat bar (custom)      1 bar    190 kcal   4  30   6         |  | Lunch after add: 875 kcal   |  
  |                |  |                                                             |  | Day after add:  1,342 kcal  |  
  |                |  | (v) = verified catalogue entry. Search runs on bundled data |  |                 65% of 2,074|  
  |                |  |                                                             |  |                             |  
  |                |  | Up/Down move   Enter select   Esc back   / focus search     |  | [ Add to Lunch   Enter ]    |  
  |                |  | Barcode/Photo: file picker on desktop (no camera assumed)   |  | [ Cancel          Esc  ]    |  
  |                |  | Quick log: kcal + macros with no food created               |  |                             |  
  |                |  |                                                             |  |                             |  
  +----------------+  +-------------------------------------------------------------+  +-----------------------------+  
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
```

| Region | Role and controls | Tokens and type | Reuse / proposal |
|---|---|---|---|
| Header | Title, meal selector, Esc | Title 30/700; select reuses `MikeSelect` ([audit §4](codebase-readiness.md) Escape handling) | Reuse select; layout proposal |
| Search field | Autofocus; `/` refocuses; clear | Field on `--mike-surface`, border `--mike-rule`, `caret-color: var(--mike-accent)` ([DESIGN §2](../../../DESIGN.md)) | Reuse |
| Mode chips | Search, Barcode, Photo, Voice, Quick log, Custom | Active `--mike-accent-soft` / `--mike-accent-text`; inactive `--mike-sunken`; 13/500 | **Proposal** (modes exist as separate screens) |
| Result table | Name, default serving, kcal, P, C, F, verified tag; Up/Down, Enter | Selected row `--mike-accent-soft`; (v) `--mike-accent-text` | Proposal; verified tags are named in [DESIGN §1](../../../DESIGN.md) |
| Context: Portion | Amount stepper, unit, meal, saved portion, measure guide, "this adds", "day after add", primary and cancel | Primary `--mike-cta`; deltas tabular 15; labels 13/500 | Fields reuse `PortionScreen` logic; split layout and "day after add" **proposal** |

**States.** *No query:* Recent and Saved portions show. *No results:* offer Quick log and Custom food. *Result selected:* portion fills. *Barcode/Photo:* file picker; if camera or `BarcodeDetector` is unavailable, say so rather than hiding the chip ([audit §4 item 8](codebase-readiness.md)). *Portion error:* `--mike-validation` text and surface; amount limits are for the plan to define (no rule was read here).

**Risks.** `AddFoodSheet` is phone-only and has no dialog semantics ([audit §4 item 1](codebase-readiness.md)); this layout mounts the screens in the context panel, not a sheet, and needs focus return to the originating row on close. Search and Portion currently take over the main column ([audit §3](codebase-readiness.md), infer), so the split changes the overlay-flag model (`search.open`, `portion`).

### Wireframe 3: Nutrients / Trends, Range (preset W)

```text
|m|----rail 216-----|g|------------------------------main 840-------------------------------|g|-----context 288-------m|
  +- RAIL ---------+  +- MAIN 840: nutrient range table -----------------------------------+  +- CONTEXT 288 --------+  
  | Mike  [7]  (me)|  | Nutrients                         ( Daily | *Range* )              |  | Filters              |  
  |                |  | Range  [7d*] [30d] [90d]      Nov 27 - Dec 3      Sort: lowest v   |  |                      |  
  |   Today        |  |                                                                    |  | [x] Macros           |  
  | > Trends       |  | Nutrient     avg vs target   Avg    Met   Daily trend (7 days)     |  | [x] Vitamins         |  
  |   Mike         |  | Macros                                                             |  | [x] Minerals         |  
  |   You          |  | Protein      [##########]   96%   4/7   -^-^--^                    |  | [ ] Other            |  
  |                |  | Carbs        [#########.]   88%   2/7   _-^--^_                    |  |                      |  
  | [ + Add food ] |  | Fat          [########..]   81%   1/7   -_--^_-                    |  | Show                 |  
  |   key: A       |  | Vitamins                                                           |  | (*) All              |  
  |                |  | Vitamin C    [##########]  118%   5/7   ^-^^-^^                    |  | ( ) Below 70% only   |  
  |                |  | Vitamin D    [###.......]   31%   0/7   _.._.._                    |  |                      |  
  |                |  | Folate       [######....]   64%   1/7   _-_.-__                    |  | Compare with         |  
  | Local data only|  | Minerals                                                           |  | (*) target           |  
  | on this browser|  | Iron         [######....]   59%   0/7   _-_-.-_                    |  | ( ) previous 7 days  |  
  |                |  | Calcium      [#####.....]   52%   0/7   -_.-_._                    |  |                      |  
  |                |  | Magnesium    [######....]   58%   0/7   ._-._-.                    |  | Selected: Iron       |  
  |                |  | Fiber        [####......]   41%   0/7   ._.-.._                    |  | avg 59%  met 0/7     |  
  |                |  |                                                                    |  | [ Open detail > ]    |  
  |                |  | (Met = days at or above target.  Row Enter -> Nutrient detail.)    |  |                      |  
  |                |  | Chart data = days stored in this browser (bloom:v1); long ranges   |  |                      |  
  |                |  | are capped by local history, not by the app.                       |  |                      |  
  |                |  |                                                                    |  |                      |  
  +----------------+  +--------------------------------------------------------------------+  +----------------------+  
|m|----rail 216-----|g|------------------------------main 840-------------------------------|g|-----context 288-------m|
```

| Region | Role and controls | Tokens and type | Reuse / proposal |
|---|---|---|---|
| Segmented control | Daily \| Range | Inactive `--mike-sunken`, active `--mike-surface` + `--mike-accent-text` | Proposal; reuses the existing Nutrients screen as the Daily view |
| Range chips | 7d, 30d, 90d, date label, sort | 13/500; active `--mike-accent-soft` | **Proposal** (pattern 11) |
| Nutrient table | Grouped Macros / Vitamins / Minerals; bar, avg %, days met, 7-day trend; Enter opens detail | Bars `--mike-accent` on `--mike-track`; macro rows may use `--mike-protein`, `--mike-carbs`, `--mike-fat`; numbers tabular | Proposal; reuses `NutrientsScreen` data |
| Context | Group filters, "below 70% only", compare with target or previous period, selection summary | 13/500 labels; checkboxes follow `accent-color: var(--mike-accent)` ([DESIGN §2](../../../DESIGN.md)) | Proposal |

**States.** *Not enough history:* show days available and disable longer chips. *Zero logged days in range:* empty table with a link to Today. *Over 100%:* bar caps and the % keeps counting (118% shown).

**Risks.** History length is bounded by `bloom:v1` and the unmeasured ~5 MB cap ([audit §5](codebase-readiness.md)). No competitor drill-in or desktop range table is verified. `NutrientMap` exists as a dialog ([audit §4](codebase-readiness.md)); whether this table replaces or complements it is a decision for the plan.

### Wireframe 4: Nutrient Detail (preset S)

```text
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
  +- RAIL ---------+  +- MAIN 760: nutrient detail ---------------------------------+  +- CONTEXT 368: target -------+  
  | Mike  [7]  (me)|  | < Trends / Iron                                  [Esc] back |  | About this target           |  
  |                |  | Iron                                                        |  |                             |  
  |   Today        |  | Today 9.4 / 18 mg  52%   30d avg 58%   Met 0 / 30 days      |  | Target  18 mg / day         |  
  | > Trends       |  | Range [7d] [30d*] [90d]                  Nov 4 - Dec 3      |  | Basis   your nutrition      |  
  |   Mike         |  |                                                             |  |         profile (editable)  |  
  |   You          |  | 100% |------------------------------| target 18 mg          |  | [ Edit in You > ]           |  
  |                |  |  75% |       #   #       #          |                       |  |                             |  
  | [ + Add food ] |  |  50% | ## ## ### ##  ###### ## #####|                       |  | Today's contributors        |  
  |   key: A       |  |  25% |##############################|                       |  | Lentil soup     3.3 mg      |  
  |                |  |      +------------------------------+                       |  | Rolled oats     1.9 mg      |  
  |                |  |       Nov 4       Nov 18        Dec 3     (1 col = 1 day)   |  | Whole wheat bread 1.8       |  
  |                |  |                                                             |  | All others      2.4 mg      |  
  | Local data only|  | Top sources, 30 days                                        |  |                             |  
  | on this browser|  | Food               Times      mg    % of intake             |  | Mike's note                 |  
  |                |  | Lentil soup           6     69.0        22%                 |  | Below target on 30 of 30    |  
  |                |  | Spinach, cooked       9     50.1        16%                 |  | days. Foods you already     |  
  |                |  | Rolled oats, dry     14     43.8        14%                 |  | log that carry iron: see    |  
  |                |  | Beef, lean            3     34.4        11%                 |  | top sources at left.        |  
  |                |  | All other (23)        -    115.7        37%                 |  | [ Ask Mike ]  [ Recs > ]    |  
  |                |  |                                                             |  |                             |  
  |                |  |                                                             |  |                             |  
  |                |  |                                                             |  |                             |  
  +----------------+  +-------------------------------------------------------------+  +-----------------------------+  
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
```

| Region | Role and controls | Tokens and type | Reuse / proposal |
|---|---|---|---|
| Breadcrumb | Back to Trends, Esc | 13/500 `--mike-ink-2` | Proposal; replaces a phone-only back gesture ([audit §1](codebase-readiness.md)) |
| Heading + stats | Name, today value, 30-day average, days met | Title 30/700; stats 15 tabular | Proposal |
| Chart | One column per day, target line at 100 %, range chips | Bars `--mike-accent`; target line `--mike-ink-3`; track `--mike-track` | Proposal; chart library not decided (only `three` is a known dependency, [audit §4 item 9](codebase-readiness.md)) |
| Top sources | Food, times logged, amount, share of intake | 15 / 13; tabular | Proposal; derived from local diary |
| Context | Target and its basis, link to edit in You, today's contributors, Mike's note with Ask Mike and Recs | Cards 16 px radius; note body 15 | Proposal; target source follows the profile (unspecified in inputs) |

**States.** *No data:* "Nothing logged in this range." *Target missing:* hide target line and say why, link to You. *Unknown nutrient id:* return to Trends.

**Risks.** Mike's note text must come from stated log values only; nothing here is medical advice, and wording is for the plan to define. Linkable `/trends/<nutrient>` needs routing that does not exist.

### Wireframe 5: Mike, recommendations (preset S)

```text
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
  +- RAIL ---------+  +- MAIN 760: recommendations ---------------------------------+  +- CONTEXT 368: Ask Mike -----+  
  | Mike  [7]  (me)|  | Mike                              ( *Today* | This week )   |  | Ask Mike                    |  
  |                |  |                                                             |  |                             |  
  |   Today        |  | Gaps right now (today's log vs your targets)                |  | You: what covers iron       |  
  |   Trends       |  |                                                             |  |      without more meat?     |  
  | > Mike         |  | +--------------------------------------------------------+  |  |                             |  
  |   You          |  | | Vitamin D   12% of target                [Why this? v] |  |  | Mike: Lentils and spinach   |  
  |                |  | | Try:  Salmon 100 g [+ add]   Egg 2 large [+ add]       |  |  | are already in your log;    |  
  | [ + Add food ] |  | | Why: 12% at 14:20; 7d avg 31%; no D-rich food logged   |  |  | [Add lentils 1 cup]         |  
  |   key: A       |  | +--------------------------------------------------------+  |  |                             |  
  |                |  | +--------------------------------------------------------+  |  |                             |  
  |                |  | | Calcium     38% of target                [Why this? >] |  |  |                             |  
  |                |  | | Try:  Yogurt 150 g [+ add]   Tofu 100 g [+ add]        |  |  |                             |  
  | Local data only|  | +--------------------------------------------------------+  |  | [ Ask about today...    ]   |  
  | on this browser|  | +--------------------------------------------------------+  |  | [ Send  Enter ]             |  
  |                |  | | Fiber       41% of target                [Why this? >] |  |  |                             |  
  |                |  | | Try:  Lentils 1 cup [+ add]  Oats 60 g [+ add]         |  |  | Needs network: Ask Mike     |  
  |                |  | +--------------------------------------------------------+  |  | calls a hosted function.    |  
  |                |  |                                                             |  | Offline: composer is        |  
  |                |  | Meal ideas for Dinner                                       |  | disabled; the gaps list     |  
  |                |  | [ Lentil bowl  ~520 kcal  Open ]  [ Salmon tray  ~610 kcal ]|  | at left still works.        |  
  |                |  |                                                             |  |                             |  
  |                |  | [+ add] opens Add food prefilled; nothing logs until Enter. |  |                             |  
  |                |  |                                                             |  |                             |  
  +----------------+  +-------------------------------------------------------------+  +-----------------------------+  
|m|----rail 216-----|g|---------------------------main 760---------------------------|g|---------context 368----------m|
```

| Region | Role and controls | Tokens and type | Reuse / proposal |
|---|---|---|---|
| Segmented control | Today \| This week | As Wireframe 3 | Proposal |
| Gap cards | Nutrient, % of target, suggested foods with `+ add`, expandable "Why this?" | Card `--mike-surface`, 16 px; heading 18/600; chips `--mike-accent-soft` | Reuses `RecommendationsScreen` content ([audit §3](codebase-readiness.md)); card layout and "Why" **proposal** |
| Meal ideas | Open idea, add to meal | Secondary buttons | Reuses `MealIdeaScreen` |
| Context: Ask Mike | Thread, composer, send, offline note | Bubbles `--mike-sunken` / `--mike-accent-soft`; composer 48 px | Reuses the chat feature (`mikeChatOpen`); docking in the panel **proposal** |

**States.** *No gaps:* positive statement and no cards. *Offline or function unreachable:* composer disabled with a one-line reason; gap cards keep working because they read local data. *Add:* `+ add` only opens Add food prefilled; nothing is logged without confirmation.

**Risks.** Ask Mike calls a hosted `mike-chat` function with the anon key; CORS for a web origin and whether the function accepts it are unverified ([audit §6 item 7](codebase-readiness.md)). Closing a Meal idea may fall through to Today ([audit risk 8](codebase-readiness.md)). Suggested foods and any claims must come from the app's own data; the examples here are not Mike's content.

### Wireframe 6: Settings / You (preset W)

```text
|m|----rail 216-----|g|------------------------------main 840-------------------------------|g|-----context 288-------m|
  +- RAIL ---------+  +- MAIN 840: settings -----------------------------------------------+  +- CONTEXT 288 --------+  
  | Mike  [7]  (me)|  | > Preferences  | Preferences                                       |  | Status               |  
  |                |  |   Rhythm       |                                                   |  |                      |  
  |   Today        |  |   Reminders    | Appearance                                        |  | Data                 |  
  |   Trends       |  |   Timing       |  (*) System  ( ) Light  ( ) Dark                  |  | this browser         |  
  |   Mike         |  |   Education    |                                                   |  | Sync                 |  
  | > You          |  |   Account      | Data & storage                                    |  | off (not built)      |  
  |                |  |   Help         |  Stored in this browser only                      |  | Account              |  
  | [ + Add food ] |  |                |  key bloom:v1 (localStorage)                      |  | signed out           |  
  |   key: A       |  |                |  Size  1.2 MB (illustrative)                      |  | Other tabs           |  
  |                |  |                |  [ Export data ]                                  |  | reload to refresh    |  
  |                |  |                |  [ Delete all local data ]                        |  | (proposed notice)    |  
  |                |  |                |                                                   |  |                      |  
  | Local data only|  |                | Cloud sync                                        |  | Save errors          |  
  | on this browser|  |                |  Not available: the client has                    |  | sticky toast         |  
  |                |  |                |  no diary sync path today.                        |  | on write fail        |  
  |                |  |                |                                                   |  |                      |  
  |                |  |                | Account                                           |  |                      |  
  |                |  |                |  Signed out        [ Sign in ]                    |  |                      |  
  |                |  |                |                                                   |  |                      |  
  |                |  |                |                                                   |  |                      |  
  |                |  |                |                                                   |  |                      |  
  |                |  |                                                                    |  |                      |  
  +----------------+  +--------------------------------------------------------------------+  +----------------------+  
|m|----rail 216-----|g|------------------------------main 840-------------------------------|g|-----context 288-------m|
```

| Region | Role and controls | Tokens and type | Reuse / proposal |
|---|---|---|---|
| Section list | Preferences, Rhythm, Reminders, Timing, Education, Account, Help | List 15; active `--mike-accent-soft` | Section names from [audit §1](codebase-readiness.md); layout proposal |
| Appearance | System / Light / Dark | Radio with `accent-color: var(--mike-accent)` | Reuses the `data-theme` mechanism ([DESIGN §1](../../../DESIGN.md)) |
| Data & storage | Where data lives, size, Export, Delete all | Destructive text `--mike-validation`; confirmation in a native `<dialog>` | Export panel exists ([audit §4](codebase-readiness.md) `DataExportPanel`); size readout and Delete-all **proposal** |
| Cloud sync | States plainly that sync is not available | 13/500 `--mike-ink-2` | Proposal, truthful to [audit §6](codebase-readiness.md) |
| Account | Sign in / out | Primary button | Reuses `AccountScreen`/`SigninScreen` |
| Context: Status | Data location, sync, account, other-tab notice, save-error state | 13/500 | Proposal |

**States.** *Export running / failed*, *delete confirm* (`--mike-validation-bg` surface), *signed in* (email shown; session token lives in `localStorage`, readable by any script on the origin, so web needs a security review, [audit §6 item 5](codebase-readiness.md)).

**Risks.** The brand-token disagreement between PRODUCT.md (coral/emerald) and DESIGN.md (Stone & Tide) is unresolved ([audit §3](codebase-readiness.md)); these wireframes follow DESIGN.md as the owner-supplied source. Sign-out in one tab does not sign out another (infer, [audit §6](codebase-readiness.md)).

---

## 7. Proposed design choices

Status: **R** = reuse of an existing Mike element, **P** = new proposal. None of these is a verified competitor behaviour.

| ID | Choice | Value | Where | Why | Status |
|---|---|---|---|---|---|
| D1 | Two fixed shell presets | S 24/216/24/760/24/368/24; W 24/216/24/840/24/288/24 (both = 1440) | All screens | Avoid layout shift between routes; fixes unobserved split of existing tracks | P on R grid |
| D2 | Summary moves beside the diary | Context panel, sticky, replaces `GuidancePanel` duplicate | Today | Keep rows above the fold; removes the two-summary problem ([audit §3](codebase-readiness.md)) | P |
| D3 | Dense meal table | 40 px rows, columns Food / Serving / kcal / P / C / F / ⋯; tabular, right-aligned numbers | Today | Desktop width and keyboard rows; **no competitor table verified** | P |
| D4 | Meal header totals | kcal, P/C/F grams, % of day | Today | Answers meal size at a glance; matches Cronometer/Carb Manager header idea | P |
| D5 | Always-reachable row actions | Visible ⋯ plus Edit/Copy/Delete on hover and focus; Delete with Undo | Today, Add food results | Swipe-only actions are unreachable by mouse ([audit §4](codebase-readiness.md)) | P |
| D6 | Keyboard model | `A` add, `/` search, Up/Down, Enter, Esc, `E`, `D`, Delete; roving tabindex | Today, Add food | Desktop expectation; none observed in competitors | P |
| D7 | Pointer-aware targets | 40 px rows, 32 px icon hit area for `(pointer: fine)`; 48 px under `(pointer: coarse)` | All tables | Density without losing touch floor on iPad landscape | P (departs from DESIGN §3 for fine pointers) |
| D8 | Focus ring | 2 px `--mike-accent`, 2 px offset | All interactive | Replace inconsistent focus ([audit §4 item 5](codebase-readiness.md)) | P |
| D9 | Add food split | Results in main, portion in context; meal selector; live "this adds" and "day after add" | Add food | Desktop width; avoids full-column takeover | P on R screens |
| D10 | One add entry with modes | Search, Barcode, Photo, Voice, Quick log, Custom; degrade honestly on desktop | Add food | Six of seven products converge (Cronometer unverified); camera and speech are uneven on web | P |
| D11 | Search tabs | Results, Recent, Saved portions, Mine | Add food | Uses persisted `savedPortions` | P |
| D12 | Eaten / Left toggle | Two-state control on summary | Today context | Pattern 10; local only | P |
| D13 | Range model | Daily \| Range; chips 7d / 30d / 90d; no 1Y/All | Trends | Bounded by local history | P |
| D14 | Range nutrient table | Bar, avg %, days met, 7-day trend, group filters | Trends | One place for daily and trend views | P |
| D15 | Nutrient detail page | Chart + target line, top sources, target basis, contributors, Mike note | Trends | Drill-in not verified at any competitor; Mike's own | P |
| D16 | "Why this?" on recommendations | Expandable evidence line per card | Mike | Honesty about reasoning; competitors' AI shows none in evidence | P |
| D17 | Prefill-only add from Mike | `+ add` opens Add food, never logs | Mike | Avoid silent logging | P |
| D18 | Ask Mike in context panel | Thread plus composer with offline state | Mike | Chat already exists; network dependency stated | P on R feature |
| D19 | Settings list + status panel | Section list in main, status in context | You | Surfaces local-only, sync, account, other-tab state | P |
| D20 | Truthful data copy | "Stored in this browser only", "Sync not available" | You, Today rail | No client sync exists ([audit §6](codebase-readiness.md)) | P |
| D21 | Parent highlight in rail | Add food, Meal idea, Nutrient detail, Account highlight their parent | Rail | Current rail highlights only exact view ([audit §1](codebase-readiness.md)) | P |
| D22 | Other-tab notice | "Changed in another tab. Reload" using `reloadDiary`, paired with a stale-write guard (the plan defines it, for example re-reading the stored blob before saving) | Today, You | Makes the change visible; a notice alone does not prevent an overwrite, so stale writes must also be guarded; no merge claimed | P |
| D23 | Tokens and type | Stone & Tide only; DESIGN §2 scale, no new sizes | All | Consistent with owner-supplied system | R |

---

## 8. Open issues and unverified items

- **Competitor desktop behaviour:** table layout, column sets, keyboard, hover, density, empty states, desktop search-plus-portion, and any real desktop trends or nutrient detail are unverified. A future pass with an owner-authorized test account could check them; no login or challenge bypass was attempted here ([cronometer.md](cronometer.md), [myfitnesspal.md](myfitnesspal.md)).
- **Evidence gaps:** The full Carb Manager food-tracker asset URL is unrecovered, as recorded in [secondary.md](secondary.md), and its CBM-01/02 filenames are swapped relative to content (CBM-01 is Breakfast Details with the "Meal Nutrition Info" table, CBM-02 is the Daily Log); the table is therefore observed, but only in a promotional phone-width capture. Nutritionix evidence is from 2018. Many rows in §2 are report-only; screenshots viewed directly: eight (CRO-03, CRO-07, CRO-08, CBM-01, CBM-02, CBM-03, MCF-01, MFP-07).
- **Mike runtime:** nothing in the audit was rendered. Verify the desktop shell at 1024, 1280 and 1440 px, the `dailyPlan` fall-through, the swipe-delete reveal, `outline: none` replacements and `--space-6`'s value before committing to D1.
- **Scope decisions for the plan:** routing and hosting (prerequisites for linkable pages, no D-number), multi-tab handling, cloud sync (new project, not layout), storage ceiling, security review of a token in `localStorage`, brand-token source of truth (PRODUCT.md versus DESIGN.md), Ask Mike's web origin and CORS.
- **Tablets:** 561–1023 px still gets a letterboxed phone shell ([audit §2](codebase-readiness.md)); these wireframes do not cover it.
