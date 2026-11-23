# Bloom · food lookup and barcode contracts (backend scaffold)

**Status:** scaffold. Typed contracts, a pure GTIN implementation and a
server-only provider adapter. **No live provider request has ever been made**
from this repository (no USDA data.gov key is registered), no camera UI
exists, no barcode scanner is designed, and nothing here is proven against a
live API.

**Date prepared:** 2026-11-16.
**Applies to:** this repository at its current commit.
**Companions:** [`food-data-and-barcodes.md`](food-data-and-barcodes.md) (the
data-source and barcode reference) · [`setup-sources.json`](setup-sources.json)
(sources SET1–SET28) · [`SETUP.md`](SETUP.md) (the owner setup path) ·
[`meal-reminder-contracts.md`](meal-reminder-contracts.md) (the reminder
counterpart) · [`../research/…`](../research/meal-reminders-and-supplement-timing.md).

---

## 1. What exists, and what does not

| Thing | Where | State |
| --- | --- | --- |
| GTIN parsing, check digit, normalisation, UPC-E refusal | `backend/food-data/gtin.ts` | Written, unit-tested |
| Provider / lookup / cache contracts | `backend/food-data/lookup.ts` | Written |
| Local catalogue provider + server-only USDA adapter | `backend/food-data/providers.ts` | Written, **unverified against the live API** |
| Barcode lookup orchestration | `backend/food-data/resolver.ts` | Written, unit-tested |
| Unit tests | `tests/backend/food-contracts.test.ts` | Executed — 34 tests, 0 failures |

### Does not exist

- No camera or scanner code, no barcode UI, no barcode decoding dependency.
- No Open Food Facts provider (its licence and attribution questions are
  undecided — `food-data-and-barcodes.md` §3c).
- No USDA API key, no call to `api.nal.usda.gov`, no catalogue ingestion.
- No route, no Edge Function, no hosting. These modules are **types and pure
  logic**, not a server API.

---

## 2. The identity model

A barcode is an **identifier**. It carries no nutrient data. Every statement
in the app that ties a barcode to nutrients carries the provenance of the
**record** that was found, never of the barcode.

### 2.1 Codes are strings

Leading zeros are part of the identifier. A numeric column or a JSON number
would silently lose them.

```ts
normalizeBarcodeDigits(" 0770 340-85228 ") -> { ok: true, digits: "077034085228" }
```

Whitespace and dashes are stripped; every digit is preserved. Non-digit input
is rejected (`non_digit_characters`); an empty code is rejected (`empty`).

### 2.2 The canonical form is GTIN-14; the original is preserved separately

```ts
interface CanonicalGtin {
  ok: true;
  scanned: string;          // the original, preserved
  declaredFormat?: BarcodeFormat;
  format: BarcodeFormat;    // the resolved format
  length: number;
  checkDigitValid: boolean;
  expectedCheckDigit?: number;
  canonicalGtin14: string;  // THE canonical identity
  providerAliases: string[];// forms a provider may index the same item under
  matchStrategy: "canonical_gtin14" | "raw_string_only";
  notes: string[];
}
```

- `canonicalGtin14` is the GS1 uniform 14-digit representation: **six** zeros
  for a GTIN-8, **two** for a GTIN-12, **one** for a GTIN-13
  (`food-data-and-barcodes.md` §4c, sources SET20/SET21).
- `scanned` and `format` are stored alongside it and are never overwritten.
- `providerAliases` holds the forms a provider may index under. A 13-digit
  alias exists **only** for a UPC-12 input (the one cross-length equivalence
  GS1 defines for consumer codes). A GTIN-14 input gets **no** 12/13-digit
  alias: a case-level code is a different trade item from its unit code.

### 2.3 Format labelling

| Digits | Format | Note |
| --- | --- | --- |
| 8 | `ean8` **or** `upc_e` | **Ambiguous.** Not resolvable from the digits alone. |
| 12 | `upc12` | UPC-A |
| 13 | `ean13` | EAN-13 |
| 14 | `gtin14` | GTIN-14 (case-level when the indicator digit is non-zero) |

An 8-digit code is **not** silently treated as EAN-8. Either the caller
declares the format (`{ format: "ean8" }` / `{ format: "upc_e" }`) or the
lookup returns `ambiguous_format` and asks. The API summary of an 8-digit
EAN-8 is never guessed.

### 2.4 The check digit

Modulo-10, weights alternating 3/1 from the right. A code that fails the check
digit is **not looked up at all** — no provider request is made. The reason
recorded is "this code will not be looked up", not "your product is fake":
some producers issue codes that are not properly constructed.

### 2.5 UPC-E is NOT expanded

`expandUpcE()` **refuses** by default:

