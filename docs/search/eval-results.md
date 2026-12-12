# Intent ranking: results

All measurements use `npx vite-node scripts/search-intent-eval.ts` on the bundled catalogue (8,258 foods). Search was offline only: no online results, no remembered scans. Each fixture query was scored the same way against the base ranking (`e3811106`, see [eval-before.md](eval-before.md)) and the new one. The fixture is `tests/fixtures/search-intent-queries.json`: 56 queries, 10 of them held out.

## Accuracy

A query is a top-1 hit when the first result is one of the records the fixture accepts as the answer. It is a top-3 hit when any of the first three results is acceptable.

| set | base top-1 | new top-1 | base top-3 | new top-3 |
|---|---|---|---|---|
| all 56, no history | 67.9% | **96.4%** | 76.8% | **100%** |
| tuning 46, no history | 69.6% | **100%** | 80.4% | **100%** |
| held out 10, no history | 60.0% | **80.0%** | 60.0% | **100%** |
| all 56, seeded history | 62.5% | **94.6%** | 76.8% | **100%** |
| tuning 46, seeded history | 63.0% | **97.8%** | 80.4% | **100%** |
| held out 10, seeded history | 60.0% | **80.0%** | 60.0% | **100%** |

The seeded history is a made-up user who logs whole-milk Greek yogurt, white rice, chickpeas, almond milk, ground turkey, Skippy peanut butter spread and Honey Nut Cheerios, and has starred raw blueberries and Atlantic salmon. With it, ten queries expect that person's own food first.

### Misses

- **`mozz` (held out):** "Cheese, mozzarella, nonfat" comes first. It is mozzarella, but the held-out answer named the common forms (whole milk, part skim, low moisture). Those come next.
- **`walnu` (held out):** "Nuts, walnuts, dry roasted, with salt added" comes first, ahead of "Nuts, walnuts, english". The rule that stops USDA boilerplate ("added") counting as an unasked word let the old "roasted" preparation bonus decide. This held-out miss appeared at that step: held-out top-1 went from 90% to 80% and stayed there. Held-out queries were not used to tune anything, so it is reported as it stands.
- **`pb` with seeded history:** the person's Skippy "Peanut Butter Spread, Creamy" ranks 12th, not first. "Spread" makes it a derived form, about 190 points below plain peanut butter, and the bounded history (at most 80 points) is designed not to cross that gap. After two picks for `pb` it becomes the usual pick and goes first.

### Fixture revisions

- **r0:** written before any ranking change, including the 10 held-out queries.
- **r1:** written after the first base run, before any new ranking code existed. Equivalence sets were completed from full catalogue listings, because the first listings had been truncated, for example Foundation "Crustaceans, shrimp, cooked" and every plain beef steak cut. No query, held-out flag or intent changed. The base numbers above use r1.
- No revision after the new ranking ran.

## Per query (new ranking, no history)

