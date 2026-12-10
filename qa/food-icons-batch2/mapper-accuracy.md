# Mapper accuracy: food icon map, batch 2

Mapper: `src/lib/foodIconMap.ts`. Art: `src/lib/foodIconArt.ts`. Reference: `qa/food-icon-map.csv` (the audit's proposal for all 8,258 foods). Regenerate with `npx vite-node qa/food-icons-batch2/accuracy.ts`.

## Coverage

- Foods: 8258.
- Icons in the taxonomy: 117. Drawn: 117. Undrawn: 0.
- Art aliases still in use: none.
- Raw agreement with the audit CSV: 93.61% (7730 of 8258); the 528 differences are all intended changes, each named in `tests/food-icon-map.test.ts`.
- Foods that fall through every rule (mapper fallback): **0**.
- Foods that match a plated-meal rule (real meals): 2, e.g. McDONALD'S, BIG BREAKFAST; McDONALD'S, Deluxe Breakfast, with syrup and margarine.
- Foods that show the meal-plate picture in the app: **2** of 8258 (0.02%). Examples: McDONALD'S, BIG BREAKFAST; McDONALD'S, Deluxe Breakfast, with syrup and margarine.

## Foods per icon

| Icon | Group | Foods |
|---|---|---:|
| oats | Grains & breads | 11 |
| cereal | Grains & breads | 208 |
| grain-bowl | Grains & breads | 163 |
| rice-bowl | Grains & breads | 52 |
| bread-loaf | Grains & breads | 104 |
| bread-roll | Grains & breads | 82 |
| flatbread | Grains & breads | 31 |
| pancake | Grains & breads | 34 |
| croissant | Grains & breads | 40 |
| cracker | Grains & breads | 83 |
| pasta-long | Pasta & noodles | 60 |
| pasta-short | Pasta & noodles | 31 |
| noodle-bowl | Pasta & noodles | 22 |
| sushi | Sushi & Asian | 11 |
| dumpling | Sushi & Asian | 12 |
| fish-fillet | Seafood | 141 |
| fish-steak | Seafood | 88 |
| fish-small | Seafood | 33 |
| shrimp | Seafood | 15 |
| crab-lobster | Seafood | 22 |
| shellfish | Seafood | 56 |
| chicken-drumstick | Poultry | 328 |
| chicken-breast | Poultry | 67 |
| duck-goose | Poultry | 64 |
| beef-steak | Red meat | 1035 |
| beef-ground | Red meat | 96 |
| pork-chop | Red meat | 200 |
| lamb-chop | Red meat | 257 |
| bacon | Red meat | 21 |
| sausage | Red meat | 92 |
| deli-meat | Red meat | 167 |
| organ-meat | Red meat | 131 |
| egg | Eggs | 38 |
| milk-glass | Dairy | 64 |
| yogurt-cup | Dairy | 71 |
| cream-pot | Dairy | 31 |
| butter | Dairy | 53 |
| plant-milk | Dairy | 52 |
| cheese-hard | Cheese | 51 |
| cheese-soft | Cheese | 14 |
| cheese-fresh | Cheese | 29 |
| cheese-slice | Cheese | 24 |
| apple-pear | Fruit | 47 |
| banana | Fruit | 13 |
| citrus-orange | Fruit | 38 |
| citrus-lemon | Fruit | 6 |
| berries-blue | Fruit | 12 |
| berries-red | Fruit | 45 |
| grape | Fruit | 9 |
| stone-fruit | Fruit | 62 |
| melon | Fruit | 14 |
| pineapple | Fruit | 12 |
| tropical | Fruit | 26 |
| kiwi | Fruit | 4 |
| avocado | Fruit | 4 |
| coconut | Fruit | 8 |
| dried-fruit | Fruit | 35 |
| fruit-mixed | Fruit | 39 |
| leafy-green | Vegetables | 172 |
| broccoli | Vegetables | 16 |
| tomato | Vegetables | 34 |
| cucumber-celery | Vegetables | 33 |
| carrot | Vegetables | 15 |
| potato | Vegetables | 131 |
| onion | Vegetables | 37 |
| pepper | Vegetables | 45 |
| eggplant | Vegetables | 5 |
| squash | Vegetables | 54 |
| corn | Vegetables | 50 |
| mushroom | Vegetables | 39 |
| asparagus | Vegetables | 10 |
| green-pod | Vegetables | 73 |
| beet-root | Vegetables | 51 |
| veg-mixed | Vegetables | 76 |
| beans | Legumes | 227 |
| lentil | Legumes | 19 |
| chickpea | Legumes | 17 |
| tofu | Legumes | 43 |
| almond | Nuts & seeds | 14 |
| peanut | Nuts & seeds | 19 |
| mixed-nuts | Nuts & seeds | 80 |
| nut-butter | Nuts & seeds | 27 |
| seeds | Nuts & seeds | 52 |
| chips | Snacks | 55 |
| popcorn | Snacks | 15 |
| granola-bar | Snacks | 58 |
| cookie | Sweets | 116 |
| cake | Sweets | 68 |
| donut | Sweets | 9 |
| pie | Sweets | 53 |
| chocolate | Sweets | 110 |
| candy | Sweets | 88 |
| ice-cream | Sweets | 81 |
| pudding | Sweets | 84 |
| honey-syrup | Sweets | 59 |
| water | Drinks | 20 |
| coffee | Drinks | 19 |
| tea | Drinks | 32 |
| juice | Drinks | 153 |
| soda | Drinks | 47 |
| beer | Drinks | 11 |
| wine | Drinks | 64 |
| smoothie | Drinks | 62 |
| baby-food | Baby | 236 |
| formula | Baby | 105 |
| sandwich | Prepared meals | 44 |
| burger | Prepared meals | 34 |
| pizza | Prepared meals | 75 |
| taco | Prepared meals | 37 |
| soup | Prepared meals | 176 |
| salad | Prepared meals | 6 |
| stew-curry | Prepared meals | 68 |
| fries | Prepared meals | 24 |
| meal-plate | Prepared meals | 2 |
| oil | Condiments & fats | 111 |
| sauce | Condiments & fats | 175 |
| herb-spice | Condiments & fats | 64 |