```
{ ok: false, reason: "upc_e_expansion_unverified", rawUpcE: "04252614" }
```

The GS1 UPC-E expansion table was not verifiable from a primary source in the
docs writer's session (source SET26 is flagged "not verified"), and
`food-data-and-barcodes.md` §4c says the app must not attempt the expansion
until that rule is confirmed from a primary GS1 source. **No expansion table is
embedded in this repository**, because a wrong table would produce a wrong
UPC-A and a wrong nutrient claim.

A verified table can be injected, and every expansion is then validated with
the modulo-10 check digit, so a mis-transcribed table is rejected rather than
silently accepted:

```ts
expandUpcE("04252610", { sourceReference: "<primary GS1 source>", expand: (code) => "<12-digit UPC-A>" });
// the table must return the FULL 12-digit UPC-A, check digit included;
// if the check digit does not validate, the expansion is refused
```

Until such a table exists, a UPC-E scan can only be matched by **literal
string** (`matchStrategy: "raw_string_only"`), never by canonical GTIN.

---

## 3. The provider contract

```ts
interface FoodLookupProvider {
  readonly id: ProviderId;                 // "local_catalogue" | "usda_fdc_branded" | "open_food_facts"
  readonly kind: ProviderKind;              // "local_catalogue" | "remote_api"
  readonly supportsBarcodeLookup: boolean; // a keyword-only provider says false
  lookupByBarcode(request: BarcodeLookupRequest): Promise<ProviderBarcodeResult>;
  searchByText(request: TextSearchRequest): Promise<ProviderProductRecord[]>;
}
```

### 3.1 The USDA FoodData Central barcode shape — corrected

**The current FDC API has no barcode request parameter.** Verified against the
published OpenAPI specification (`https://fdc.nal.usda.gov/api-spec/fdc_api.html`):

- `gtinUpc` exists **only in the result schemas** (`AbridgedFoodItem`,
  `BrandedFoodItem`, …), described as *"GTIN or UPC code identifying the food.
  Only applies to Branded Foods."*
- The request schemas `FoodSearchCriteria` and `FoodListCriteria` have **no**
  `gtinUpc` field.
- The GET query-parameter inventory of `/v1/foods/search` is `query`, `dataType`,
  `pageSize`, `pageNumber`, `sortBy`, `sortOrder`, `brandOwner`. The inventory
  of `/v1/foods/list` is `dataType`, `pageSize`, `pageNumber`, `sortBy`,
  `sortOrder`. **Neither has `gtinUpc`, and `/v1/foods/list` has no `query`
  either.**

Therefore a barcode lookup against USDA is:

1. a documented **keyword search** (`GET /v1/foods/search?query=<digits>`)
   **scoped to the `Branded` data type** (`dataType=Branded`), and
2. an **exact canonical GTIN-14 comparison** of the `gtinUpc` values returned
   in the results.

**A keyword hit is not a barcode match.** The first search hit is never
assumed to be the product. A search that returns keyword hits with no exact
GTIN match is reported as **not found**, with the non-matching hits kept
separately so the UI can say "we found these, none of them matched".

The adapter also:

- reads the key from `USDA_API_KEY` **server-side only**, never logs it, and
  redacts `api_key` from any error message;
- honours the documented rate-limit headers (`X-RateLimit-Limit`,
  `X-RateLimit-Remaining`) and reports HTTP 429 as a **retryable** error;
- refuses to make a request for a code that fails the check digit;
- **does not attach nutrient values unless a verified nutrient-number mapping
  is supplied** (see §6).

> The earlier note in `food-data-and-barcodes.md` §2e that `gtinUpc` is
> "accepted as a search parameter" does **not** hold for the current
> specification and should be corrected by the docs writer. This contract
> follows the specification.

### 3.2 Providers in this repository

| Provider | `supportsBarcodeLookup` | State |
| --- | --- | --- |
| `LocalCatalogueProvider` | true | Real. An in-memory provider over records the caller supplies. |
| `UsdaFdcBrandedProvider` | true | Real code, **unverified against the live API**. Server-only. |
| `OpenFoodFactsProvider` | **false** | Deliberate stub. It refuses, with the reason. |

---

## 4. The lookup outcomes

```ts
type BarcodeLookupOutcome =
  | { status: "match"; candidate: ProductCandidate; matchedBy: "exact_gtin14" | "raw_string"; provider: ProviderId; warnings?: string[] }
  | { status: "multiple_matches"; candidates: ProductCandidate[]; requiresUserChoice: true; … }
  | { status: "not_found"; searchedProviders: ProviderId[]; nonMatchingCandidates: ProductCandidate[]; … }
  | { status: "invalid_code"; reason: "empty" | "non_digit_characters" | "unsupported_length" | "check_digit_invalid"; message: string }
  | { status: "ambiguous_format"; message: string; interpretations: Array<"ean8" | "upc_e"> }
  | { status: "provider_error"; provider: ProviderId; message: string; retryable: boolean };
```

