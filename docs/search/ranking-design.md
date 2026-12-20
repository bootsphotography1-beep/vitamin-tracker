# Food search: intent ranking design

Goal: "Type half. Mike gets it." A partial query should put the food the person means first. That has to work from data the app already has: the bundled USDA catalogue, the curated `FOODS` list, the user's diary, favourites and usual picks. There is no new paid source and no key in the bundle.

The root cause this fixes is traced in [greek-yog-root-cause.md](greek-yog-root-cause.md). Accuracy is measured on `tests/fixtures/search-intent-queries.json`: 56 queries, 10 of them held out and never used while tuning. Results are in [eval-results.md](eval-results.md).

This document was written before coding and updated once the ranking was built. The section "Rules added while building" lists what changed and why.

## Constraints

- The public API stays the same: `filterFoods`, `scoreFood`, `parseQuery`, `tokenize`, `stem`, `correctTypos`, `foodWordsOf`, `withinEditDistance`, `foodRatio`, `parseRatioHint`, `foodImageUrl` and `MAX_SEARCH_RESULTS`. `SearchScreen`, voice logging, photo estimates, recipes and custom meals call these, and they keep working. Two exports are added: `explainScore`, which returns each part of one food's score for tests and tracing, and `identityNounOf`, which the lexicon generator shares. (2026-12-14, learned boost: `promoteUsual` and `strongestUsualFood` had no callers left and were replaced by the learned ranking inside `filterFoods`; `isExactNameMatch` is added.)
- Everything from PR #16 still works: typo tolerance, `CANONICAL_WORDS`, brand aliases (Kirkland and Costco), range labels ("Signature"), remembered barcode scans and the online merge and dedupe.
- Each keystroke is ranked over the full catalogue (8,258 foods, plus custom foods, remembered scans and online results) in under 30 ms on a laptop.
- No query, food name, nutrient or diary data goes to analytics.

## Index choice: an in-memory vocabulary index

| option | fit |
|---|---|
| SQLite FTS5 with BM25 | Not in the stack. The iOS app is a Capacitor shell with only `@capacitor/core` and haptics, and the web build has no SQLite. It would need a native plugin or sql.js (about 1 MB of WASM), plus a database built at start-up or shipped as a file. FTS5 `bm25()` knows nothing about inverted USDA names, flavours or data-type priors, so a JavaScript re-ranker would still be needed. That is a lot of weight for 8k short documents. |
| Trigram index | Good for substring and typo search over long text. Food names are 3 to 12 words, typos are already handled by edit distance, and trigrams would match noise ("oat" inside "goat"). |
| **In-memory vocabulary index plus a fielded score** (chosen) | No dependency. The catalogue already lives in memory as `Food[]`. Every distinct word is indexed once. Each query word is then resolved against the vocabulary a single time per keystroke: exact lookup, prefix range by binary search over the sorted vocabulary, and typos by edit distance only against words of a similar length. Checking a food becomes a few set lookups. The score is BM25F in spirit: field weights (head, lead detail, detail, brand) and a length term. IDF is left out because every candidate must contain every query word, so IDF is the same for all candidates and changes no order. |

The per-food analysis is cached in a `WeakMap<Food, …>` as before, so online and remembered foods join the index on first sight. The vocabulary only accelerates matching. Whether a food matches depends only on its own words, never on which other foods were indexed first, so results are deterministic.

## Reading the query

1. Tokenize as before: lower case, stem, `CANONICAL_WORDS`, stop words dropped, range labels dropped.
2. **The last word is the one being typed.** It may be a prefix from 2 letters (`almond mi`, `egg wh`). Earlier words need 3 letters to act as a prefix, as before. A lone 1-letter query keeps the old substring fallback. The base ranking needed 3 letters everywhere, so `almond mi`, `egg wh` and `brown ri` returned nothing at all.
3. **Shorthand:** `pb` means peanut butter, `oj` orange juice, `evoo` extra virgin olive oil and `bbq` barbecue.
4. **A prefix reads as the word it completes to.** `yog` reads as `yogurt` for every identity decision: does the query name the food's own noun, does it name a head word, is the name exactly the query. That is the root-cause fix.
5. **A complete food word is not a prefix.** When the typed word is already a food noun (`bread`, `egg`, `milk`, `oat`, `pea`), completing it to a longer word (`breadfruit`, `eggplant`, `milkfish`, `oatmeal`, `peanut`) is a compound. It keeps the old 48-point cost and gets no identity credit. Plurals (`tomato` to `tomatoes`) still count as the same word. The list is generated from the catalogue (see Lexicons).
6. **A generic completion is the weaker reading.** When an unfinished word lands on a generic USDA attribute (`wh` on `whole`) instead of a word that names the food (`wh` on `white`), it costs 20 more. People type what tells foods apart, so `egg wh` is egg white. The 20 points exceed the most a canonical preparation bonus can add (18), so "cooked, poached" never outweighs it.

