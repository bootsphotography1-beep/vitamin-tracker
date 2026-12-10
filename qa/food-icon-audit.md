# Food icon audit

Audit only. No app code was changed. Branch `t3/food-icon-audit`, dated 2026-12-10.

Files this audit adds:

- `qa/food-icon-audit.md` (this report)
- `qa/food-icon-map.mjs` (read-only generator; rebuilds the catalogue from `src/data` and maps every food)
- `qa/food-icon-map.csv` (one row per bundled catalogue food: proposed icon, plus what the app shows today)

Regenerate with `node qa/food-icon-map.mjs`. It needs no install and writes only the CSV.

## Summary

- **8,258 foods** in the bundled catalogue (30 curated picks, 41 branded, 7,765 SR Legacy, 422 Foundation).
- **Today:** 503 foods (6.1%) get their own picture (479 v7 flat art, 24 bundled photos). 6,738 (81.6%) get one of 11 group glyphs. 1,017 (12.3%) get the generic bowl.
- **Proposed:** 118 icons in 19 categories. Each food maps to one icon. 8,158 (98.8%) match a rule; 100 (1.2%) fall back to a plated-meal icon.
- **Accuracy:** I hand-checked three random samples (70, 50 and 60 foods). A fresh 60-food sample scored 51 right (85%) before the last round of fixes. Seven of its nine misses are now fixed; two remain. Treat the CSV as a first pass for a designer to review, not a final mapping.
- **Style:** I read "today's flat look" as the v7 filled art. See section 5, and the open decision in section 7.
- **Not measured:** favourites, Quick Log picks and live USDA or Open Food Facts search results live on the device or the network. Section 2 explains how they are handled.

## 1. How food icons work today

**Files**

| File | Role |
|---|---|
| `src/components/ui/FoodRowIcon.tsx` | `FoodRowIcon`, the default row icon. Shows a photo if one matches, otherwise a group glyph. Holds 11 group rules and 12 inline SVG glyph paths. |
| `src/styles/food-row-icon.css` | Tile styling. 40 px default, 12 px radius, sunken background, glyph at 58% of the tile. |
| `src/lib/foodPhotos.ts` | `foodPhotoFor`. 6 narrow rules that match a food's id or name to a bundled JPG. |
| `src/assets/food/*.jpg` | The 6 bundled photos. |
| `src/components/v7/FoodTile.tsx` | Used by the v7 components. Shows v7 art if a rule matches, otherwise falls back to `FoodRowIcon`. Holds 8 art rules. |
| `src/assets/v7/foods/*.svg` | The 8 v7 food illustrations (42×42 viewBox). |
| `src/styles/v7/v7.css` | `.v7-tile` and the tile image at 68% of the tile. |

**Format.** Three formats. I found no emoji in the food icon code. v7 art is SVG imported as a URL. Photos are JPG. Group glyphs are inline SVG `<path>` strings in `FoodRowIcon.tsx` (24-unit grid, 1.65 stroke, round caps).

**Mapping.** Name-based, and pattern-based for photos. Each rule is a regex tested on the food name in order, and the first match wins.
- Photos test the id and name together, so an id can match a rule too.
- Glyphs test the name only. Group order: drink, sweet, legume, egg, fish, meat, dairy, fruit, vegetable, grain, oil.

**Precedence.**
1. v7 art, in `FoodTile` only.
2. Bundled photo.
3. Group glyph.
4. Generic bowl (group `meal`), when no rule matches.

**Where each one shows.**

| Screen | Component | What it shows |
|---|---|---|
| Portion screen | `PortionScreen` → `FoodTile` | v7 art, photo, or glyph |
| Quick Log rows and favourites | `QuickLogScreen` → `v7/FoodRow`, `v7/FavoriteTile` (`FoodTile`) | v7 art, photo, or glyph |
| Diary | `DiaryScreen` → `FoodRowIcon` (48 px) | photo or glyph only |
| Search | `SearchScreen` → `FoodRowIcon` (48 px) | photo or glyph only |

So the v7 illustrations never appear in the Diary or Search lists.

**Mistakes in today's rules.** I checked these against the source files.

