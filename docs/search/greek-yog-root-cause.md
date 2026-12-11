# Why "greek yog" put a blueberry yogurt on top

Reported by Fin on Dec 11, 2026, in the iOS simulator: typing `greek yog` in Add food showed a blueberry yogurt first instead of plain Greek yogurt.

This note traces that query through the ranking as it stood at `e3811106` (branch `t3/fixes-nutrient-push`, which already carries the PR #16 search work as `41ba7795` and `5bebca86`). Every number below was printed by an instrumented copy of `src/lib/search.ts`. That copy only records each score component. The ranking logic is unchanged.

## Short answer

There are two causes, and either one is enough to put a flavoured record first.

1. **A partial word never counted as naming the food.** `matchName()` decided whether the query "named the food" by checking the token the user *typed* (`yog`) against the food's head words. It never used the word that the prefix *completed to* (`yogurt`). Only a typo match used the completed word. So for any partial query:
   - `Yogurt, Greek, plain, nonfat` (head `yogurt`, with `greek` in the detail) was treated as a food whose subject the user had not named. It got `COST_DIFFERENT_SUBJECT` **-55** instead of `SCORE_DIRECT_HIT` **+65**, a 120-point swing.
   - `Greek Yogurt, Blueberry` has `greek` in its head, so it still got `SCORE_PARTIAL_HIT` **+20**.

   That 75-point gap is bigger than anything the flavour costs.
2. **Nothing treats a flavour as different from any other detail.** `blueberry` costs the same 22 points as any extra detail word. A popular brand (Chobani) earned **+34**, while an unbranded USDA reference record earned **+28** (+18 for being unbranded, +10 for having a full nutrient profile). So the branded flavoured record was not held back for being branded or flavoured.

Online results make it worse. Open Food Facts returns products whose names literally contain the word `Yog` (`Biokul Greek Yog blueberry`). An exact `yog` avoids the 48-point `COST_LOOSE_WORD` that every real "yogurt" record pays for the prefix. Those products then outrank every USDA record.

Once the word is typed in full, the old ranking is right: `greek yogurt` puts `Yogurt, Greek, plain, lowfat` first at 337, ahead of the blueberry record at 292. So the bug is specific to prefixes, which is exactly what people type.

## How to reproduce

The tracer lived in the session scratchpad and is not committed. It:

1. Copies `src/lib/search.ts` and adds an exported `T` record that `scoreFood()` fills with each component: match type, loose and typo costs, direct hit, detail and head costs, length cost, and the intent breakdown.
2. Loads `CATALOG_FOODS` (8,258 records: 30 curated, 41 branded, SR Legacy and Foundation).
3. Optionally merges the live online answer for the query through `mergeSearchFoods()`, exactly as `SearchScreen` does. Remembered scans and custom foods are empty, as in a fresh simulator.
4. Scores every food with the same `parseQuery()` and sorts by score, as `filterFoods()` does. No usual picks or diary frequency are used.

The live online answer for `greek yog` was fetched on Dec 11, 2026 through `searchOnlineFoods()`. USDA FoodData Central answered 429 on the public `DEMO_KEY`, so only Open Food Facts contributed. It returned 4 products.

## `greek yog`: offline catalogue only

This is what shows while the online search is pending (250 ms debounce plus the network), and whenever it fails or is slow.

Tokens: `["greek", "yog"]`. 33 records match.

| # | score | food | id | source | match | loose | direct | detail (n) | head (n) | length | intent: freq / curated / brand-source / byproduct / canonical |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | **222** | Greek Yogurt, Blueberry | usda-1871560 | branded (Chobani) | phrase +140 | -48 | **+20** | -22 (1) | 0 | -2 | 0/0/**34**/0/0 = 34 |
| 2 | 161 | Yogurt, Greek, plain, lowfat | usda-170903 | SR Legacy | phrase +140 | -48 | **-55** | 0 | 0 | -4 | 0/0/28/0/0 = 28 |
| 3 | 161 | Yogurt, Greek, plain, nonfat | usda-330137 | Foundation | phrase +140 | -48 | **-55** | 0 | 0 | -4 | 0/0/28/0/0 = 28 |
| 4 | 148 | Nonfat Greek Strained Yogurt, Blueberry | usda-360742 | branded (Fage) | scattered +70 | -48 | +20 | -22 (1) | 0 | -6 | 0/0/34/0/0 = 34 |
| 5 | 139 | Yogurt, Greek, strawberry, nonfat | usda-170901 | SR Legacy | phrase +140 | -48 | -55 | -22 (1) | 0 | -4 | 0/0/28/0/0 = 28 |
| 6 | 139 | Yogurt, Greek, vanilla, nonfat | usda-170902 | SR Legacy | phrase +140 | -48 | -55 | -22 (1) | 0 | -4 | 0/0/28/0/0 = 28 |
| 7 | 139 | Yogurt, Greek, vanilla, lowfat | usda-170907 | SR Legacy | phrase +140 | -48 | -55 | -22 (1) | 0 | -4 | 0/0/28/0/0 = 28 |
| 8 | 139 | Yogurt, Greek, strawberry, lowfat | usda-171300 | SR Legacy | phrase +140 | -48 | -55 | -22 (1) | 0 | -4 | 0/0/28/0/0 = 28 |
| 9 | 139 | Yogurt, Greek, strawberry, nonfat | usda-330415 | Foundation | phrase +140 | -48 | -55 | -22 (1) | 0 | -4 | 0/0/28/0/0 = 28 |
| 10 | 137 | Yogurt, Greek, plain, whole milk | usda-171304 | SR Legacy | phrase +140 | -48 | -55 | -22 (1) | 0 | -6 | 0/0/28/0/0 = 28 |

All scores start from a base of 100.

### Blueberry (222) against plain (161)

| component | Greek Yogurt, Blueberry | Yogurt, Greek, plain, nonfat | why |
|---|---|---|---|
| base | 100 | 100 | |
| match type | phrase +140 | phrase +140 | both read `greek yog` as adjacent words (in either order) |
| `COST_LOOSE_WORD` | -48 | -48 | `yog` only prefixes `yogurt` |
| direct / partial hit | **+20** (`namesHead`: `greek` is a head word) | **-55** (`COST_DIFFERENT_SUBJECT`) | `yog` is checked against the head as typed, not as `yogurt` |
| extra detail words | -22 (`blueberry`) | 0 (`plain` and `nonfat` are generic) | a flavour costs the same as any other detail word |
| length | -2 | -4 | |
| brand / source prior | **+34** (Chobani is a "popular brand") | +28 (+18 unbranded, +10 for 18+ nutrients) | a popular brand outranks the USDA reference |
| **total** | **222** | **161** | **61-point gap** |

The `-55` comes from this branch in `scoreFood()`:

```ts
} else if (match.complete && !index.hasTaxonomyCategoryHead) {
  score -= COST_DIFFERENT_SUBJECT; // meant for "Bread, oatmeal" when you typed "oatmeal"
}
```

`match.namesFood` and `match.namesHead` were false because `matchName()` did this:

```ts
const named = found.fuzzy ? found.word : token; // a prefix match keeps the typed "yog"
if (index.headWords.has(named)) { ... }          // headWords = {"yogurt"}: no match
```

## `greek yog` with the live online results merged

| # | score | food | id | source | match | loose | direct | head (n) | length | intent |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 256 | Biokul Greek Yog plain | off-8999898972273 | Open Food Facts | phrase +140 | **0** | +20 | 0 | -4 | 0 |
| 2 | 224 | Yummy Yog Greek ori | off-8993406801048 | Open Food Facts | phrase +140 | 0 | +20 | -32 (1) | -4 | 0 |
| 3 | 224 | Biokul Greek Yog blueberry | off-8999898972297 | Open Food Facts | phrase +140 | 0 | +20 | -32 (1) | -4 | 0 |
| 4 | 224 | Biokul Greek Yog strawberry | off-8999898972303 | Open Food Facts | phrase +140 | 0 | +20 | -32 (1) | -4 | 0 |
| 5 | 222 | Greek Yogurt, Blueberry | usda-1871560 | branded (Chobani) | phrase +140 | -48 | +20 | 0 | -2 | 34 |
| 6 | 161 | Yogurt, Greek, plain, lowfat | usda-170903 | SR Legacy | phrase +140 | -48 | -55 | 0 | -4 | 28 |
| 7 | 161 | Yogurt, Greek, plain, nonfat | usda-330137 | Foundation | phrase +140 | -48 | -55 | 0 | -4 | 28 |
| 8 | 148 | Nonfat Greek Strained Yogurt, Blueberry | usda-360742 | branded (Fage) | scattered +70 | -48 | +20 | 0 | -6 | 34 |
| 9 | 139 | Yogurt, Greek, strawberry, nonfat | usda-170901 | SR Legacy | phrase +140 | -48 | -55 | 0 | -4 | 28 |
| 10 | 139 | Yogurt, Greek, vanilla, nonfat | usda-170902 | SR Legacy | phrase +140 | -48 | -55 | 0 | -4 | 28 |

Online products whose names contain the abbreviation `Yog` take the first four rows. Two of the four are flavoured. On the Open Food Facts name `Biokul Greek Yog blueberry`, the flavour lands in the *head* (there is no comma), so it costs `COST_EXTRA_HEAD_WORD` (32). That still leaves it tied for second. Which online record wins depends on the order Open Food Facts returns. Every plain USDA Greek yogurt sits below all of them.

## Related queries (offline catalogue)

These confirm that the problem is the prefix, not the word "greek".

| query | top result | score | plain Greek yogurt rank | what it shows |
|---|---|---|---|---|
| `greek yogurt` | Yogurt, Greek, plain, lowfat (usda-170903) | 337 | 1 | With the whole word, `yogurt` names the food (+65 direct hit). Plain wins. |
| `greek yog` | Greek Yogurt, Blueberry (usda-1871560) | 222 | 2 (161) | The bug: the prefix loses the direct hit and pays -55 |
| `greek` | Greek Yogurt, Blueberry (usda-1871560) | 236 | 3 (175) | `greek` sits in the head of the branded names but in the detail of the USDA names. A flavoured branded record wins again. |
| `yog` | Plain yogurt (usda-170886) | 179 | 4 (137) | Every yogurt pays -55. The curated staple bonus (+16) and fewer extra words decide it. |
| `plain yog` | Plain yogurt (usda-170886) | 315 | 7 (69) | `plain` is in the curated name's head (+20 partial hit, +75 curated). The SR records still pay -55. |
| `blueberry yog` | Greek Yogurt, Blueberry (usda-1871560) | 137 | n/a | The flavour was asked for, so this is right. The SR `Yogurt, Greek, Blueberry, CHOBANI` (usda-170914) scores only 37, because `CHOBANI` counts as an extra detail word. |

## What the other pipeline stages contribute here

- **Tokenizing, stemming and canonical words:** `greek` stays `greek`, and `yog` stays `yog`. `stem()` only folds plurals, and `CANONICAL_WORDS` only maps `yoghurt` and similar spellings. No issue here.
- **Prefix matching (`hasToken`, `findWord`):** `yog` matches `yogurt` as a loose match and pays `COST_LOOSE_WORD` (-48). Every real yogurt pays the same, so this does not change the order between them. It does hand the win to any online name that literally says `Yog`.
- **Typo matching:** not involved. A 3-letter word has no typo budget.
- **Synonyms and brand aliases:** not involved.
- **Merge and dedupe (`mergeSearchFoods`):** local records come first and online duplicates are dropped by id, FDC id, GTIN or brand plus name. The four Open Food Facts products are new, so all four are added.
- **Usual picks and diary frequency:** none in a fresh simulator. If Fin had logged the Chobani blueberry record before, `diaryFrequency` would add up to +70. A usual pick for exactly `greek yog` would move it to the top through `promoteUsual()`.
- **`SearchScreen` final order:** `filterFoods()`, then `promoteUsual()`, then the exclusion filter. Nothing re-sorts after that.

## Timing at the base commit

- 131 keystroke prefixes of 10 common queries over the full catalogue: median **9.97 ms**, p90 12.0 ms, p99 13.1 ms.
- First call: 125 ms, which includes parsing the catalogue and indexing every record.

That was on a laptop under Node 26.

## What fixes it (see [ranking-design.md](ranking-design.md))

1. Read a prefix as the word it completes to (`yog` reads as `yogurt`) for every decision about identity.
2. Score how the query lines up with the leading words of the name, in the order a person says it: `Yogurt, Greek, plain` reads as "Greek yogurt, plain".
3. Penalise an unasked flavour much more than a generic attribute, and stop letting a popular brand outrank the USDA reference record.