## Reading the food

Each name is split into segments on commas, `·` and with/without. A parenthesised note is lifted out first. That fixes an old bug: "Chickpeas (garbanzo beans, bengal gram), mature seeds" used to split inside the note and read as a bean.

- **The food word** is the last word of the head that names something. Packaging, numbers and generic attributes are skipped. So "Quaker Rice Cakes Lightly Salted 4.47 Ounce Plastic Bag" is rice cakes, not "bag", and "Biokul Greek Yog plain" is a yog.
- **Category headings:** "Cereals ready-to-eat" is a USDA category like "Fish" or "Beverages". "Cereals ready-to-eat, granola" is granola.
- **Brand words:** the brand field, brand aliases, and a known brand written in capitals inside a USDA name ("CHOBANI", "QUAKER", "SILK").
- **Readings** are the orders a person would say the name in, with brand words left out:
  - **R0, written order:** `Greek Yogurt, Blueberry` reads `greek yogurt blueberry`, and `Kirkland Signature Coconut Water` reads `coconut water`.
  - **R1, the first two segments swapped:** `Yogurt, Greek, plain` reads `greek yogurt plain`. Likewise `Cheese, cottage` reads `cottage cheese`, `Milk, whole` reads `whole milk`, `Oil, olive` reads `olive oil` and `Beverages, almond milk` reads `almond milk …`.
  - **R2, for USDA category heads, the third segment first:** `Pork, cured, bacon` reads `bacon cured pork`.
- **The food family** (`identityNounOf`): chicken for "Chicken breast, roasted" and "Chicken, broilers or fryers, breast", salmon for "Fish, salmon", and beef for every "Beef, …" record.

## Score

Every term is in points, and higher is better. The base and the match-type tiers are unchanged, so priors alone cannot lift a weak match.

### Text relevance

| term | value | notes |
|---|---|---|
| base | 100 | |
| match type | exact name +220, phrase +140, scattered +70, brand only +30 | as before. "Exact" compares the words the query was read as. |
| prefix on the last word | -8 | was -48: typing half a word is the expected state, not a weak match |
| prefix on the last word, landing on a generic attribute | -28 | see "Reading the query", step 6 |
| prefix on an earlier word | -20 | |
| compound completion | -48 | as before, with no identity credit |
| typo | -88 | as before (-48 and -40), so a clean prefix always beats a typo |
| **lead alignment** | ordered +55, covered +35, first word +12 | Ordered: the query words, in order, are the first words of a reading (`greek yog` against R1 `greek yogurt …`). A single whole word that is the food noun after one modifier also counts (`cheese` in "Cheddar cheese", `tuna` in "Light tuna"). Covered: every query word is in the first k+1 words of a reading. First word: the first query word starts a reading. Only the best of the three counts. |
| **typing the name** | rest of the head is not an unasked word, and the query names the food | The query is the ordered start of a reading, and either the last word is a modifier that is not a food on its own (`greek`, `cheddar`, `cottage`), or it is still being typed in the name's own order (`cott…`, `chick…`). A food word keeps its meaning: `oatmeal` does not take "Bread, oatmeal" and `cucu` does not take "Pickles, cucumber". |
| names the food / head / other subject | +65 / +20 / -55 | as before, with completion-aware matching |
| extra detail and head words | -22 and -32 each, capped at 75 and 72 | as before. USDA fortification boilerplate (`added`, `vitamin`, `fortified`, `milkfat`, `fluid`) is not an unasked word. |
| **unasked flavour** | -24 each, up to -48 | on top of the extra-word cost. `Greek Yogurt, Blueberry` pays it for `greek yog` but not for `blueberry yog`. |
| plain | +6 | the name says plain or unflavoured and the query names no flavour |
| length | -2 per unmatched word, up to -12 | as before |

