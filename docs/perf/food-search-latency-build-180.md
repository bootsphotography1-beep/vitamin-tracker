# Food search latency, build 180

## Before

- Device results were computed on each keystroke. Until the catalogue loaded they held only custom and scanned foods.
- Online search waited 250 ms after the last keystroke, then waited for **both** USDA and Open Food Facts before showing anything. The slower source set the time.
- Each online answer merged and de-duplicated all ~8,300 catalogue foods, then scored them all again.
- Only an exact earlier query was cached (first in, first out).
- Every result row rendered again on every keystroke: its `start` and `exclusions` props were new objects each time, which defeated `memo`.

## After

- Device results (own foods, scans, recents, favorites, catalogue) are in the keystroke's own render. Curated picks stand in until the catalogue loads.
- The catalogue is matched once per text (`matchFoods`, no scoring), and the match sets are kept in a small LRU. Ranking and online merges work on the matches only.
- Debounce is 150 ms. Each source's results show as it arrives; OFF's and USDA's first request show while their thin-result re-queries run.
- Online answers are cached by normalized query (LRU, 60). The answer for a shorter start of the text is shown, narrowed, while the longer query is in flight.
- A late answer merges below the first three rows (more if the list is scrolled), except a new exact name match. It no longer scrolls the list back up to the field.
- Superseded requests are aborted and their answers ignored.
- Unchanged rows keep the same props and skip rendering.

## Measurements

`tests/food-search-latency.test.ts`: happy-dom on the Windows dev machine, real offline catalogue (8,258 foods), warm index, mean over ten texts typed toward "chicken bre". A phone is several times slower, so read these as ratios.

| Step | Before | After |
| --- | --- | --- |
| New keystroke (match and rank) | 6.6 ms | 6.8 ms |
| Online answer merged into the list | 25.4 ms | 4.8 ms |
| Text already typed (backspace) | 6.4 ms | 2.0 ms |

Time to the first online row, with simulated sources (Open Food Facts 300 ms, USDA 900 ms): about 1,150 ms before (250 + 900), 450 ms after (150 + 300). A cached query: 250 ms before, 0 ms after.

## Not changed

- No backend, schema or remote configuration.
- The query still lives in app state, so each keystroke re-renders the app around the sheet. Not measured here.
- Open Food Facts hits without nutrients are still hydrated one product request each.
- The shorter debounce can send a few more requests while someone types slowly.
