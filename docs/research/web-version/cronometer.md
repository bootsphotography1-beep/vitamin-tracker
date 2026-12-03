# Cronometer desktop web: public visual-reference report

**Research date:** 2026-12-03. **Audience:** Mike. **Scope:** public official Cronometer pages and assets only. This is a pattern reference; do not reuse Cronometer branding, artwork, or copy.

## Evidence limits

The public home and Features pages are reachable. Cronometer's linked support center redirected headless Chromium to a Cloudflare “Just a moment…” challenge on both tested help URLs; I stopped there. The web app itself was not inspected because it requires an account. No sign-in, account creation, or challenge bypass was attempted. Accordingly, all product UI observations below are from public promotional illustrations, not a live desktop session. Desktop behavior, actual user data states, keyboard behavior, and desktop responsive breakpoints remain **unverified**.

## What the public UI illustrations show

- **Navigation / IA:** one dashboard illustration has a segmented top navigation for Dashboard, Charts, Reports, and Snapshots. A diary illustration shows a mobile bottom bar with Discover, Diary, add, Foods, and More. These are separate promotional UI panels; their desktop relationship is unknown. [Screenshot 06](screens/cronometer/06-dashboard.png), [Screenshot 03](screens/cronometer/03-diary.png).
- **Diary and rows:** the diary panel has a date control, Energy Summary link, target control, three circular energy figures, and meal groups. Breakfast is expanded; lunch and dinner are collapsed. Visible breakfast rows combine an item name, time/serving detail, small type icon, and right-aligned kcal. The meal header summarizes kcal and protein/carbs/fat. A separate promotional graphic shows meal and activity rows beside a Calories Consumed bar chart. Food search, add flow, portion editing, and row columns in desktop are **unverified**. [Diary illustration](screens/cronometer/03-diary.png) · [Meal and activity rows](screens/cronometer/08-nutrient-detail.png)
- **Energy and targets:** the diary illustration shows Consumed, Expenditure (labelled “Burned” in screenshot 01), and Remaining as colored ring meters with values; a small target affordance appears beside the summary heading. Screenshot 04 shows a macro-progress panel (Energy 1500/2000 kcal, Protein 45/90 g, Net Carbs 150/150 g, Fat 180/200 g); “Gold” appears in its filename only. Public marketing copy says Cronometer tracks calories and up to 95 nutrients/compounds. Live values, target editing, and free-vs-paid behavior are **unverified**. [Screenshot 01](screens/cronometer/01-energy-summary.png), [screenshot 03](screens/cronometer/03-diary.png), [screenshot 04](screens/cronometer/04-energy-summary-gold.png).
- **Trends and detail:** the public home page includes a graph illustration; the dashboard illustration exposes Charts, Reports, and Snapshots. The Features page describes analysis tools, but does not establish their controls or data behavior. Chart setup, trend ranges, nutrient-detail drill-in, and custom chart affordances are **unverified**. [Home graph](screens/cronometer/02-home-graph.png) · [Weight graph](screens/cronometer/05-weight-graph.png) · [Dashboard](screens/cronometer/06-dashboard.png) · [Features](https://cronometer.com/features/)
- **Settings, density, empty states, keyboard:** not observable in the accessible material; **unverified**.
- **Viewport limits:** the captures are the official assets as served, not browser captures of the app at 1440, 1024, or 768 CSS px. No desktop responsive conclusion can be drawn. The diary and analysis illustrations are narrow/mobile-shaped; dashboard/graph assets depict separate cards. [Screenshot 02](screens/cronometer/02-home-graph.png), [03](screens/cronometer/03-diary.png), [04](screens/cronometer/04-energy-summary-gold.png), [05](screens/cronometer/05-weight-graph.png), [06](screens/cronometer/06-dashboard.png), [07](screens/cronometer/07-diary-analysis.png), [08](screens/cronometer/08-nutrient-detail.png).

## Reference takeaways for Mike

Potential patterns to consider: meal-group disclosure with a compact meal macro summary; a strong daily energy summary; ring meters that pair a visual proportion with explicit values and labels; and distinct analysis destinations for trends and reports. These are suggestions from promotional illustrations only, not claims about Cronometer's live desktop implementation.

## Screenshot provenance

Eight readable official product-UI illustration files were captured from their directly served public CDN assets using headless Chromium at 1440×1000. Seven are distinct; screenshot 07 repeats the core diary UI in screenshot 03. The image files preserve the asset's native presentation; these are not screenshots of authenticated app pages.

| File | Official asset URL | Visible subject |
|---|---|---|
| [01-energy-summary.png](screens/cronometer/01-energy-summary.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/New_EnergySummary_Home.svg | Energy summary panel |
| [02-home-graph.png](screens/cronometer/02-home-graph.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Home_Graph_270x255.svg | Home graph card |
| [03-diary.png](screens/cronometer/03-diary.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Updated_Diaryviewmargins_home.svg | Diary, meals, food rows |
| [04-energy-summary-gold.png](screens/cronometer/04-energy-summary-gold.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Energy-Summary_Gold--270x140.svg | Energy summary panel variant |
| [05-weight-graph.png](screens/cronometer/05-weight-graph.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Weight-Graph_home.svg | Weight graph card |
| [06-dashboard.png](screens/cronometer/06-dashboard.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/New_Dashboardview_home.svg | Dashboard / Charts / Reports / Snapshots |
| [07-diary-analysis.png](screens/cronometer/07-diary-analysis.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/Updated_New_Diary_analyze.svg | Energy rings and breakfast rows already shown in screenshot 03 |
| [08-nutrient-detail.png](screens/cronometer/08-nutrient-detail.png) | https://cdn1.cronometer.com/wf-2026-11-10/images/New_imageOverlay_Home.svg | Meal and activity rows beside a Calories Consumed bar chart |

**Count and shortfall:** 8 usable public UI illustration files, 7 distinct, below the requested 10 by 3. The support center's Cloudflare challenge prevented access to its manual screenshots, and the live web diary is account-gated. Screenshot 07 repeats the core diary UI in screenshot 03; the support and account access limits explain the shortfall.

## Public sources

- https://cronometer.com/ — public home page; navigation, product claims, and illustration assets.
- https://cronometer.com/features/ — public feature overview and analysis claims.
- https://cronometer.com/help/diary.html — attempted manual route; redirected to the challenge.
- https://cronometer.com/help/ — attempted help center route; redirected to the challenge.