### Commonness prior

| signal | value |
|---|---|
| curated staple (`FOODS`) | +75, +50, +28 or +16 by how it matches, as before |
| USDA Foundation / SR Legacy / Survey, no brand | +22 / +20 / +18 |
| full nutrient profile (18 or more) on a reference record | +10 |
| custom food | +18 |
| branded label | 0 |
| Open Food Facts | -8 |
| popular national brand (query names no brand) | +4. It was +34, which beat the USDA reference. |
| other brand, including a capitalised brand in a USDA name | -8 |
| regional store brand | -24, as before |
| query names the brand | +35, as before |
| **food family size** | `min(16, round(2.5 * log2(1 + n)))`, where n is the number of catalogue records in the food's family. The USDA keeps hundreds of chicken and beef records and two for carp, so `chick` leans to chicken and `carr` to carrots. |

The byproduct, derived-form, niche, chain-restaurant, canonical-preparation and duplicate-word terms are unchanged. They encode tuned behaviour the existing tests pin down: `turkey` is not pepperoni, `coffee` is brewed, `apple` is not rose-apple.

### The person's own history: strong but bounded

| signal | value |
|---|---|
| diary frequency, how often the food id appears in the diary | `min(70, round(24 * log2(1 + n)))`, as before |
| favourite (starred) | +40 |
| history total | capped at **+80** |
| learned pick for this query or one it extends or completes | +40 per recency-weighted pick, capped at **+80** (see below) |
| usual pick (2 or more picks, weight 1 or more) | moved to the top, strongest first, below only an exact name match that outranked it (see below) |

Within one match tier, history decides. `chick` goes to chickpeas for someone who logs chickpeas, and `greek yog` goes to their own whole-milk Greek yogurt. History cannot jump a tier: a weak match sits 150 or more points below a lead match on the food's own noun. A test pins this. The one place it shows in the fixture is a seeded user who logs Skippy "Peanut Butter Spread, Creamy". For `pb` it stays at rank 12, because "spread" makes it a derived form and the gap is about 190 points. Picking it twice for `pb` makes it the usual pick and puts it first.

`SearchScreen` passes favourites from the favourites store, alongside diary frequency and usual picks.

### Learned picks (2026-12-14)

Each time the person picks a result, `usualFoods.ts` stores the normalized query, the food id and the time on this device (`mike:usual-picks:v1`, last 1,000 picks). Ids are stable for every source: `usda-<fdcId>` for the catalogue and online USDA records, `off-<barcode>` for Open Food Facts, and the custom food's own id.

- **Related queries count.** The search screen counts picks made for this query, for a query this one starts (`93` and `93 le` learn from `93 lean`), and for a query that starts this one (`93 lean` learns from `93 le`; `93 lean beef` learns from `93 lean`). Whole words may be followed by more words, and an unfinished word by more letters. Digits never continue (`93` does not learn from `930`), and a one-letter query learns nothing. Voice logging still uses the same query only.
- **Growth.** Each pick adds 1 to the food's weight. One pick lifts the food 40 points, enough to decide between close matches. Two picks with a weight of 1 or more make it "Your usual": it moves to the front, strongest first, with the badge and "Picked 3 times for "93 lean"" (or "for searches like ..." when the picks came from several queries).
- **Decay.** Each pick's weight halves every 14 days. Two picks a month ago weigh about 0.45, so the food is lifted a little but no longer leads. A newer habit overtakes an older one once its weight is higher. A food whose picks have faded below 0.002 (about 4 months) is forgotten.
- **Exact names stay put.** A learned food never moves above an exact name match that ranked above it without the learning. An exact name match has the same complete words as the food's name, or its brand and name, in any order (`ground beef` is exactly "Beef, ground"; `guac` is not "Guacamole"). The learned food waits right below that match, and the badge goes on it there.
- **Only matches.** Learning only reorders foods the query already matches. A food picked for `beef` never appears for `beef jerky`.

