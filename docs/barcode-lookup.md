# Barcode scanning and food lookup

Open **Scan barcode** from food search. Mike reads the code on the device,
offers manual entry, and shows the matched product before opening the portion
screen. The same flow is available during the first-meal walkthrough.
[Editable design](https://www.figma.com/design/EZYeeAQZ3xFsG8owT7WDih/Mike?node-id=121-2938)

## 1. Client contract (`src/lib/barcodeLookup.ts`)

```ts
lookupBarcode(raw: string, format?: BarcodeFormat, signal?: AbortSignal): Promise<BarcodeResult>

type BarcodeResult =
  | { status: "match"; foods: Food[] }        // 1+ explicit choices
  | { status: "invalid"; reason: string; message: string }
  | { status: "not-found"; message: string }  // genuine no exact match
  | { status: "unavailable"; message: string }// not configured / offline / failure
```

`rememberBarcodeFood(food: Food): boolean` stores a resolved food in a durable
on-device cache. `getFoodResolver` in `src/lib/foods.ts` now also reads that
cache, so a scanned food resolves after reload and can be logged like any
catalogue food. Already-bundled USDA branded foods (e.g. `021130163502`) are
returned directly and need **no write**.

**UI rule:** on `match`, display every returned food as an explicit choice with
its brand/owner and provenance. Never auto-pick the first hit. On `not-found`,
offer the existing custom-food/label path. Show an unknown nutrient as unknown,
never as 0.

### Lookup order

1. Local validation via `backend/food-data/gtin.ts` (leading zeros preserved as
   strings; modulo-10 check digit; 8-digit codes require a declared format; an
   explicitly declared UPC-E is expanded — see §1a).
2. Bundled USDA branded catalogue (`src/data/brandedFoods.ts`) — exact GTIN.
3. Durable on-device cache of previously remembered scans — exact GTIN.
4. Remote route at `VITE_BARCODE_LOOKUP_URL` (client-side, public URL only).
   Missing URL → `unavailable`; offline → `unavailable`; a server `not-found`
   stays `not-found`. A server food whose `gtinUpc` does not match the scan is
   discarded (defence in depth against keyword-first-hit mistakes).

### 1a. Live canonicalisation — UPC-E expansion and EAN-8 (primary source)

The LIVE app path (`canonicalizeProductBarcode` / `matchesProductBarcode` in
`backend/food-data/gtin.ts`) uses a **verified primary-source table**:
GS1 General Specifications release 26.0, §5.2.2.4.2, **Table 5-7**
<https://ref.gs1.org/standards/genspecs/>. The legacy CLI/scaffold helpers
(`canonicalizeGtin`, `expandUpcE`) deliberately keep their old behaviour —
`expandUpcE` still refuses without an injected table — so those tests are
unchanged.

- **UPC-E** is expanded **only when the format is explicitly declared** as
  `upc_e`. An eight-digit code with no declared format stays `ambiguous_format`
  and is rejected; it is never guessed. Expansion reinserts the suppressed
  zeros per d6 (`01234558 → 012345000058`, `04567840 → 045670000080`,
  `03456703 → 034000005673`, `09847531 → 098400000751`). The check digit is
  validated on the **expanded GTIN-12** and must equal the printed UPC-E check
  digit, so a mistyped code is rejected. The printed code is retained in
  `scanned` for display; `searchTerm` (the expanded UPC-A) is what the client
  sends to the route and what the route queries USDA with; matching is exact
  canonical GTIN-14. The literal eight-digit UPC-E is **not** treated as the
  same identity as its UPC-A.
- **EAN-8** is kept as GTIN-8 when explicitly declared. Provider `gtinUpc`
  values are GTINs: an eight-digit provider value is treated as EAN-8 (never as
  an ambiguous UPC-E), so an EAN-8 scan matches the exact eight-digit value and
  its zero-padded 13/14-digit forms. The legacy `matchesGtin` implicitly
  rejected eight-digit provider values because it canonicalised them with no
  declared format; the live matcher fixes that without weakening the
  GTIN-12 ↔ GTIN-13 / GTIN-14 identity distinctions.
- Number system for UPC-E must be `0` or `1`; other prefixes are rejected
  rather than expanded.

## 2. Server route (`backend/food-data/barcode-http.ts`, `scripts/serve-barcode.mjs`)

Portable Web-standard handler (`Request`/`Response`/`fetch`), runnable in Node,
Deno or an edge runtime. The key is read **only** from the server env map; the
route never reads `import.meta.env`, never logs the key, and never echoes it in
an error body or health response.

```bash
# From the repository root (Node 18.17+):
USDA_API_KEY=<your-data-gov-key> node scripts/serve-barcode.mjs
PORT=8790 node scripts/serve-barcode.mjs          # PORT defaults to 8787

# No-key trial with the PUBLIC, rate-limited USDA DEMO_KEY (30 req/hr):
USDA_API_KEY=DEMO_KEY node scripts/serve-barcode.mjs
```

`scripts/serve-barcode.mjs` uses the repo's own Vite (`ssrLoadModule`) only to
execute the TypeScript route module; it does not start the app or add a
dependency.

| Request | Response |
| --- | --- |
| `GET /health` | `{ ok: true, configured: boolean }` (never the key) |
| `GET /barcode?code=<digits>[&format=]` | `200 { status:"match", foods:[...] }` or `200 { status:"not-found" }` |
| malformed code | `400 { status:"invalid", reason, message }` |
| no server key | `503 { status:"unavailable", ... }` |
| upstream/network error | `502 { status:"unavailable", ... }` (generic; no upstream body forwarded) |

The USDA `query` uses the canonicalisation's `searchTerm` — the **expanded
UPC-A** for an explicitly declared UPC-E, otherwise the exact scanned digits.
Both the route and the client apply the same exact canonical comparison to the
returned `gtinUpc` values.

The command sets `VITE_BARCODE_LOOKUP_URL` **in the web app's environment**, not
in the server command — the two are separate processes. Example for local dev:
`VITE_BARCODE_LOOKUP_URL=http://localhost:8787/barcode npm run dev`.

For an iOS or web release, set `VITE_BARCODE_LOOKUP_URL` to the hosted HTTPS
lookup route before building the web bundle. Set `USDA_API_KEY` only on that
server. The local runner listens on loopback by default. `BARCODE_HOST`
sets the bind address when running it behind a hosting proxy.

## 3. Real USDA data rules

Verified against a live FoodData Central call on 2026-11-19 with the public
`DEMO_KEY` for `021130163502` (FDC id 2378255).

- `/v1/foods/search` returns an **object** `{ foods: [...], totalHits, ... }`,
  not a bare array. `gtinUpc` is a **result** field — it is **not** a request
  parameter. The lookup is a `dataType=Branded` keyword search with exactly
  `api_key`, `query`, `dataType`, `pageSize`, followed by an **exact canonical
  GTIN-14 comparison** of each result's `gtinUpc`. A keyword hit with a
  different `gtinUpc` is discarded. When the printed code finds no exact
  result, the route also tries equivalent zero-padded forms. The Cheerios
  UPC `016000275287` resolves to FDC record `2517161` this way.
- Nutrient mapping uses the exact FDC nutrient numbers already verified for
  this repo's catalogues (`scripts/import-offline-food-catalog.mjs`,
  `src/data/nutrients.ts`) — e.g. energy 208, protein 203, fiber 291, iron 303,
  folate DFE 435. A value is attached only when the source's own `unitName`
  matches that nutrient's registry unit; a mismatched or partial unit is
  dropped (unknown), never coerced. Notably, vitamin D reported as **324 (IU)**
  is **not** mapped to the mcg `vitaminD` field (which is 328), vitamin A IU
  (318) is not mapped to RAE (320), and folate forms other than DFE (435) are
  not mapped. The live ground-beef record reports vitamin D only as 324 IU, so
  `vitaminD` correctly stays absent/unknown. A reported `0` stays `0`; a missing
  row stays absent.
