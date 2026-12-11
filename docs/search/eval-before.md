# Intent fixture against the base ranking (before)

Commit `e3811106` ranking (unchanged `src/lib/search.ts`), fixture revision r1, offline catalogue only. Produced by `npx vite-node scripts/search-intent-eval.ts` on Dec 11, 2026.

```
catalogue: 8258 foods, fixture: 56 queries
## no history
all 56: top-1 67.9%, top-3 76.8%
tuning 46: top-1 69.6%, top-3 80.4%
held out 10: top-1 60.0%, top-3 60.0%
## seeded history
all 56: top-1 62.5%, top-3 76.8%
tuning 46: top-1 63.0%, top-3 80.4%
held out 10: top-1 60.0%, top-3 60.0%
## timing
cold 125.3 ms; 343 keystrokes: median 2.22 ms, p90 11.38 ms, p99 13.43 ms, max 14.34 ms
```

| query | top-1 | top-3 | rank of answer | first three results |
|---|---|---|---|---|
| greek yog | no | yes | 2 | Greek Yogurt, Blueberry / Yogurt, Greek, plain, lowfat / Yogurt, Greek, plain, nonfat |
| chick | no | yes | 3 | CHICK-FIL-A, Chick-n-Strips / Chicken, ground, raw / Chicken, broilers or fryers, meat only, raw |
| bana | yes | yes | 1 | Banana / Snacks, banana chips / Bananas, ripe and slightly ripe, raw |
| oatm | yes | yes | 1 | Oatmeal, cooked with water / Original Oatmilk / Cereals, QUAKER, QUAKER MultiGrain Oatmeal, dry |
| pb | no | no | - | Campbell's Beans Bourbon Brown Sugar / Sparkling, Raspberry Lime / Raspberries, raw |
| egg wh | no | no | - |  |
| straw | yes | yes | 1 | Strawberries, raw / Strawberries, raw / Beverages, V8 SPLASH Smoothies, Strawberry Banana |
| blueb | yes | yes | 1 | Blueberries, raw / Blueberries, raw / Crustaceans, crab, blue, raw |
| almond mi | no | no | - |  |
| cottage ch | no | no | - |  |
| brown ri | no | no | - |  |
| sweet pot | yes | yes | 1 | Sweet potato, baked / Sweet potato, cooked, boiled, without skin / Sweet potato, cooked, boiled, without skin, with salt |
| avo | yes | yes | 1 | Avocado, raw / Avocados, raw, California / Avocados, raw, Florida |
| brocc | yes | yes | 1 | Broccoli, cooked / Broccoli, raw / Broccoli, raw |
| oliv oil | yes | yes | 1 | Oil, olive, extra light / Oil, olive, extra virgin / Oil, olive, salad or cooking |
| whole mil | no | no | 4 | Millet, whole grain / Yogurt, plain, whole milk / Yogurt, plain, whole milk |
| peanut but | yes | yes | 1 | Peanut butter, smooth / Classic Peanut Butter / Peanut butter, creamy |
| tuna | yes | yes | 1 | Light tuna, canned in water / Fish, tuna, skipjack, fresh, cooked, dry heat / Fish, tuna, yellowfin, fresh, cooked, dry heat |
| sal | yes | yes | 1 | Fish, salmon, Atlantic, farmed, raw / Fish, salmon, Atlantic, farmed, cooked, dry heat / Fish, salmon, Atlantic, farm raised, raw |
| salm | yes | yes | 1 | Fish, salmon, Atlantic, farmed, raw / Fish, salmon, Atlantic, farmed, cooked, dry heat / Fish, salmon, Atlantic, farm raised, raw |
| tofu | yes | yes | 1 | Tofu, firm / Tofu, fried / Tofu, hard, prepared with nigari |
| quin | no | yes | 2 | Quinces, raw / Quinoa, cooked / Quinoa, uncooked |
| cheddar | yes | yes | 1 | Cheddar cheese / Snacks, M&M MARS, COMBOS Snacks Cheddar Cheese Pretzel / Snacks, FRITOLAY, SUNCHIPS, Multigrain Snack, Harvest Cheddar flavor |
| turkey | yes | yes | 1 | Turkey, Ground, cooked / Turkey, whole, meat and skin, cooked, roasted / Turkey, whole, meat only, cooked, roasted |
| steak | yes | yes | 1 | Beef, tenderloin steak, raw / Beef, top sirloin steak, raw / Beef, ribeye, steak, boneless, choice, raw |
| shrimp | yes | yes | 1 | Crustaceans, shrimp, cooked / Crustaceans, shrimp, raw / Crustaceans, shrimp, farm raised, raw |
| granola | no | no | 30 | Snacks, granola bars, hard, plain / Snacks, granola bites, mixed flavors / Snacks, granola bars, soft, uncoated, plain |
| apple | yes | yes | 1 | Apple, with skin / Apples, raw, without skin, cooked, boiled / Apples, raw, without skin |
| orange | yes | yes | 1 | Orange / Oranges, raw, Florida / Oranges, raw, navels |
| spinach | yes | yes | 1 | Spinach, raw / Spinach, baby / Spinach, mature |
| black bean | yes | yes | 1 | Black beans, cooked / Beans, black, mature seeds, raw / Beans, black, mature seeds, cooked, boiled, with salt |
| lentil | yes | yes | 1 | Lentils, cooked / Lentils, raw / Lentils, dry |
| ground beef | yes | yes | 1 | Ground beef · 96% lean / 4% fat / Ground beef · 96% lean / 4% fat / Beef, ground, 70% lean meat / 30% fat, raw |
| bacon | yes | yes | 1 | Pork, cured, bacon, cooked, baked / Pork, cured, bacon, cooked, microwaved / Pork, cured, bacon, unprepared |
| pasta | yes | yes | 1 | Pasta, fresh-refrigerated, plain, cooked / Pasta, dry, enriched / Pasta, fresh-refrigerated, spinach, cooked |
| bread | yes | yes | 1 | Whole-wheat bread / Bread, wheat / Bread, wheat, toasted |
| yog | yes | yes | 1 | Plain yogurt / Yogurt, plain, nonfat / Yogurt, vanilla, low fat. |
| greek | no | yes | 3 | Greek Yogurt, Blueberry / Nonfat Greek Strained Yogurt, Blueberry / Yogurt, Greek, plain, lowfat |
| plain yog | yes | yes | 1 | Plain yogurt / Yogurt, plain, nonfat / Yogurt, plain, whole milk |
| blueberry yog | yes | yes | 1 | Greek Yogurt, Blueberry / Nonfat Greek Strained Yogurt, Blueberry / SILK Blueberry soy yogurt |
| chicken br | no | no | - |  |
| alm | yes | yes | 1 | Nuts, almonds, whole, raw / Nuts, almonds, blanched / Almonds |
| carr | no | yes | 3 | Fish, carp, cooked, dry heat / Fish, carp, raw / Carrots, raw |
| potat | yes | yes | 1 | Potato, baked with skin / Potatoes, raw, skin / Potatoes, red, without skin, raw |
| egg | yes | yes | 1 | Egg, hard-boiled / Egg, whole, cooked, poached / Egg, whole, cooked, scrambled |
| cott | no | no | 4 | Seeds, cottonseed kernels, roasted (glandless) / Seeds, cottonseed meal, partially defatted (glandless) / Cheese, cottage, with vegetables |
| mozz (held out) | no | no | 4 | Cheese, mozzarella, nonfat / T.G.I. FRIDAY'S, fried mozzarella / Cheese, mozzarella, low sodium |
| hummus (held out) | yes | yes | 1 | Hummus, commercial / Hummus, commercial / Hummus, home prepared |
| white ri (held out) | no | no | - |  |
| cucu (held out) | yes | yes | 1 | Cucumber, peeled, raw / Pickles, cucumber, sour / Pickles, cucumber, dill or kosher dill |
| walnu (held out) | yes | yes | 1 | Nuts, walnuts, english / Nuts, walnuts, glazed / Nuts, walnuts, English, halves, raw |
| swiss ch (held out) | no | no | - |  |
| coff (held out) | yes | yes | 1 | Beverages, coffee, brewed, prepared with tap water / Beverages, coffee, brewed, prepared with tap water, decaffeinated / Beverages, coffee, brewed, breakfast blend |
| chocolate mi (held out) | no | no | - |  |
| oat mil (held out) | yes | yes | 1 | Oat milk, unsweetened, plain, refrigerated / Babyfood, cereal, oatmeal, prepared with whole milk / Babyfood, cereal, oatmeal, with bananas, prepared with whole milk |
| honey (held out) | yes | yes | 1 | Honey / Honey Nut Cheerios Cereal / Nuts, almonds, honey roasted, unblanched |