| query | top-1 | top-3 | rank of answer | first three results |
|---|---|---|---|---|
| greek yog | yes | yes | 1 | Yogurt, Greek, plain, nonfat / Yogurt, Greek, plain, lowfat / Yogurt, Greek, whole, plain, CHOBANI |
| chick | yes | yes | 1 | Chicken breast, roasted / Chickpeas, cooked / Chicken, broilers or fryers, breast, meat and skin, cooked, roasted |
| bana | yes | yes | 1 | Banana / Bananas, ripe and slightly ripe, raw / SILK Banana-Strawberry soy yogurt |
| oatm | yes | yes | 1 | Oatmeal, cooked with water / Original Oatmilk / Cereals ready-to-eat, QUAKER, Oatmeal Squares |
| pb | yes | yes | 1 | Peanut butter, smooth / Peanut butter, creamy / Peanut butter, Creamy |
| egg wh | yes | yes | 1 | Egg, white, raw, fresh / Egg, whole, cooked, poached / Egg, whole, cooked, scrambled |
| straw | yes | yes | 1 | Strawberries, raw / Strawberries, raw / SILK Strawberry soy yogurt |
| blueb | yes | yes | 1 | Blueberries, raw / Blueberries, raw / SILK Blueberry soy yogurt |
| almond mi | yes | yes | 1 | Almond milk, unsweetened, plain, refrigerated / Almond milk, unsweetened, plain, shelf stable / Beverages, almond milk, unsweetened, shelf stable |
| cottage ch | yes | yes | 1 | Cheese, cottage, lowfat, 2% milkfat / Cheese, cottage, lowfat, 2% milkfat / Cheese, cottage, lowfat, 1% milkfat |
| brown ri | yes | yes | 1 | Brown rice, cooked / Brown rice, puffed / Rice, brown, long grain, unenriched, raw |
| sweet pot | yes | yes | 1 | Sweet potato, baked / Sweet potato, cooked, boiled, without skin / Sweet potato leaves, raw |
| avo | yes | yes | 1 | Avocado, raw / Avocados, raw, California / Avocados, raw, Florida |
| brocc | yes | yes | 1 | Broccoli, cooked / Broccoli, raw / Broccoli, raw |
| oliv oil | yes | yes | 1 | Oil, olive, extra light / Oil, olive, extra virgin / Oil, olive, salad or cooking |
| whole mil | yes | yes | 1 | Milk, whole, 3.25% milkfat, with added vitamin D / Milk, whole, 3.25% milkfat, with added vitamin D / Milk, whole, 3.25% milkfat, without added vitamin A and vitamin D |
| peanut but | yes | yes | 1 | Peanut butter, smooth / Peanut butter, creamy / Peanut butter, Creamy |
| tuna | yes | yes | 1 | Light tuna, canned in water / Fish, tuna, skipjack, fresh, cooked, dry heat / Fish, tuna, yellowfin, fresh, cooked, dry heat |
| sal | yes | yes | 1 | Fish, salmon, Atlantic, farmed, cooked, dry heat / Fish, salmon, Atlantic, farmed, raw / Fish, salmon, Atlantic, farm raised, raw |
| salm | yes | yes | 1 | Fish, salmon, Atlantic, farmed, cooked, dry heat / Fish, salmon, Atlantic, farmed, raw / Fish, salmon, Atlantic, farm raised, raw |
| tofu | yes | yes | 1 | Tofu, firm / Tofu, fried / Tofu, hard, prepared with nigari |
| quin | yes | yes | 1 | Quinoa, cooked / Quinces, raw / Quinoa, puffed |
| cheddar | yes | yes | 1 | Cheddar cheese / Cheese, cheddar / Cheese, cheddar, sharp, sliced |
| turkey | yes | yes | 1 | Turkey, Ground, cooked / Turkey, whole, meat and skin, cooked, roasted / Turkey, whole, meat only, cooked, roasted |
| steak | yes | yes | 1 | Beef, tenderloin steak, raw / Beef, ribeye, steak, boneless, choice, raw / Beef, flank, steak, boneless, choice, raw |
| shrimp | yes | yes | 1 | Crustaceans, shrimp, cooked / Crustaceans, shrimp, raw / Crustaceans, shrimp, farm raised, raw |
| granola | yes | yes | 1 | Cereals ready-to-eat, granola, homemade / Snacks, granola bars, hard, plain / Snacks, granola bites, mixed flavors |
| apple | yes | yes | 1 | Apple, with skin / Apples, raw, without skin, cooked, boiled / Apples, raw, without skin |
| orange | yes | yes | 1 | Orange / Oranges, raw, navels / Oranges, raw, Florida |
| spinach | yes | yes | 1 | Spinach, raw / Spinach, baby / Spinach, mature |
| black bean | yes | yes | 1 | Black beans, cooked / Beans, black, mature seeds, raw / Beans, black, mature seeds, cooked, boiled, with salt |
| lentil | yes | yes | 1 | Lentils, cooked / Lentils, raw / Lentils, dry |
| ground beef | yes | yes | 1 | Beef, ground, 70% lean meat / 30% fat, raw / Beef, ground, 95% lean meat / 5% fat, raw / Beef, ground, 93% lean meat / 7% fat, raw |
| bacon | yes | yes | 1 | Pork, cured, bacon, cooked, baked / Pork, cured, bacon, cooked, microwaved / Pork, cured, bacon, unprepared |
| pasta | yes | yes | 1 | Pasta, fresh-refrigerated, plain, cooked / Pasta, dry, enriched / Pasta, fresh-refrigerated, spinach, cooked |
| bread | yes | yes | 1 | Bread, wheat / Bread, wheat, toasted / Bread, potato |
| yog | yes | yes | 1 | Plain yogurt / Yogurt, plain, nonfat / Yogurt, Greek, plain, nonfat |
| greek | yes | yes | 1 | Yogurt, Greek, plain, nonfat / Yogurt, Greek, plain, lowfat / Yogurt, Greek, whole, plain, CHOBANI |
| plain yog | yes | yes | 1 | Plain yogurt / Yogurt, plain, nonfat / Yogurt, plain, whole milk |
| blueberry yog | yes | yes | 1 | Greek Yogurt, Blueberry / Nonfat Greek Strained Yogurt, Blueberry / Yogurt, Greek, Blueberry, CHOBANI |
| chicken br | yes | yes | 1 | Chicken breast, roasted / Bratwurst, chicken, cooked / Chicken, broilers or fryers, meat only, cooked, roasted |
| alm | yes | yes | 1 | Almonds / Almond milk, unsweetened, plain, refrigerated / Almond butter, creamy |
| carr | yes | yes | 1 | Carrots, raw / Carrots, frozen, unprepared / Carrots, mature, raw |
| potat | yes | yes | 1 | Potato, baked with skin / Potatoes, raw, skin / Potatoes, red, without skin, raw |
| egg | yes | yes | 1 | Egg, hard-boiled / Egg, whole, cooked, poached / Egg, whole, cooked, scrambled |
| cott | yes | yes | 1 | Cheese, cottage, lowfat, 2% milkfat / Cheese, cottage, lowfat, 2% milkfat / Cheese, cottage, lowfat, 1% milkfat |
| mozz (held out) | no | yes | 3 | Cheese, mozzarella, nonfat / Cheese, mozzarella, low sodium / Cheese, mozzarella, whole milk |
| hummus (held out) | yes | yes | 1 | Hummus, commercial / Hummus, commercial / Hummus, home prepared |
| white ri (held out) | yes | yes | 1 | Rice, white, medium-grain, enriched, cooked / Rice, white, short-grain, enriched, cooked / Rice, white, long-grain, regular, enriched, cooked |
| cucu (held out) | yes | yes | 1 | Cucumber, peeled, raw / Cucumber, with peel, raw / Cucumber, with peel, raw |
| walnu (held out) | no | yes | 2 | Nuts, walnuts, dry roasted, with salt added / Nuts, walnuts, english / Nuts, walnuts, glazed |
| swiss ch (held out) | yes | yes | 1 | Cheese, swiss / Cheese, swiss / Cheese, swiss, low fat |
| coff (held out) | yes | yes | 1 | Beverages, coffee, brewed, prepared with tap water / Beverages, coffee, brewed, prepared with tap water, decaffeinated / Beverages, coffee, brewed, breakfast blend |
| chocolate mi (held out) | yes | yes | 1 | Milk, chocolate, lowfat, with added vitamin A and vitamin D / Milk, chocolate, fluid, commercial, whole, with added vitamin A and vitamin D / Milk, chocolate, fat free, with added vitamin A and vitamin D |
| oat mil (held out) | yes | yes | 1 | Oat milk, unsweetened, plain, refrigerated / Babyfood, cereal, oatmeal, prepared with whole milk / Babyfood, cereal, oatmeal, with bananas, prepared with whole milk |
| honey (held out) | yes | yes | 1 | Honey / Melons, honeydew, raw / Melons, honeydew, raw |

