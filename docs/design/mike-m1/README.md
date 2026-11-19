# Mike · first meal and daily tracking

The primary authored both editable light and dark flows in the existing Mike design file. Use the updated daily tracking section as the source for diary, nutrients, and reference settings. Use the first-meal sections for walkthrough, errors, and Quick Log details. The implementation target is the React/Vite web app in the existing Capacitor shell.

- [Daily tracking and nutrient references](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=81-1251)
- [Light first-meal flow](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=80-1245)
- [Dark first-meal flow](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=80-1246)
- [Nutrient detail template and both coverage states](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=83-1467)
- [1024 px opaque navy-edge icon master](../../../assets/mike-icon.png)

| State | Light | Dark |
| --- | --- | --- |
| Diary | `81:1253` | `81:2011` |
| Daily nutrients | `81:1343` | `81:2101` |
| Mineral rows, scrolled | `81:1597` | `81:2355` |
| Nutrient reference settings | `81:1734` | `81:2492` |
| Empty daily totals | `81:1757` | `81:2515` |
| Welcome | `76:609` | `77:867` |
| Choose a meal | `76:623` | `77:881` |
| Food search and portion | `76:657`, `76:687` | `77:915`, `77:947` |
| Draft and edit | `76:712`, `76:1374` | `77:972`, `77:1638` |
| Review and result | `76:733`, `76:768` | `77:993`, `77:1028` |
| Saved diary and batch Undo | `76:803` | `77:1063` |
| Quick Log and later-day confirmation | `76:863`, `76:889` | `77:1123`, `77:1149` |
| Resume, discard, and change meal | `76:921`, `76:1398`, `76:1414` | `77:1181`, `77:1662`, `77:1678` |
| Stale date, failed save, empty review, and saving | `76:970`, `76:995`, `76:1027`, `76:1046` | `77:1230`, `77:1255`, `77:1287`, `77:1306` |
| Partial or unavailable nutrients | `76:1078`, `76:1111` | `77:1338`, `77:1371` |
| Offline and keyboard | `76:1130`, `76:1151` | `77:1390`, `77:1413` |
| Eat better and You dock states | `76:1284`, `76:1324` | `77:1548`, `77:1588` |

## Diary and nutrient references

Keep the primary view typographic. Put energy in a 52 px Inter semibold headline. Align protein, total carbs and total fat in three 20 px columns. Food stays in the diary’s chronological meal groups, with left-aligned names and right-aligned portions. Resting dividers belong to data groups. Use canvas behind the wordmark and behind the major sections. Show the mint Log food action just above the dock.

Use the same macro totals above the nutrients table. Display fiber, all tracked vitamins and choline, and minerals in a single scrollable list. A row has a label, logged amount and reference. Use an em dash for an unavailable amount or reference. Show measured zero as zero, and annotate a known sum with partial food data if other logged foods lack that nutrient. Make each nutrient row open the contributing foods when possible. Example numbers in Figma illustrate composition. Runtime values come from the catalog and the selected reference table.

Reference settings are optional and local. Use an adult age band and the female or male Dietary Reference Intake table when both are selected. Show the active table next to Edit and let a person switch back to general FDA Daily Values. A nutrient may have no published value for the active table. Calories are logged intake, with no calculated personal calorie target in this milestone. Identify published RDA or AI references separately from general label Daily Values. Keep the profile out of the initial logging flow.

Each micronutrient row opens the shared nutrient detail page, including on an empty diary. The page shows the date, logged amount, active reference and how many foods reported an amount. Use three short sections for the nutrient’s function, effects of sustained low intake and food sources. List the day’s contributions and link the evidence below. Back restores the list position and focus. Figma uses one editable component (`83:1468`) with Iron and Iodine in both themes to show reported and unknown amounts.

MacroFactor’s compact food log informed the short rows and prominent totals. Cronometer’s macro and micronutrient organization informed the detailed daily list. Mike uses its own type hierarchy, palette, navigation and layout. [MacroFactor](https://macrofactorapp.com/macrofactor/) · [Cronometer](https://cronometer.com/) · [North American vitamin references](https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/reference-values-vitamins-dietary-reference-intakes-tables-2005.html)

## Materials and interaction

| Token | Light | Dark |
| --- | --- | --- |
| Canvas | `#F0F6F4` | `#01214E` |
| Surface | `#FFFFFF` | `#103460` |
| Quiet control | `#E3EFEE` | `#173B68` |
| Glass | `#FFFFFF` | `#214570` |
| Text | `#01214E` | `#F2F8FE` |
| Secondary text | `#40566B` | `#BAD1EA` |
| Primary / primary ink | `#45F9C1` / `#01214E` | `#45F9C1` / `#01214E` |
| Selection / selection ink | `#DCF7C8` / `#01214E` | `#ADF97A` / `#01214E` |
| Accent | `#FD836E` | `#FD836E` |
| Validation / background | `#9D3828` / `#FFE9E3` | `#FFAC9C` / `#493650` |
| Focus | `#155CA9` | `#80F9D6` |
| Unavailable | `#DDE8EB` | `#25466F` |

At 390 px, use 20 px side gutters, a 350 × 64 px primary action, a 366 × 70 px floating navigation dock and a 350 × 52 px search control. Keep the status and navigation safe areas. Clear about 168 px of bottom scroll padding on the diary to reach the final row. Search text is 16 px. Dock and search material are borderless, with 20 px and 4 px blur respectively. The diary’s mint action uses 18 px blur. Render an opaque semantic surface for reduced transparency or when blur is unavailable. All interactive controls need an accessible name, visible focus and a minimum 44 px target.

Keep the dock stationary across tab changes. Update its selected state on tap, then bring in the newly selected content with a 200 ms ease-out opacity transition and 6 px vertical movement. Preserve each tab’s scroll position. With Reduce Motion, switch immediately. Keep one accessible, focusable tab panel active at a time.

Use existing search and portion surfaces in a draft destination. Save only from Review, show results only after storage succeeds, and keep recoverable errors inline. A draft keeps its original date unless the person chooses Move to today. Mark meals saved on later days only after confirming their new date and slot. Confirm discarding a draft, and make deferral resumable. The result reports the saved batch while Daily nutrients reports the selected diary date.
