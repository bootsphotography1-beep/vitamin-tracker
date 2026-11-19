# Mike · Personalized nutrition

[Editable Figma board](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih?node-id=96-2110) · [Mike’s first-meal motion](../mike-motion/README.md)

[Light onboarding prototype](https://www.figma.com/proto/EZYeeAQZ3xFsG8owT7WDih?node-id=97-2327&starting-point-node-id=97%3A2327) · [Dark onboarding prototype](https://www.figma.com/proto/EZYeeAQZ3xFsG8owT7WDih?node-id=97-2411&starting-point-node-id=97%3A2411)

The target is the React/Vite app in the existing Capacitor shell. The 390 px mobile references use Inter, 20 px gutters, Mike’s light and dark semantic colors, and the current floating dock. Use the existing dashboard and onboarding components in the app. All amounts on the board are examples.

| Screen | Light node | Dark node |
| --- | --- | --- |
| Welcome and optional personalization entry | `97:2327` | `97:2411` |
| Settled welcome and reduced-motion entry | `98:2333` | `98:2346` |
| Nutrition preferences | `96:2372` | `96:2885` |
| Blank optional fields | `96:2409` | `96:2922` |
| Apple Health offer | `96:2446` | `96:2959` |
| Active-energy data | `96:2563` | `96:3076` |
| No readable data | `96:2576` | `96:3089` |
| Request error | `96:2589` | `96:3102` |
| Platform unavailable | `96:2602` | `96:3115` |
| Skipped connection | `96:2613` | `96:3126` |
| Daily nutrients, pie | `96:2112` | `96:2625` |
| Daily nutrients, bars | `96:2195` | `96:2708` |
| Empty and incomplete charts | `96:2459` | `96:2972` |
| Micronutrient progress, scrolled | `96:2290` | `96:2803` |

## Profile and energy

Offer **Personalize nutrition** on the first-meal welcome alongside **Log a meal** and **Do this later**. Saving details, skipping either step, or finishing the wearable setup lets the person continue the first-meal flow. Keep the existing food draft and mascot behavior. Returning users can open **Nutrition profile** and **Apple Health** independently from You. Store profile entries locally. Use a whole-year age, centimeters, kilograms, the female or male published reference table, and selected activity. Blank fields are valid. Apply the DRI table once age and sex are available and keep the general FDA option independent of the energy profile. Preserve earlier `ageBand`-only settings.

Estimate adult maintenance intake with Mifflin–St Jeor: `10 × kg + 6.25 × cm − 5 × age + 5` for male and `− 161` for female. Apply an approximate activity multiplier of 1.2 (Mostly sedentary), 1.375 (Lightly active), 1.55 (Moderately active), or 1.725 (Very active). Round suggested energy to the nearest 50 kcal and use a general split of 20% protein, 50% carbs, and 30% fat with 4/4/9 kcal/g. These default percentages fall within adult Acceptable Macronutrient Distribution Ranges. Compute a suggestion only with all five inputs and positive finite results. Support 19–120 years for the adult profile and explain valid input bounds at validation. Individual requirements vary, including during pregnancy and lactation. [Mifflin–St Jeor](https://pubmed.ncbi.nlm.nih.gov/2305711/) · [Adult macronutrient ranges](https://www.ncbi.nlm.nih.gov/books/NBK208131/) · [Published DRI tables used by Mike](../../nutrition-sources.md)

Display **These estimates are general suggestions and are not intended for medical assessment.** on setup and next to suggested intake. Label chart values **Logged**, **Share**, and **Suggested**. Logged share uses reported grams × 4/4/9, independently of the energy total reported in the diary. Leave share blank when a complete split is unavailable. Expose Pie and Bars as accessible toggle buttons with an optional horizontal swipe on the chart surface. Preserve vertical scrolling and respect Reduce Motion.

## Micronutrient progress

Use the existing one-scroll list and keep every one of the 29 micronutrient detail links, plus the separate fiber row. Give every micronutrient a 100% reference track. Display the actual numeric percentage and cap the drawing at 100%. Use both color and text. Apply `#9D3828` / `#FFAC9C` (light/dark) for below reference and `#087257` / `#67E6AD` for reached; show partial amounts with a **Partial food data** label. Missing amounts, unavailable references, and differing chemical forms have their own neutral states. Measured zero has a zero-length bar and reads **Below · 0%**. Sodium uses a neutral bar below or at its benchmark and a warning color above. Continue opening the detail page and restoring focus and scroll on Back.

## Apple Health

Offer the connection only on explicit tap. The iOS bridge requests read access to `activeEnergyBurned` only and returns local-day totals in kcal. Query the selected diary date, show source and date, and show the amount separately from energy suggestions and food intake. HealthKit does not reveal read denial. Use the same neutral no-data state for a denied or empty read. For an explicit error, offer help and retry. Show platform unavailability in the browser. **Stop importing** disables Mike’s reads and clears the displayed amount. Authorization is managed in Apple Health. Only the local enablement preference is persisted. [HealthKit authorization](https://developer.apple.com/documentation/healthkit/authorizing-access-to-health-data) · [Active energy](https://developer.apple.com/documentation/healthkit/hkquantitytypeidentifier/activeenergyburned)

## Implementation contract

- Extend `NutritionProfile` with `age`, `heightCm`, `weightKg`, `activity` (`sedentary`, `light`, `moderate`, `very-active`) and `referenceMode?: "general"`. Exact adult age derives its age band at storage boundaries. Keep the existing profile key. Optional absent fields stay absent.
- `src/lib/nutritionTargets.ts` exports `ACTIVITY_OPTIONS`, `NUTRITION_ESTIMATE_NOTICE`, `ageBandForAge`, `estimateNutritionTargets(profile)` returning `{ energy, protein, carbohydrates, totalFat } | null`. It also exports `macroEnergyShares(totals)` returning `Record<"protein" | "carbohydrates" | "totalFat", number> | null` with values in percent.
- `src/lib/appleHealth.ts` exports `isAppleHealthAvailable(): Promise<boolean>`, `requestAppleHealthAccess(): Promise<void>`, `readAppleHealthActiveEnergy(date: string): Promise<number | null>`, `isAppleHealthEnabled(): boolean`, and `setAppleHealthEnabled(enabled: boolean): boolean`. Native plugin identity `MikeHealth`, methods `availability`, `requestAccess`, `activeEnergy({date})`, response `{available: boolean}` or `{kilocalories: number | null}` as applicable.