Fin's example: "Beef, ground, 93% lean meat / 7% fat, crumbles, cooked, pan-browned" starts 7th for `93 lean`, behind four ground turkey records. One pick moves it up; two picks put it first for `93`, `93 le`, `93 lean` and `93 lean beef`. Tests: `tests/search-learned-boost.test.ts` and `tests/search-learned-boost-screen.test.tsx`.

## Lexicons

`src/lib/searchLexicon.ts` is generated by `scripts/build-search-lexicon.ts` from the bundled catalogue. A test runs the generator in `--check` mode, so the committed file cannot drift.

- **`FLAVOR_WORDS` (47):** candidates come from the data. They are words that take the place of `plain` in sibling records (`Yogurt, Greek, plain` against `Yogurt, Greek, strawberry`) and words written as `<word> flavor`. A candidate is kept only when it names at least two records on its own, so structural words such as reduced or instant drop out. A deny list removes nouns that make a different product rather than a flavour (wheat bread is not wheat-flavoured). A reviewed seed adds common flavours the catalogue never shows in those places: mango, caramel, cookie. Eleven words are derived: blueberry, chocolate, garlic, lemonade, onion, orange, pecan, raisin, raspberry, strawberry and wasabi.
- **`COMPLETE_FOOD_WORDS` (42):** food nouns that also start a longer catalogue word that is not their plural (bread, egg, milk, oat, pea, salmon, water and others).
- **`FOOD_FAMILY_SIZE` (491 families):** catalogue records per food family, computed with the same `identityNounOf` the ranking uses.

Regenerate with `npx vite-node scripts/build-search-lexicon.ts`.

## Rules added while building

These came out of the tuning queries, never the held-out ones. Each is a general rule, not a special case for one query.

| rule | prompted by | why it is general |
|---|---|---|
| a 2-letter last word may be a prefix | `almond mi`, `egg wh` returned nothing | the last word is always the one being typed |
| "Cereals ready-to-eat" is a category heading | `granola` ranked granola bars over granola cereal | USDA files cereals under this heading |
| fortification boilerplate is not an unasked word | `whole mil` ranked "Millet, whole grain" over whole milk | "with added vitamin D" says how the record was fortified, not what it is |
| typing the name | `cott` ranked cottonseed over cottage cheese; `greek` ranked a flavoured Greek yogurt first | a person types a name from its start |
| food family size prior | `chick` was a tie between chicken and chickpeas | USDA record counts track how widely a food is eaten |
| generic completion costs more | `egg wh` ranked whole eggs over egg white | people type the word that tells foods apart |
| food word skips packaging and generic words | Quaker "Rice Cakes … 4.47 Ounce Plastic Bag" read as "bag" | branded labels append package text |
| notes are lifted out before splitting | chickpeas read as "bean" | a note can hold a comma |
| a single whole word may lead from the second word | `cheese` put "Cheese, cheddar" over curated "Cheddar cheese" | one word cannot say which modifier comes first |

One existing test changed. `beef` used to expect the Signature Farms branded label first. With no brand in the query, a USDA ground beef record now comes first, as the requirements ask. The new test still checks that `signature farms beef` returns the label.

## Performance

- Each query word is resolved once against the vocabulary and cached per word while the vocabulary is unchanged. That covers the exact lookup, the binary search for the prefix range, and typo checks against words within the edit budget's length.
- A food is a candidate only if every query word hits one of its words, which costs a few set lookups. Only candidates are fully scored.
- Readings, flavour and brand flags are computed once per food and cached.
- Measured over 343 keystrokes and the full catalogue: see [eval-results.md](eval-results.md).

## Privacy

Search text never reaches analytics. The learned picks stay in this device's local storage: they are never synced to Supabase, never sent to PostHog, RevenueCat, Gemini or any analytics, and "Erase this device's data" removes them. This change adds no analytics, PostHog or telemetry call, and a test checks that `search.ts` and `searchLexicon.ts` import nothing that reports. The ranking is pure and local. The online search keeps sending the typed query only to USDA and Open Food Facts, as before.