- Loose v7 art. `Oil, avocado` shows avocado art. `Pudding, lemon … egg yolk` and `Fish, whitefish, eggs` show egg art.
- Loose photo rules. `Fish, sunfish, pumpkin seed` shows the pumpkin-seed photo. `Yogurt, Greek, strawberry, nonfat` shows the berries-and-oats photo.
- Glyph mistakes. `Tuna, light, canned in water` becomes the drink glyph. `Pasta, homemade, made with egg` becomes the egg glyph. `Oil, avocado` becomes the fruit glyph.

## 2. Coverage

**Bundled catalogue** (`src/data/catalog.ts` assembly, counts from `qa/food-icon-map.csv`).

| Dataset | Foods | Own picture today | Group glyph | Generic bowl |
|---|---:|---:|---:|---:|
| Curated picks (`src/data/foods.ts` + 2 Foundation picks) | 30 | 8 | 21 | 1 |
| Branded (`src/data/brandedFoods.ts`) | 41 | 7 | 30 | 4 |
| SR Legacy (`srLegacyCatalog.ts`, 7,793 records, 28 curated ids removed) | 7,765 | 455 | 6,343 | 967 |
| Foundation (`foundationCatalog.ts`, 424 records, 2 curated ids removed) | 422 | 33 | 344 | 45 |
| **Total** | **8,258** | **503 (6.1%)** | **6,738 (81.6%)** | **1,017 (12.3%)** |

"Own picture" means v7 art or a bundled photo. The catalogue has 8,258 unique ids, with no duplicates.

**Favourites.** Stored per device by food id (`src/lib/foodFavourites.ts`). Nothing is bundled, so there is no count. A favourite shows whatever its food shows, so the table above applies to any favourite that is in the catalogue. Barcode-scanned foods are remembered on the device, and are not in this count.

**Picks.** I read "picks" as the curated list, which the code itself calls "the curated picks" (`src/data/foods.ts`): 30 foods. Quick Log picks (`src/lib/quickLog.ts`: Recent, Saved, Meal) are runtime state and have no count.

**USDA and search results.** Live search (`src/lib/onlineFoodSearch.ts`) queries USDA FoodData Central (Foundation, Survey/FNDDS, SR Legacy, Branded) and Open Food Facts. The app's own comment puts USDA at "400,000+ foods", and the bundled catalogue covers 8,258 of them. I made no network calls, so I did not measure live search results. Section 4 covers how they should be mapped.

## 3. Proposed taxonomy

118 icons in 19 categories. Each food maps to one icon. Similar foods share an icon, so the set is by food type, not by individual food. The count column is how many of the 8,258 catalogue foods map to that icon.

The 30 largest icons cover 63.7% of foods. The 60 largest cover 84.5%. That is a sensible order for drawing.

### Grains & breads (10 icons, 820 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `oats` | Oats, porridge, oatmeal | 11 |
| `cereal` | Ready-to-eat cereal | 208 |
| `grain-bowl` | Cooked grains, flour, starch, baking | 191 |
| `rice-bowl` | Rice (white, brown, wild, risotto) | 29 |
| `bread-loaf` | Sliced bread, toast, cornbread, croutons | 119 |
| `bread-roll` | Rolls, buns, bagels, biscuits, English muffins | 85 |
| `flatbread` | Tortilla, pita, naan, roti, matzo | 21 |
| `pancake` | Pancakes, waffles, crepes, French toast | 34 |
| `croissant` | Croissant, danish, pastry, scone | 40 |
| `cracker` | Crackers, pretzels, rice cakes | 82 |

### Pasta & noodles (3 icons, 112 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `pasta-long` | Spaghetti, linguine, fettuccine | 60 |
| `pasta-short` | Penne, macaroni, shells, lasagna | 30 |
| `noodle-bowl` | Ramen, udon, soba, rice and egg noodles | 22 |

### Sushi & Asian (2 icons, 23 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `sushi` | Sushi, sashimi, nori and seaweed | 11 |
| `dumpling` | Dumplings, ravioli, spring and egg rolls | 12 |

### Seafood (6 icons, 352 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `fish-fillet` | White fish fillet (cod, tilapia, haddock, generic fish) | 141 |
| `fish-steak` | Pink or dark steak (salmon, trout, tuna) | 88 |
| `fish-small` | Small fish (sardine, anchovy, herring, mackerel) | 33 |
| `shrimp` | Shrimp, prawns | 14 |
| `crab-lobster` | Crab, lobster, crayfish | 22 |
| `shellfish` | Clams, mussels, oysters, scallops, squid | 54 |

