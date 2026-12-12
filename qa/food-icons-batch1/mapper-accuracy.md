# Mapper accuracy: food icon map, batch 1

Mapper: `src/lib/foodIconMap.ts`. Reference: `qa/food-icon-map.csv` (the audit's proposal for all 8,258 foods). Tests: `tests/food-icon-map.test.ts`.

## Agreement

- Foods compared: 8,258.
- Raw agreement with the audit CSV: **94.93%** (7,839 foods). 419 foods now map to a different icon, all on purpose.
- Agreement counting the intended changes as agreement: **100.00%**. The test fails if any difference is not named in its change table, and asserts at least 98%.
- Fallback to the meal plate (no rule matched): **30** foods, down from 100 in the audit.
- Foods that end on the meal-plate icon (fallback plus real meal words): 38.
- The game-meat icon is gone; baby-food and formula stay as ids (drawn in the last batch).

## What changed, and why

| Change | Rows |
|---|---|
| Game meat merged into beef-steak | 100 |
| Cauliflower out of leafy-green | 11 |
| Long and medium grain rice is rice, not grain-bowl | 23 |
| Everything else (misfires found in the audit, see the list below) | 285 |

## Decisions on the known bad matches

- **Avocado oil**: already an oil in the mapper (the oil rule reads the food's head before the fruit rules). Pinned by a test.
- **Sunfish, pumpkin seed**: this is a fish (the pumpkinseed sunfish), so it stays on fish-fillet. The bad match was the app's old pumpkin-seed photo rule, which the v7 tile now bypasses. Pinned by a test.
- **Tuna as a drink**: the mapper already had tuna on fish-steak; the drink was today's glyph rule reading 'canned in water'. Pinned by a test.
- **Queso blanco**: cheese-hard, as asked (the fresh-cheese rule is anchored to the head 'cheese, white'). Pinned.
- **Wafers**: a wafer takes the icon of what it is. Plain wafers (vanilla, sugar, gluten free) stay cookies; rye 'Crackers, wafers' become crackers; candy bars built on wafers (Kit Kat, Reese's sticks) become chocolate; ice cream cones become ice cream; a cookie-type pie crust becomes a pie.
- **Dutch brand loaf, chicken, pork and beef**: chicken-drumstick, as asked. Pinned.

## Differences by icon pair

Format: old icon to new icon, row count, then up to 5 examples.

### game-meat to beef-steak (100)

- Moose, meat, raw (Alaska Native)
- Seal, bearded (Oogruk), meat, raw (Alaska Native)
- Squirrel, ground, meat (Alaska Native)
- Walrus, meat, dried (Alaska Native)
- Deer (venison), sitka, raw (Alaska Native)

### chocolate to ice-cream (27)

- Ice creams, chocolate, light
- Frozen novelties, ice cream type, vanilla ice cream, light, no sugar added, chocolate coated
- Milk dessert, frozen, milk-fat free, chocolate
- Frozen yogurts, chocolate, nonfat milk, sweetened without sugar
- Frozen yogurts, chocolate

### grain-bowl to rice-bowl (23)

- Rice, brown, medium-grain, cooked (Includes foods for USDA's Food Distribution Program)
- Rice, white, long-grain, regular, raw, enriched
- Rice, white, long-grain, regular, enriched, cooked
- Rice, white, medium-grain, raw, enriched
- Rice, white, medium-grain, enriched, cooked

### meal-plate to leafy-green (21)

- Cress, garden, raw
- Cress, garden, cooked, boiled, drained, without salt
- Escarole, cooked, boiled, drained, no salt added
- Jute, potherb, raw
- Jute, potherb, cooked, boiled, drained, without salt

### beef-steak to organ-meat (18)

- Beef, variety meats and by-products, lungs, raw
- Beef, variety meats and by-products, lungs, cooked, braised
- Beef, variety meats and by-products, mechanically separated beef, raw
- Beef, variety meats and by-products, pancreas, raw
- Beef, variety meats and by-products, pancreas, cooked, braised

### pork-chop to organ-meat (17)

- Pork, fresh, variety meats and by-products, ears, frozen, raw
- Pork, fresh, variety meats and by-products, ears, frozen, cooked, simmered
- Pork, fresh, variety meats and by-products, feet, raw
- Pork, fresh, variety meats and by-products, leaf fat, raw
- Pork, fresh, variety meats and by-products, lungs, raw

### meal-plate to fruit-mixed (16)

- Tamarinds, raw
- Abiyuch, raw
- Nance, canned, syrup, drained
- Nance, frozen, unsweetened
- Naranjilla (lulo) pulp, frozen, unsweetened

### chocolate to granola-bar (15)

- Snacks, granola bars, soft, coated, milk chocolate coating, chocolate chip
- Snacks, granola bars, soft, coated, milk chocolate coating, peanut butter
- Snacks, granola bars, soft, uncoated, peanut butter and chocolate chip
- Snacks, granola bars, hard, chocolate chip
- Granola bar, soft, milk chocolate coated, peanut butter

### oil to butter (15)

- Margarine-like, vegetable oil spread, stick or tub, sweetened
- Margarine-like, vegetable oil spread, 60% fat, tub, with salt, with added vitamin D
- Margarine-like vegetable-oil spread, stick/tub/bottle, 60% fat, with added vitamin D
- Margarine-like, vegetable oil spread, 60% fat, stick/tub/bottle, without salt, with added vitamin D
- Margarine-like, vegetable oil spread, approximately 37% fat, unspecified oils, with salt, with added vitamin D

### beans to organ-meat (13)

- Pork, fresh, variety meats and by-products, kidneys, cooked, braised
- Pork, fresh, variety meats and by-products, kidneys, raw
- Sea lion, Steller, kidney (Alaska Native)
- Beef, variety meats and by-products, kidneys, raw
- Beef, variety meats and by-products, kidneys, cooked, simmered

### leafy-green to veg-mixed (11)

- Cauliflower, cooked, boiled, drained, with salt
- Cauliflower, frozen, cooked, boiled, drained, with salt
- Cauliflower, green, raw
- Cauliflower, green, cooked, no salt added
- Cauliflower, green, cooked, with salt

### grain-bowl to chicken-drumstick (10)

- Chicken, broilers or fryers, dark meat, meat and skin, cooked, fried, flour
- Chicken, broilers or fryers, meat and skin, cooked, fried, flour
- Chicken, broilers or fryers, skin only, cooked, fried, flour
- Chicken, broilers or fryers, light meat, meat and skin, cooked, fried, flour
- Chicken, broilers or fryers, back, meat and skin, cooked, fried, flour

### meal-plate to veg-mixed (8)

- Arrowhead, cooked, boiled, drained, with salt
- Pimento, canned
- Cattail, Narrow Leaf Shoots (Northern Plains Indians)
- Arrowhead, raw
- Arrowhead, cooked, boiled, drained, without salt

### bread-loaf to flatbread (8)

- Bread, chapati or roti, plain, commercially prepared
- Bread, naan, plain, commercially prepared, refrigerated
- Bread, pita, white, unenriched
- Bread, chapati or roti, whole wheat, commercially prepared, frozen
- Bread, paratha, whole wheat, commercially prepared, frozen

### bread-loaf to cracker (8)

- Crackers, toast thins, low sodium
- Crackers, crispbread, rye
- Crackers, rye, sandwich-type with cheese filling
- Crackers, melba toast, plain, without salt
- Crackers, melba toast, plain

### chocolate to milk-glass (7)

- Milk, chocolate, fluid, commercial, whole, with added vitamin A and vitamin D
- Milk, chocolate, fluid, commercial, reduced fat, with added vitamin A and vitamin D
- Milk, chocolate, lowfat, with added vitamin A and vitamin D
- Milk, chocolate, lowfat, reduced sugar
- Milk, chocolate beverage, hot cocoa, homemade

### lamb-chop to organ-meat (7)

- Lamb, variety meats and by-products, mechanically separated, raw
- Lamb, variety meats and by-products, pancreas, raw
- Lamb, variety meats and by-products, pancreas, cooked, braised
- Lamb, variety meats and by-products, lungs, raw
- Lamb, variety meats and by-products, lungs, cooked, braised

### candy to ice-cream (6)

- Frozen novelties, KLONDIKE, SLIM-A-BEAR Fudge Bar, 98% fat free, no sugar added
- Ice creams, BREYERS, No Sugar Added, Vanilla Fudge Twirl
- Fast foods, sundae, caramel
- Fast foods, sundae, hot fudge
- McDONALD'S, Hot Caramel Sundae

### cookie to pie (4)

- Pie Crust, Cookie-type, Graham Cracker, Ready Crust
- Pie Crust, Cookie-type, Chocolate, Ready Crust
- Pie crust, cookie-type, prepared from recipe, graham cracker, chilled
- Pie crust, cookie-type, prepared from recipe, vanilla wafer, chilled

### meal-plate to grain-bowl (4)

- Arrowroot, raw
- Triticale
- Khorasan, puffed, organic
- Kamut, puffed, organic

### meal-plate to pudding (4)

- Rennin, vanilla, dry mix, prepared with 2% milk
- Desserts, rennin, vanilla, dry mix
- Rennin, vanilla, dry mix, prepared with whole milk
- Desserts, rennin, tablets, unsweetened

### beans to butter (4)

- Margarine, regular, hard, soybean (hydrogenated)
- Margarine-like, margarine-butter blend, soybean oil and butter
- Margarine, 80% fat, stick, includes regular and hydrogenated corn and soybean oils
- Margarine, margarine-type vegetable oil spread, 70% fat, soybean and partially hydrogenated soybean, stick

### bread-roll to beef-steak (4)

- Beef, New Zealand, imported, cube roll, separable lean and fat, cooked, fast roasted
- Beef, New Zealand, imported, cube roll, separable lean and fat, raw
- Beef, New Zealand, imported, cube roll, separable lean only, cooked, fast roasted
- Beef, New Zealand, imported, cube roll, separable lean only, raw

### chocolate to pudding (3)

- Rennin, chocolate, dry mix, prepared with 2% milk
- Desserts, rennin, chocolate, dry mix
- Rennin, chocolate, dry mix, prepared with whole milk

### bread-loaf to grain-bowl (3)

- Rye flour, dark
- Rye flour, medium
- Rye flour, light

### meal-plate to beet-root (3)

- Celeriac, cooked, boiled, drained, with salt
- Celeriac, cooked, boiled, drained, without salt
- Celeriac, raw

### meal-plate to burger (3)

- McDONALD'S, QUARTER POUNDER
- McDONALD'S, QUARTER POUNDER with Cheese
- McDONALD'S, DOUBLE QUARTER POUNDER with Cheese

### pudding to bread-roll (3)

- Rolls, gluten-free, white, made with brown rice flour, tapioca starch, and potato starch
- Rolls, gluten-free, white, made with brown rice flour, tapioca starch, and sorghum flour
- Rolls, gluten-free, whole grain, made with tapioca starch and brown rice flour

### pudding to bread-loaf (3)

- Bread, gluten-free, white, made with rice flour, corn starch, and/or tapioca
- Bread, gluten-free, white, made with tapioca starch and brown rice flour
- Bread, gluten-free, whole grain, made with tapioca starch and brown rice flour

### fruit-mixed to candy (2)

- Snacks, fruit leather, pieces
- Snacks, fruit leather, pieces, with vitamin C

### meal-plate to flatbread (2)

- Frybread, made with lard (Navajo)
- Frybread, made with lard (Apache)

### cracker to beef-steak (2)

- CRACKER BARREL, steak fries
- CRACKER BARREL, grilled sirloin steak

### cracker to pasta-short (2)

- CRACKER BARREL, macaroni n' cheese plate, from kid's menu
- CRACKER BARREL, macaroni n' cheese

### cookie to chocolate (2)

- Candies, KIT KAT Wafer Bar
- Candies, HERSHEY, REESESTICKS crispy wafers, peanut butter, milk chocolate

### cracker to chicken-drumstick (2)

- CRACKER BARREL, chicken tenderloin platter, fried, from kid's menu
- CRACKER BARREL, chicken tenderloin platter, fried

### meal-plate to sauce (2)

- Catsup
- Catsup, low sodium

### meal-plate to fries (2)

- Fast foods, hush puppies
- Hush puppies, prepared from recipe

### fruit-mixed to water (2)

- Water, non-carbonated, bottles, natural fruit flavors, sweetened with low calorie sweetener
- Water, with corn syrup and/or sugar and low calorie sweetener, fruit flavored

### green-pod to lentil (2)

- Peas, split, mature seeds, cooked, boiled, without salt
- Peas, split, mature seeds, cooked, boiled, with salt

### cookie to cracker (2)

- Crackers, rye, wafers, plain
- Crackers, rye, wafers, seasoned

### meal-plate to water (2)

- Water, bottled, non-carbonated, NAYA
- Water, bottled, generic

### meal-plate to chips (2)

- Snacks, FRITOLAY, SUNCHIPS, Multigrain Snack, original flavor
- Snacks, FRITOLAY, SUNCHIPS, Multigrain Snack, Harvest Cheddar flavor

### leafy-green to onion (2)

- Leeks, bulb and greens, root removed, raw
- Green onion, (scallion), bulb and greens, root removed, raw

### bread-roll to candy (1)

- Snacks, fruit leather, rolls

### cracker to shrimp (1)

- CRACKER BARREL, country fried shrimp platter

### cracker to fish-fillet (1)

- CRACKER BARREL, farm raised catfish platter

### cracker to onion (1)

- CRACKER BARREL, onion rings, thick-cut

### candy to chocolate (1)

- Candies, HERSHEY, KIT KAT BIG KAT Bar

### cracker to leafy-green (1)

- CRACKER BARREL, coleslaw

### grain-bowl to organ-meat (1)

- Chicken, broilers or fryers, meat and skin and giblets and neck, cooked, fried, flour

### grain-bowl to chicken-breast (1)

- Chicken, broilers or fryers, breast, meat and skin, cooked, fried, flour

### bread-roll to cracker (1)

- Crackers, water biscuits

### candy to butter (1)

- Margarine, industrial, soy and partially hydrogenated soy oil, use for baking, sauces and candy

### seeds to butter (1)

- Margarine-like spread, SMART BALANCE Regular Buttery Spread with flax oil

### meal-plate to tofu (1)

- Miso

### meal-plate to croissant (1)

- Phyllo dough

### meal-plate to wine (1)

- Alcoholic beverage, creme de menthe, 72 proof

### meal-plate to soda (1)

- Carbonated beverage, cream soda

### meal-plate to sandwich (1)

- McDONALD'S, Egg McMUFFIN

### meal-plate to honey-syrup (1)

- Dulce de Leche

### croissant to butter (1)

- Margarine, industrial, non-dairy, cottonseed, soy oil (partially hydrogenated ), for flaky pastries

### fish-fillet to butter (1)

- Margarine-like spread, SMART BALANCE Omega Plus Spread (with plant sterols & fish oil)

### candy to granola-bar (1)

- Formulated bar, MARS SNACKFOOD US, SNICKERS MARATHON Protein Performance Bar, Caramel Nut Rush

### onion to chips (1)

- Snacks, FRITOLAY, SUNCHIPS, multigrain, French onion flavor

### cookie to ice-cream (1)

- Ice cream cones, cake or wafer-type

### pepper to soda (1)

- Carbonated beverage, low calorie, other than cola or pepper, with sodium saccharin, without caffeine

## Rows per icon, batch 1

Counts after the changes. Icons 4 (baby-food, 236) and 22 (formula, 105) are out of batch 1; game-meat is merged into beef-steak.

| Icon | Foods |
|---|---|
| beef-steak | 1034 |
| chicken-drumstick | 291 |
| lamb-chop | 257 |
| beans | 218 |
| pork-chop | 200 |
| cereal | 208 |
| grain-bowl | 163 |
| soup | 176 |
| sauce | 175 |
| deli-meat | 166 |
| leafy-green | 172 |
| chocolate | 112 |
| juice | 153 |
| fish-fillet | 141 |
| potato | 128 |
| cookie | 117 |
| oil | 111 |
| bread-loaf | 103 |
| meal-plate | 38 |
| organ-meat | 167 |
| candy | 91 |
| beef-ground | 96 |
| sausage | 92 |
| fish-steak | 88 |
| bread-roll | 82 |
| pudding | 84 |
| cracker | 83 |

Next most-used icons, for the three backfill slots: ice-cream (79), veg-mixed (76), pizza (75), green-pod (73), yogurt-cup (71), mixed-nuts (70).

## Sample audit

For each batch 1 icon I drew 15 foods with a seeded generator (seed 12345) from the foods the first port mapped to it, and judged each by eye. The counts below are from that first sample, before the fixes; every wrong row was then fixed or listed, and the fixed ones are pinned in `tests/food-icon-map.test.ts`.

| Icon | Looked right (of 15) | Notes |
|---|---|---|
| beef-steak | 15 | squirrel and bison ride this icon on purpose |
| chicken-drumstick | 15 |  |
| lamb-chop | 15 |  |
| beans | 12 | kidneys (organ meat) x2 and a soybean margarine matched; fixed |
| pork-chop | 15 | lungs and tail ride the pork icon; now organ-meat via 'variety meats' |
| cereal | 15 |  |
| grain-bowl | 7 | white rice x5 (the long-grain word) and flour-coated fried chicken x3; fixed |
| soup | 15 |  |
| sauce | 15 |  |
| deli-meat | 15 |  |
| leafy-green | 14 | green onion 'bulb and greens' was a leafy green; fixed |
| chocolate | 6 | granola and formulated bars x4, ice creams x2, chocolate milk x2, rennin; fixed |
| juice | 15 |  |
| fish-fillet | 15 |  |
| potato | 15 | hash browns and french fries filed under 'Potatoes,' stay potato (not changed) |
| cookie | 15 |  |
| oil | 11 | margarine-like spreads x4 now butter |
| bread-loaf | 9 | rye flour, naan, pita, chapati, paratha, toast thins crackers; fixed |
| meal-plate | 0 | all 15 were fallbacks of real foods (greens, fruit, a burger, miso, phyllo); most now matched |
| organ-meat | 15 | giblets in fried chicken ride organ-meat (left) |
| candy | 12 | Klondike bar, sundae, protein bar; fixed |
| beef-ground | 15 | ground pork, turkey and lamb share this icon on purpose |
| sausage | 15 |  |
| fish-steak | 15 |  |
| bread-roll | 13 | fruit leather rolls and beef cube roll; fixed |
| pudding | 13 | tapioca-flour gluten-free bread and rolls; fixed |
| cracker | 13 | two Cracker Barrel restaurant rows; fixed |
| green-pod | 14 | 'Peas, split' was a green pod; fixed |
| pizza | 15 |  |
| mixed-nuts | 13 | 'Mouse nuts, roots' and chestnut flour are loose fits (left) |

### Left alone, worth a look

- Hash browns, french fries and potato salad filed under 'Potatoes,' stay potato; the dish rules read only the first segment.
- Brand names that hide the food in a later segment are fallbacks or loose fits: Vitasoy soymilk, restaurant mozzarella sticks, Chick-n-Strips, Muscle Milk, a French loaf of refrigerated dough.
- Chocolate bars named only by brand (Baby Ruth, Snickers Munch, Butterfinger) sit on candy, not chocolate.
- Ground pork, turkey and lamb share beef-ground; lungs and tails of other animals now share organ-meat.
