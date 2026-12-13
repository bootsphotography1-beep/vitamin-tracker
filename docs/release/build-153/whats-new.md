# What's new in Mike, build 153

User-facing list for the App Store "What's new" and the in-app notes. Sentence case, short, no flags or unreleased features. The first seven lines are new in build 153; the rest carry over from build 152.

- Food detail is calmer: one macro card, plain Serving and Meal rows, and a list of the micros in this serving.
- Edit entry follows the same layout and ends at a quiet Delete entry row.
- Barcode scanning merges the results for one product into one match, and shows a short list when a barcode matches different foods.
- Today and Search have a new look: a "Today" title with "N of 28 micros", one card per meal, and one grouped results list with macro dots, calories and the database on the right.
- "+N micros" now counts only the nutrients that have reached their daily target.
- Fixed an empty saved-meal card that could show up on Today.
- Fixed the default macro targets so Today shows the same numbers as Daily targets.
- Today shows your protein, carbs and fat in grams against your targets, right inside the summary card.
- Daily targets now has a macro split: pick a preset or type your own numbers, and reset with Undo.
- Protein, carbs and fat use the same green, blue and coral on Today, Daily targets, Trends and in search results.
- Meals: add, rename and reorder your own meals in More, and every screen follows them.
- Logging is quicker: no confirmation prompts and an Undo toast after deletes.
- Log food has one filter menu: All foods, My foods and Meals.
- Search opens right from the bottom bar, ready to type.
- Create a food now takes every nutrient on the label, including saturated, monounsaturated, polyunsaturated and trans fat, sugar, net carbs and cholesterol, with a serving size menu.
- Label photos keep the printed amount and unit together, and impossible calorie values are blocked.
- Search forgives typos and finds products you have scanned before.
- Trends has a new name, a green and lime look, a quiet Log weight link, and an Apple Health card at the end.
- Sleep, weight and the Apple Health prompt moved from Today to Trends.
- Home screen widgets show your micronutrient progress first. Pick small or medium, and add protein, carbs and fat in grams against your targets.
- Turn on a daily reminder in Preferences for one gentle nudge at the time you usually log.
- Sections you collapse stay collapsed after you close and reopen Mike.
- A lighter setup and a smoother first launch: fewer helper lines, and the splash ring turns into Sprig on the intro.
- Sign in with Apple recovers quietly after a hiccup and offers a guest option only if it still fails.
- Smoother sheets and motion throughout.

---
Notes for the person publishing (not part of the list):

Blood Buddy suggestions are not in this list on purpose: build 153 ships with them off (`VITE_BLOOD_BUDDY_SUGGESTIONS` is unset, default false) because the `food_suggestions` migration `202612060001` is still held. Add the line back only when that migration is applied and the flag is turned on.
The widget needs iOS 17 or later; say so in the App Store text if the "What's new" field allows.