### Poultry (3 icons, 404 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `chicken-drumstick` | Chicken or turkey leg, thigh, wing, whole bird | 279 |
| `chicken-breast` | Chicken or turkey breast, tenders, nuggets | 65 |
| `duck-goose` | Duck, goose, quail, game birds | 60 |

### Red meat (9 icons, 2,013 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `beef-steak` | Beef cut, steak, roast, veal, generic meat | 946 |
| `beef-ground` | Ground meat, patties, meatballs | 96 |
| `pork-chop` | Pork chop, rib, loin | 217 |
| `lamb-chop` | Lamb, mutton, goat | 264 |
| `bacon` | Bacon, pancetta | 21 |
| `sausage` | Sausage, frankfurter, hot dog, bratwurst | 92 |
| `deli-meat` | Ham, salami, bologna, jerky | 166 |
| `game-meat` | Venison, bison, rabbit, other game | 100 |
| `organ-meat` | Liver, kidney, heart, tripe | 111 |

### Eggs (1 icons, 38 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `egg` | Eggs, omelet, quiche | 38 |

### Dairy (5 icons, 240 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `milk-glass` | Milk, buttermilk, dry milk, whey | 60 |
| `yogurt-cup` | Yogurt, kefir, skyr | 71 |
| `cream-pot` | Cream, sour cream, whipped topping | 31 |
| `butter` | Butter, ghee, margarine | 30 |
| `plant-milk` | Soy, almond, oat, rice, coconut milk | 48 |

### Cheese (4 icons, 119 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `cheese-hard` | Hard cheese (cheddar, parmesan, swiss) | 52 |
| `cheese-soft` | Soft cheese (brie, blue, cream cheese) | 14 |
| `cheese-fresh` | Fresh cheese (cottage, ricotta, feta, mozzarella) | 29 |
| `cheese-slice` | Processed cheese, slices, spread | 24 |

### Fruit (16 icons, 361 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `apple-pear` | Apple, pear, quince | 46 |
| `banana` | Banana, plantain | 14 |
| `citrus-orange` | Orange, tangerine, mandarin, grapefruit | 38 |
| `citrus-lemon` | Lemon, lime | 6 |
| `berries-blue` | Blueberry, huckleberry | 12 |
| `berries-red` | Strawberry, raspberry, blackberry, cranberry | 44 |
| `grape` | Grapes | 9 |
| `stone-fruit` | Peach, apricot, nectarine, plum, cherry | 62 |
| `melon` | Watermelon, cantaloupe, honeydew | 13 |
| `pineapple` | Pineapple | 12 |
| `tropical` | Mango, papaya, guava, lychee, pomegranate | 26 |
| `kiwi` | Kiwi | 4 |
| `avocado` | Avocado, guacamole | 4 |
| `coconut` | Coconut flesh | 8 |
| `dried-fruit` | Raisins, dates, figs, prunes, dried fruit | 35 |
| `fruit-mixed` | Fruit salad, cocktail, mixed or generic fruit | 28 |

### Vegetables (16 icons, 804 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `leafy-green` | Lettuce, spinach, kale, cabbage, cauliflower, bok choy | 163 |
| `broccoli` | Broccoli, broccolini, rapini | 16 |
| `tomato` | Tomato, tomatillo | 34 |
| `cucumber-celery` | Cucumber, pickles, celery, fennel | 33 |
| `carrot` | Carrot | 15 |
| `potato` | Potato, sweet potato, yam, cassava, taro | 128 |
| `onion` | Onion, leek, shallot, garlic, scallion | 35 |
| `pepper` | Bell and chili peppers, jalapeño | 46 |
| `eggplant` | Eggplant | 5 |
| `squash` | Zucchini, summer and winter squash, pumpkin | 54 |
| `corn` | Sweet corn, hominy | 50 |
| `mushroom` | Mushrooms | 38 |
| `asparagus` | Asparagus | 10 |
| `green-pod` | Green beans, peas, edamame, okra | 75 |
| `beet-root` | Beet, turnip, parsnip, radish, rutabaga | 45 |
| `veg-mixed` | Mixed or generic vegetables, artichoke, bamboo shoots | 57 |

