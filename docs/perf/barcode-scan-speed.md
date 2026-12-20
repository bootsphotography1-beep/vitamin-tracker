# Barcode scan speed

Branch `perf/barcode-scan-speed`, based on `fix/base-vitest-failures` @ 8bf292e1 (it already contains `feature/mike-notes-page` @ 841a0404 plus the vitest fixes; `main` is older than both).

The report was that a scan feels "super slow" next to Cronometer. This note records where the time went, what changed, and how it was measured, so the numbers can be repeated.

## The path, in stages

| Stage | What happens | Measured here? |
|---|---|---|
| a. Camera and session | `startScan()` checks permission, presents the VisionKit scanner (modal slide), then starts scanning once the slide ends. The web path asks for `getUserMedia` after the decoder is built. | Native: **no**. `DataScannerViewController` is not supported on the iOS Simulator and no device was attached, so this stage cannot be timed from here. Web: logic only. |
| b. Detection and debounce | The plugin accepts a code after two reads of it within 0.6 s, or 0.25 s after a single read. It already checks the GS1 check digit before accepting. | Not timed (same reason). At most 0.25 s by construction. |
| c. Network lookup | Local catalogue, remembered scans, then the shared verified table, then USDA and Open Food Facts. | **Yes**, real network, Node, interleaved before/after. |
| d. Decode, parse, map | JSON to `Food`, exact-GTIN check. | **Yes**: 0–2 ms after the last answer. Not a cost. |
| e. UI to result | `checking` page, then the portion page or the picker. | **Yes**, headless Chromium, network mocked to answer instantly: 20–60 ms from detection to the result on screen. Not a cost. |

## What was slow (stage c)

1. The verified-table request ran first and alone (about 0.2–0.25 s), and only then did USDA and Open Food Facts start.
2. On a miss every other spelling of the code (12, 13 and 14 digit forms) was tried one request after another, about 0.5 s each, on both providers.
3. The lookup waited for the slower of the two providers even when the other had already found the product.
4. A first request to each host paid DNS, TCP and TLS (about 0.3 s of a 0.5 s request).
5. A code looked at but not chosen was looked up again from scratch. Plain `fetch` calls had no timeout.

## What changed

- The verified table and the providers are asked at the same time. A verified hit still wins and cancels the provider requests; if the providers are already in, a still-pending verified request gets 300 ms (`VERIFIED_PRIORITY_GRACE_MS`) and is then left behind.
- Once one provider has found the product the other gets 300 ms (`SECOND_SOURCE_GRACE_MS`). Two close answers still reach the two-match picker; a slow one no longer holds the first back.
- USDA: the scanned spelling goes first; if it is empty the remaining spellings run together and the first hit wins. (Since `feat/usda-edge-proxy` this runs inside the `usda-barcode` Edge Function, see `usda-edge-proxy.md`; the app sends one request.)
- Open Food Facts: one request for UPC and EAN codes. It folds the 12, 13 and 14 digit spellings itself (checked live on three products and three unknown codes), and it answers 429 to requests that arrive close together, which turned a genuine "not found" into "unavailable". An explicit EAN-8 keeps its padded spellings.
- `warmBarcodeLookup()` runs when the scanner opens, while the camera starts. It opens connections to Open Food Facts (a static file, not its throttled API), USDA (since `feat/usda-edge-proxy`: the Supabase function host, a GET with no key that the function refuses before it can use quota) and the verified host. It sends no barcode and no user data, and runs at most once per 90 s.
- Matches are cached for the session (15 minutes, 40 entries, keyed on the canonical GTIN-14). Not-found and unavailable are never cached.
- Plain `fetch` lookups now stop after 6 s, like the native ones.
- Web camera: the decoder and `getUserMedia` start together instead of one after the other.
- Dev-only marks (`src/lib/scanPerf.ts`): see below.

Not changed: the two-match picker UI, any copy or style, the vitest time limits, the native plugin.

## Dev-only marks

`scanMark(name)` records a stage name and `performance.now()` into `window.__mikeScanMarks` and the Performance timeline. In a production build `import.meta.env.DEV` is `false`, so the function returns on its first line (checked in the built bundle). Marks hold stage names and milliseconds only: no barcode, food, nutrient or health value. Nothing goes to the network, PostHog, RevenueCat, Gemini or any analytics.

## Method

- **Lookup stage**: `scripts/bench-barcode-lookup.ts` (run with `vite-node`), real Open Food Facts, USDA and verified-table requests, one process per cold sample, two worktrees (base plus marks only, and this branch) run in alternation. A sample counts only if Open Food Facts answered cleanly (200 for a match, 404 for an unknown code). Requests carry a mobile Safari user agent, as the app's web view does; Node's default client is throttled by Open Food Facts.
- **Client stage**: `tests/e2e/dev-scan-perf.spec.ts`, fake native bridge, network mocked to answer instantly, a fresh page per sample.
- Load: the 1-minute load average was 1.3–2.8 during every lookup run (limit 10), checked per sample.

## Results (lookup stage, ms, median / min / max)

| Scenario | Samples before / after | Before | After | Load |
|---|---|---|---|---|
| Uncached code, cold connections | 9 / 9 | 723 / 598 / 1400 | 451 / 431 / 553 | 1.7–2.4 |
| Uncached code, scanner opened 1.5 s earlier (warm-up) | 9 / 9 | 728 / 585 / 888 | 164 / 145 / 227 | 1.6–2.3 |
| Uncached code, connections already warm | 8 / 7 | 310 / 218 / 384 | 201 / 146 / 221 | 1.8–2.7 |
| Code chosen before (remembered on device) | 9 / 9 | 0 | 0 | 2.2–2.7 |
| Code looked at but not chosen, scanned again | 6 / 9 | 242 / 223 / 323 | 0 | 2.2–2.8 |
| Unknown code, cold connections | 10 / 10 | 957 / 819 / 1137 | 454 / 426 / 740 | 2.0–2.5 |
| Unknown code, connections warm | 2 / 8 | 490 / 474 / 506 | 133 / 126 / 215 | 1.3–2.4 |

Client side after the code is handed over (ms, median / min / max, network mocked, load 15–18 so these are upper bounds): result on screen 42 / 30 / 61 (portion page), 26 / 17 / 37 (picker), 28 / 20 / 37 (not found). Decode, parse and map: 0–2.

Limits of these numbers:

- USDA answered 429 to every request (the public `DEMO_KEY` quota was already spent), so the USDA side was always a fast failure. The two-match case was exercised in tests and the mocked UI run, not on the live network.
- The native camera stages (a, b) are not measured. No Cronometer figure was measured.
- Open Food Facts' own response time (about 0.45 s cold, 0.13 s warm) is now the floor.

## Reproduce

```
set -a; source .env.local; set +a        # provider URLs only; never printed
npx vite-node scripts/bench-barcode-lookup.ts -- cold 3017620422003
npx vite-node scripts/bench-barcode-lookup.ts -- warmed 3017620422003
SCANPERF_N=10 npx playwright test tests/e2e/dev-scan-perf.spec.ts --reporter=line
```