- Servings: a household serving is emitted only when the source states a
  positive `servingSize` **with a gram unit** (`g`/`gram`/`grams`). `ml`, a
  missing unit or a missing size yields no gram serving. The catalogue's
  `100 g` serving is always present. Package weight is not parsed into a
  serving (it is ambiguous).
- Several exact matches are returned as several explicit choices (deduped by
  FDC id); the client/caller resolves them, never the pipeline.

## 4. FDA scope — what this is and is not

FDA's **Daily Values** are general **reference amounts** for nutrition
labelling (DRVs/RDIs; established for adults and children ≥ 4 years) used to
compute %DV on a label — they are not personal targets. FDA regulates label
declarations; it does **not** provide a general public UPC/barcode → nutrition
database, and this feature uses none. Nutrition values here come only from the
matched **USDA FoodData Central record**, with its provenance preserved.

Do **not** infer a food's identity or composition from FDA enforcement
materials such as recalls or warning letters — those are safety/enforcement
documents, not nutrient-composition data. Do **not** source, interpolate or
guess a nutrient value the matched record did not report; an absent value is
unknown. This is why the route maps only the source's reported rows and drops
form/unit mismatches rather than filling gaps.

References: [FDA — How to Understand and Use the Nutrition Facts Label](https://www.fda.gov/food/nutrition-facts-label/how-understand-and-use-nutrition-facts-label)
(Daily Values are reference amounts), [FDA — Daily Value and Percent Daily Value](https://www.fda.gov/media/135301/download)
(DRVs/RDIs basis), [USDA FDC API](https://fdc.nal.usda.gov/api-spec/fdc_api.html).

## 5. Cache safety and guards

The durable cache uses its own key (`bloom:barcode-foods:v1`) so a scan can
never corrupt the diary payload (`bloom:v1`). On every read/write it:

- treats a malformed/partial JSON cache as empty (one bad entry is dropped,
  others survive) and never throws;
- keeps only finite nutrient numbers (reported `0` preserved; non-numbers and
  `NaN` become unknown/absent);
- keeps only servings with a known positive gram weight;
- keeps only **known nutrient keys** with **finite, nonnegative** amounts (an
  unknown key or a negative amount is dropped as unknown);
- **skips the write for a bundled branded id** (those foods already resolve
  from `CATALOG_MAP`), returning success without duplicating a cache entry;
- returns `false` on a failed write (e.g. quota), rolling back its in-memory
  view rather than claiming success.

## 6. Verification performed

- `npx vitest run tests/backend/barcode-http.test.ts tests/barcode-lookup.test.ts tests/backend/food-contracts.test.ts`
  — 91 tests pass. Covers exact matching, keyword-not-product, explicit
  choices, wrong/variable record shapes, unit guards, serving guards,
  configuration, invalid codes, explicit connectivity failures, key safety and
  the durable cache (including simulated reload and write failure), plus the
  four official UPC-A expansions, negative UPC-E check digits, undeclared
  eight-digit rejection, the preserved legacy refusal, and exact/padded EAN-8
  provider matching.
- `npx tsc --noEmit -p tsconfig.json` — pass.
- Live smoke test with the public `DEMO_KEY`: `GET /health` → configured true;
  `GET /barcode?code=021130163502` → exact match with the FDC record and
  `vitaminD` correctly absent (source reports only 324 IU); an invalid code →
  400. The key was not present in any response or log line.

No key value, secret file or vault was inspected; only the public `DEMO_KEY`
was used for verification.