### Legumes (4 icons, 311 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `beans` | Kidney, black, pinto, navy, baked and refried beans | 235 |
| `lentil` | Lentils, split peas, dal, mung | 17 |
| `chickpea` | Chickpeas, hummus, falafel | 17 |
| `tofu` | Tofu, tempeh, seitan | 42 |

### Nuts & seeds (5 icons, 207 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `almond` | Almonds | 14 |
| `peanut` | Peanuts | 29 |
| `mixed-nuts` | Walnut, pecan, cashew, pistachio, mixed nuts | 70 |
| `nut-butter` | Peanut, almond and other nut butters, tahini | 27 |
| `seeds` | Chia, flax, sunflower, pumpkin, sesame seeds | 67 |

### Snacks (3 icons, 104 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `chips` | Potato, tortilla and corn chips, pork rinds | 50 |
| `popcorn` | Popcorn | 12 |
| `granola-bar` | Granola, cereal and protein bars | 42 |

### Sweets (9 icons, 696 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `cookie` | Cookies, biscotti, wafers | 126 |
| `cake` | Cake, cupcake, brownie, muffin | 68 |
| `donut` | Donut, cruller, beignet | 9 |
| `pie` | Pie, tart, cobbler | 49 |
| `chocolate` | Chocolate, cocoa, candy bars | 161 |
| `candy` | Candy, gummies, marshmallow, toffee, gum | 97 |
| `ice-cream` | Ice cream, frozen yogurt, sorbet, popsicle | 45 |
| `pudding` | Pudding, custard, gelatin, mousse | 83 |
| `honey-syrup` | Honey, syrup, jam, jelly, sugar | 58 |

### Drinks (8 icons, 386 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `water` | Water, sparkling water | 16 |
| `coffee` | Coffee, espresso, latte | 19 |
| `tea` | Tea, matcha, chai | 32 |
| `juice` | Fruit and vegetable juice, lemonade | 153 |
| `soda` | Soda, cola, sports and energy drinks | 44 |
| `beer` | Beer, ale, cider | 11 |
| `wine` | Wine, spirits, cocktails | 63 |
| `smoothie` | Smoothie, milkshake, protein shake | 48 |

### Baby (2 icons, 341 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `baby-food` | Baby food, infant cereal | 236 |
| `formula` | Infant formula | 105 |

### Prepared meals (9 icons, 564 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `sandwich` | Sandwich, sub, panini | 43 |
| `burger` | Burger, hamburger | 28 |
| `pizza` | Pizza, calzone | 75 |
| `taco` | Taco, burrito, quesadilla, enchilada | 37 |
| `soup` | Soup, broth, chowder | 176 |
| `salad` | Salad, coleslaw | 6 |
| `stew-curry` | Stew, chili, curry, casserole, goulash | 68 |
| `fries` | French fries, hash browns, onion rings | 18 |
| `meal-plate` | Generic plated meal or dish (fallback) | 113 |

### Condiments & fats (3 icons, 363 foods)

| Icon | Covers | Foods |
|---|---|---:|
| `oil` | Cooking oils, lard, shortening | 126 |
| `sauce` | Sauce, ketchup, mayo, dressing, mustard, vinegar | 173 |
| `herb-spice` | Herbs, spices, salt, pepper (black), vanilla | 64 |

## 4. Mapping strategy for search and USDA foods

The catalogue rules in `qa/food-icon-map.mjs` should run on everything, in this order:

1. **Bundled photo.** Keep the 6 existing photo rules first. Fix the two loose ones (section 1) before extending them.
2. **USDA head.** USDA names are structured as `Group, item, preparation`, for example `Beef, ground, 80% lean, raw` or `Cheese, cottage, lowfat`. The first segment is the food. Anchor the high-risk words (sauce, oil, dairy, drink, cheese, spice) to that head. This stops `Chicken, with barbecue sauce` becoming a sauce and `Pork, cured, ham with natural juices` becoming a juice.
3. **Brand stripping.** Branded and Open Food Facts names carry a brand. `SILK Key Lime soy yogurt` and `PIZZA HUT 12" Cheese Pizza` need the dish word, not the brand. Strip known brand tokens, then apply the same rules.
4. **Category fields, as a tie-break.** When the name has no keyword, use the source category. Open Food Facts exposes `categories_tags`, and FDC search results may carry a `foodCategory` field. The app does not request or read either today, so the response shape needs checking against a live response before relying on it. Adding them means changing the request `fields` and the mapper.
5. **Fallback, with logging.** Anything still unmatched gets the plated-meal icon and is logged with its name and source. The log becomes the next set of rules.