Rules the pipeline enforces:

- An invalid code never reaches a provider.
- **Several matching records → `multiple_matches`.** The UI must ask; it must
  never auto-pick. A wrong pick is a wrong nutrient claim.
- **No matching record → `not_found`** — a normal outcome, routed to the
  existing custom-food path where every blank field stays unknown.
- **A provider failure → `provider_error`**, which is *not* `not_found`. If
  every provider failed, the answer is a provider error, never "we could not
  find it".
- Keyword hits that do not match the barcode exactly are never presented as
  the product.

### The candidate shape

```ts
interface ProductCandidate {
  id: string;                       // "<provider>:<externalId>"
  name: string;
  brandOwner?: string;
  qualifier?: string;
  per100g: Partial<Record<NutrientId, number | null>>;   // null = UNKNOWN
  servings: Array<{ label: string; grams: number | null }>;
  packageGrams?: number | null;
  provenance: {
    provider: ProviderId;
    externalId: string;
    canonicalGtin14?: string;
    providerGtinUpc?: string;
    sourceLabel: string;
    sourceUrl?: string;
    retrievedAt: string;
    dataset?: string;
  };
  communityContributed?: boolean;
}
```

**Missing is not zero.** `null` means the source does not report that
nutrient; `0` means the source reported zero. An absent key means the
nutrient was never evaluated. The schema's `food_nutrients.amount_per_100g`
has the same rule.

A serving whose source declares no gram weight is `grams: null` — the app
asks the user, it does not infer a weight.

---

## 5. The cache contract

```ts
interface FoodLookupCache {
  get(key: string): Promise<FoodLookupCacheEntry | null>;
  set(entry: FoodLookupCacheEntry): Promise<void>;
}
```

The cache key is the **canonical GTIN-14 plus the resolved format**
(`barcode:<canonicalGtin14>:<format>`), so the same product resolves to the
same entry regardless of how it was scanned. `InMemoryFoodLookupCache` is
provided with a TTL and an injectable clock. A durable cache is **not**
implemented; that needs the server, not this contract.

---

## 6. What a live implementation still needs (software, not keys)

1. **A verified FDC nutrient-number → Bloom nutrient-id mapping.** The
   adapter ships with an **empty** mapping and `nutrientBasis: "unknown"`, so
   a candidate's nutrients are all **unknown** until someone confirms the
   mapping against the FDC data dictionary. This is deliberate: guessing a
   nutrient number attaches the wrong nutrient to a product.
2. **A confirmed per-100 g basis** for the nutrient amounts in the search
   response. The adapter does not assert a basis it has not confirmed.
3. **A verified GS1 UPC-E expansion table**, transcribed from a primary GS1
   source, for UPC-E scans to resolve to a UPC-A.
4. **A durable cache** (the `food_import_staging` table is the staging area
   the docs writer describes for raw payloads).
5. **A serving/portion model for branded records**: package weight versus
   household serving, kept as separate objects with their grams together.
6. **The catalogue-write question** for scanned products: `foods.source` is
   constrained to `('usda','label')`, and an Open Food Facts provenance would
   need a migration and a type change. Until that decision, lookups resolve
   at lookup time and never enter the published catalogue.

---

## 7. Verification status

| Check | Status |
| --- | --- |
| `npx vitest run tests/backend/food-contracts.test.ts` | **EXECUTED** — 34 tests, 0 failures |
| `npx tsc --noEmit --strict …` over the food-data modules and the test file | **EXECUTED** — exit 0 |
| `npm test` (whole suite) | **EXECUTED** — 229 tests, 14 files, 0 failures, exit 0 |
| A live USDA FoodData Central request | **NEVER MADE** — no key |
| A live Open Food Facts request | **NEVER MADE** |
| A barcode scanned from a camera | **NOT IMPLEMENTED** — no scanner, no UI, no decoder |

**Every payload in the tests is a test fixture.** The two `gtinUpc` values used
are the examples published in the FDC OpenAPI specification; the product names
are explicitly marked `TEST FIXTURE`. No production food record was invented,
and no nutrition value was invented: the fixtures carry `null` for a nutrient
the source does not report, exactly as the real contract requires.

---

## 8. What this file does NOT claim

- No hosted API, no route, no Edge Function.
- No key, no account, no provider activation.
- No camera, no scanner, no barcode ingestion.
- No verified nutrient values from any provider.
- No production readiness, and no licence determination.