## Timing

Each keystroke is ranked over the full catalogue for 343 keystrokes (every prefix of every fixture query), with Node 26 on Fin's laptop.

| run | median | p90 | p99 | max | first search |
|---|---|---|---|---|---|
| base, quiet machine (eval-before.md) | 2.22 ms | 11.38 ms | 13.43 ms | 14.34 ms | 125 ms |
| new, quiet machine | 1.84 ms | 3.23 ms | 5.80 ms | 7.37 ms | 118 ms |
| base, same process, under load (avg 62) | 2.03 ms | 12.94 ms | 13.81 ms | 14.15 ms | |
| new, same process, under load (avg 62) | 1.55 ms | 2.69 ms | 4.87 ms | 6.14 ms | |

The first search includes parsing the catalogue and indexing every food. Every keystroke after that stays well under the 30 ms budget. The vocabulary index resolves each typed word once instead of edit-distance checking every word of every food, so the slow tail dropped from about 14 ms to about 5 ms.

## In the app

A Debug simulator build of this branch ran on iPhone 17e (iOS 27.0) from a clean seeded state: onboarding finished, no diary, no favourites. Online search was live: Open Food Facts, and USDA through its public key, which answered 429. The screenshots are in `/Users/fin/mike-designs/search/`. `/workspace` cannot be created on macOS, and the sibling task already keeps `/Users/fin/mike-designs/`.

| query | first result | file |
|---|---|---|
| `greek yog`, base build | Biokul Greek Yog plain (Open Food Facts), then Yummy Yog Greek ori, then **Biokul Greek Yog blueberry** | search-greek-yog-before.png |
| `greek yog`, this branch | **Yogurt, Greek, plain, nonfat** (USDA Foundation), then plain lowfat, then plain whole | search-greek-yog-after.png |
| `bana` | Banana | search-bana-after.png |
| `avo` | Avocado, raw | search-avo-after.png |
| `straw` | Strawberries, raw | search-straw-after.png |
| `brocc` | Broccoli, cooked | search-brocc-after.png |
| `oatm` | Oatmeal, cooked with water | search-oatm-after.png |

The text was entered with the device tool's fill. The keyboard's word suggestions therefore show the previous query, so retype on device before filming.