**Where the rules run.** Precompute the 8,258 bundled foods into a static id-to-icon map at build time, so the app pays nothing at runtime. For search results, port the same rule list into `src/lib` as a pure function, and test it against `qa/food-icon-map.csv` as a golden file. The rule list is 121 regexes, so the runtime cost is small.

**Known limits.** Name rules judge words, not meaning. `Candies, HERSHEY'S … wafers` becomes a cookie, because the cookie rule matches "wafers" before the candy rule runs. Restaurant and brand-first names like `APPLEBEE'S, mozzarella sticks` have no food word in the head, so they fall to the plated-meal icon. Long USDA preparations can mention a second food, and the rules can pick the wrong one. Each of these needs a rule or an override when the sample says so.

## 5. Style samples

The v7 illustrations are the closest existing match to the look asked for: flat fills, no gradients, two to four colours each, and a few pale detail lines or a light grey edge on some. They are also the only per-food art in the app.

| File | What it shows | Fills |
|---|---|---|
| `src/assets/v7/foods/egg.svg` | An egg: white oval with a yellow yolk disc | `#FFB020`, `#FFFFFF`, light grey `#D8D8D8` stroke |
| `src/assets/v7/foods/oats.svg` | A tan bowl of oats | `#D9A15B`, `#F0D9A0`, `#C98A4B` |
| `src/assets/v7/foods/salmon.svg` | A pink fillet with pale pin lines | `#FF8A6B`, `#FFD9CC` lines |
| `src/assets/v7/foods/banana.svg` | A yellow banana | `#FFD54A` |
| `src/assets/v7/foods/orange.svg` | An orange with a leaf | `#FF9F2E`, `#FFC36B` |
| `src/assets/v7/foods/blueberries.svg` | A cluster of blueberries | `#3F55C4`, `#4C63D6`, `#5A73E8`, `#2B3B9A` |

Shared spec: 42.16 × 42.16 viewBox, drawn at 68% of the tile (`src/styles/v7/v7.css`).

The line glyphs in `src/components/ui/FoodRowIcon.tsx` are a different style: outline strokes on a 24-unit grid. `DESIGN.md` sets its 24-unit, 1.75 px line rule for controls and status glyphs, and says nothing about food art. Those glyphs are not the reference here, unless you meant them by "flat".

## 6. Recommended next steps

1. Decide the style (section 7). Then draw the top 30 icons first, which cover 63.7% of foods.
2. Fix the loose v7 and photo rules and the glyph mistakes in section 1. These are bugs in today's app, and they are separate from the icon set.
3. Put the v7 art on Diary and Search. Those rows use `FoodRowIcon`, which does not check the v7 rules today, so this is a small change there.
4. Port the rules to `src/lib` and test them against the CSV. Then review the CSV's fallback rows and the lowest-confidence matches.

## 7. Open decisions and limits

- **Style.** I used the v7 filled art as "flat" because it is the only per-food art, and it looks like the food. If you meant the line glyphs, the style samples and the drawing brief change. Please confirm which.
- **Photos.** I kept the 24 bundled photos on top of icons, as today. If you want all foods on icons, drop the photo layer.
- **Accuracy.** Measured only on the 180 hand-checked foods. I did not review the full 8,258. Expect the rules to be right on most foods and wrong on some. The CSV is the list to review.
- **Two known misses, still open.** `Cheese, white, queso blanco` maps to hard cheese. `Dutch brand loaf, chicken, pork and beef` maps to chicken.
- **Search results.** Not sampled. Live search can return FNDDS survey foods and branded items that the catalogue does not hold, so expect a higher fallback rate there.
- **Scope of "one icon per food".** You asked for a flat icon per food, with similar foods sharing one. The 118 icons are by food type, so the catalogue's 8,258 foods share them.
