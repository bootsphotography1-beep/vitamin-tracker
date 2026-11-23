# Food data sources and barcode mechanics (reference for a future builder)

**Status:** Reference document. Nothing here is implemented, imported, scheduled or enabled. No
USDA key is registered, no Open Food Facts account exists, no barcode UI is designed, and no
camera code is written.
**Date prepared:** 2026-11-16.
**Applies to:** this repository (`/Users/fin/.t3/projects/vitamin-tracker`) at its current commit.
**Companion documents:** [`SETUP.md`](SETUP.md) (owner setup path) ·
[`architecture.md`](architecture.md) · [`contracts.md`](contracts.md) ·
[`threat-model.md`](threat-model.md) · [`works-vs-placeholders.md`](works-vs-placeholders.md) ·
[`phase-plan.md`](phase-plan.md) · [`../nutrition-sources.md`](../nutrition-sources.md) (existing
provenance record for the 28 verified foods) ·
[`../research/nutrition-recommendations.md`](../research/nutrition-recommendations.md) (prior
launch policy — not repeated here).
**Source list:** [`setup-sources.json`](setup-sources.json) (IDs `SET1`–`SET28`, all accessed
2026-11-16).

---

## 1. What Bloom actually needs from a food-data source

Bloom is a **vitamin-first** nutrition diary. Before comparing sources, state what the app
needs, because that is what decides which source wins.

### 1a. The nutrient set the app already models

`supabase/seed.sql` and `src/data/nutrients.ts` carry exactly ten nutrient ids:

| id | Label | Unit | FDA general Daily Value |
| --- | --- | --- | --- |
| `energy` | Energy | kcal | none (context only) |
| `protein` | Protein | g | 50 g |
| `fiber` | Fiber | g | 28 g |
| `calcium` | Calcium | mg | 1300 mg |
| `iron` | Iron | mg | 18 mg |
| `magnesium` | Magnesium | mg | 420 mg |
| `vitaminC` | Vitamin C | mg | 90 mg |
| `vitaminD` | Vitamin D | mcg | 20 mcg |
| `vitaminB12` | Vitamin B12 | mcg | 2.4 mcg |
| `folateDfe` | Folate | mcg DFE | 400 mcg DFE |

The Daily Values are a **general reference** (FDA, adults and children ≥ 4 years), not a
personal target — see [`../research/nutrition-recommendations.md`](../research/nutrition-recommendations.md)
and [`recommendation-contract.md`](recommendation-contract.md). A source that cannot supply
**per-100 g values for these nutrient ids**, and **household servings**, is not a useful
catalogue source for Bloom.

### 1b. The data shape the schema requires

From `supabase/migrations/202611150002_core_schema.sql`:

- `foods.food_nutrients.amount_per_100g` is **nullable on purpose**: NULL means missing or
  unknown, `0` means the source reported zero. The column comment says so explicitly, the
  pgTAP suite asserts it, and the frontend keeps the same semantics in
  `src/lib/nutrition.ts` (`scaleFood` returns `null` for a missing value and never
  substitutes 0).
- `foods.source` is constrained to `('usda','label')` — a catalogue row is either from USDA or
  a user label.
- `food_catalogue_versions` is a **versioned** table with `status` in
  `('draft','curated','published','retired')`. A catalogue version is published, never
  mutated in place.
- `diary_entries.per_100g_snapshot` is an **immutable snapshot** taken at log time, so a
  catalogue update never rewrites history.
- `food_import_staging` exists for raw payloads awaiting validation.

**Consequence for any new source:** values arrive per 100 g, missing nutrients stay NULL, and
a source that reports a nutrient "not declared" must be ingested as unknown — never as 0.

---

## 2. USDA FoodData Central — the primary source

### 2a. Data types (verified)

The FoodData Central data-type documentation (SET15) lists these types:

| Data type | What it is (paraphrased) |
| --- | --- |
| **Foundation Foods** | Data and metadata on individual samples of commodity-derived, minimally processed foods, with insight into variability |
| **SR Legacy** | Historic data on food components including nutrients derived from analyses, calculations and published literature (the April 2018 release is the one this repository already ingested) |
| **Branded Foods** | Data from labels of national and international branded foods, collected by a public-private partnership |
| Survey Foods (FNDDS) | Data on nutrients and portion weights for foods and beverages reported in What We Eat in America / NHANES |
| Experimental Foods | Data published in peer-reviewed journals with USDA collaboration |

The API exposes four endpoint families (SET13): `/food/{fdcId}` (one food's details),
`/foods` (multiple foods by FDC ID), `/foods/list` (a paged, "abridged" list) and
`/foods/search` (search by criteria). A `data.gov` API key must be included on every
request.

### 2b. Recommended MVP data path for US adults — and why

**Order of work:**

1. **SR Legacy first — it is already half-done.** The repository already ingested 28
   SR Legacy foods with household servings, an FDC id per food, and the full ten-nutrient
   set (`docs/nutrition-sources.md`, `supabase/seed.sql`, `src/data/foods.ts`). SR Legacy is
   the data type that reliably carries micronutrients such as vitamin D, vitamin B12 and
   folate DFE for whole foods, and it carries household servings, which is exactly what
   `food_servings` needs. Extending SR Legacy is the cheapest path to a larger catalogue
   with the same data shape.
2. **Foundation Foods second — breadth for minimally processed foods.** Foundation Foods
   covers commodity-derived, minimally processed foods with richer metadata and modern
   release cycles. It is the natural next data type for a vitamin-first catalogue of whole
   foods. Its values are analytically derived, which matches the provenance style already
   used here.
3. **Branded Foods third, and only where a barcode exists.** Branded data comes from labels
   collected through a public-private partnership. A branded record is the only USDA path to
   a **specific packaged product** and the only one carrying a `gtinUpc` (see §2e). But it
   is also the least complete for vitamins: label-submitted nutrient panels vary in which
   nutrients are declared and in how the values were derived.

**Why not a branded-first MVP:** a vitamin diary needs reliable micronutrient values for
whole foods; branded label data is neither uniform nor complete, and the schema's NULL rule
means every missing vitamin would become an unknown in the day's coverage. That would
degrade the core product loop — "this food contributes X" — for the exact products a user is
most likely to scan.

### 2c. Coverage honesty — what each type actually gives you

| Source / data type | Micronutrient (vitamin/mineral) coverage | Portion data | Provenance | Bloom's use |
| --- | --- | --- | --- | --- |
| SR Legacy (already ingested) | Strong for whole foods; the ten-nutrient set is populated per food where the source reports it | Household servings + `100 g` | Analyst/compiled, published literature | Primary catalogue source |
| Foundation Foods | Strong for minimally processed commodity foods | Servings per the source's own portion documentation | Analytically derived, USDA | Catalogue extension |
| Branded Foods | **Inconsistent** — the label may declare only some vitamins/minerals; other values are absent, not zero | Package weight and, where declared, a household serving | Label-submitted, partnership-collected | Barcode-only fallback |
| Survey Foods (FNDDS) | Good coverage with survey portions | Survey portion weights | NHANES/WWEIA survey collection | Not needed for the MVP |
| Open Food Facts (optional) | **Community-contributed and inconsistent**; a product may carry a full panel, a partial one or none | Per-serving and per-100 g where known | User submissions, no quality guarantee | Optional barcode fallback only, with attribution and licence review |

**The rule this table exists to enforce:** a barcode identifies a product; it does not
supply vitamins. A branded record that lists vitamin D but no vitamin B12 has an **unknown**
B12 value, not a zero B12 value. Bloom's copy must never present an unknown as a zero, and
must never imply that a scanned product contributed a complete vitamin profile.

### 2d. Key handling, rate limits and licensing (verified)

- **Key signup.** The API guide (SET13) states that anyone may use the API but a data.gov API
  key must be incorporated into each request, and that the key holder is responsible for
  keeping the key out of public places — keys discovered in code repositories are
  deactivated. The signup page itself is a form (SET14).
- **Rate limits.** The documented default is 1,000 requests per hour per IP address;
  exceeding it returns HTTP 429 and temporarily blocks the key for an hour. Every response
  carries `X-RateLimit-Limit` and `X-RateLimit-Remaining`. The documentation's `DEMO_KEY`
  is limited to 30 requests per hour and 50 per day, for exploration only. A higher request
  rate can be requested from FoodData Central (SET13).
- **Licensing.** FoodData Central data are in the public domain under CC0 1.0; no permission
  is needed for their use, and USDA asks that users list FoodData Central as the data
  source. The guide publishes a suggested citation (SET13). Bloom should attribute USDA
  FoodData Central wherever a food's source is shown — the app already links each food's
  detail page via `sourceUrl` in `src/lib/format.ts`.
- **Server-side only.** The key goes in `USDA_API_KEY` (server-side ingestion only, matching
  the comment already in `.env.example`) and never in a `VITE_*` variable. See
  [`SETUP.md`](SETUP.md) §2 and §7.
- **Cost.** No paid USDA dataset or paid tier is assumed here. The data this repository
  uses is the public-domain download; no price is quoted because no official price page was
  verified in this session. Do not state a price in user-facing or developer-facing copy
  without checking the official page that day.

### 2e. `gtinUpc` — a **result** field, not a request parameter

From the official OpenAPI specification (SET16), the `gtinUpc` field is described as a
GTIN or UPC code identifying the food, and it applies **only to Branded Foods**; the
`ndbNumber` field is the Foundation/SR Legacy equivalent.

**Correction (2026-11-16).** `gtinUpc` exists **only in the result schemas**
(`AbridgedFoodItem`, `BrandedFoodItem`, …). It is **not** a search or list request
parameter: the request schemas `FoodSearchCriteria` and `FoodListCriteria` have no such
field, and the GET query-parameter inventories of `/v1/foods/search` (`query`, `dataType`,
`pageSize`, `pageNumber`, `sortBy`, `sortOrder`, `brandOwner`) and of `/v1/foods/list`
(`dataType`, `pageSize`, `pageNumber`, `sortBy`, `sortOrder`) do not list it either.
An earlier version of this section said `gtinUpc` "appears both as a search parameter … and
as a field on a Branded food record". That was wrong and is withdrawn.

Practical consequences:

- A barcode lookup against USDA is a **Branded-foods** operation. It will not find a
  generic "rolled oats" record — SR Legacy and Foundation records have no `gtinUpc`.
- **The correct lookup is a documented search scoped to Branded, followed by an exact
  comparison.** The request carries exactly four parameters — `api_key`, `query` (the
  scanned digits), `dataType=Branded` and `pageSize` — and the match is an **exact canonical
  GTIN-14 comparison** of the `gtinUpc` values on the returned records. That is what
  `backend/food-data/providers.ts` implements and what
  [`food-lookup-contracts.md`](food-lookup-contracts.md) §3.1 specifies.
- **A keyword hit is not a barcode match.** The first text hit is never assumed to be the
  product. A search that returns keyword hits with no exact GTIN match is reported as
  **not found**, with the non-matching hits kept separately so the UI can say "we found
  these, none of them matched". Several exact matches are a separate outcome that the user
  resolves — never an auto-pick. "Not found" and "several candidates" are both normal
  results, not errors.

---

## 3. Open Food Facts — optional barcode fallback only

**Recommendation: treat Open Food Facts as an optional second-tier fallback, and only after
(a) the USDA Branded lookup misses, and (b) a licence/attribution review is done.** The
justification for keeping it optional rather than primary is in the official documentation
itself: the data is contributed voluntarily by users, and the project states there are no
assurances that the data is accurate, complete or reliable (SET17).

### 3a. API shape (verified, including one live read)

- Current API version is **v3** (the documentation's latest listed sub-version is v3.6);
  **v2 is marked deprecated** and kept only for backward compatibility, and the docs
  recommend v3 for new integrations (SET17). Structured search is v2-only; v3 has no
  structured-search endpoint (SET17).
- Read a product by barcode (SET19 documents the shape for v2; the same path exists in v3,
  and a live staging read on 2026-11-16 confirmed it):

  ```bash
  curl -A "AppName/Version (contact@example.com)" \
       "https://world.openfoodfacts.net/api/v3/product/3017620422003.json?fields=code,status,product_name,brands,quantity,serving_size,ingredients_text,nutriments"
  ```

  The response envelope contains `code`, `status`, `result`, `errors`, `warnings` and
  `product`. A known product returned `status: success` with a `nutriments` object carrying
  `_value` / `_100g` / `_unit` variants per nutrient (SET25).
- A barcode that is not in the database returned **HTTP 404** with structured errors
  (`invalid_code` for a malformed code, and a product-not-found error for an unknown but
  well-formed code) (SET25). Treat "not found" as a normal outcome, not an error state, and
  route the user to the existing custom-food path (`custom_foods`, `food_source = 'label'`).
- Test against the staging deployment (`world.openfoodfacts.net`, HTTP basic auth
  `off`/`off`) while developing; the documentation asks that production data is protected
  from test traffic (SET17).

### 3b. Rate limits and etiquette (verified)

- 15 requests/minute/IP for product read requests; 10 requests/minute/IP for search
  requests, and the docs explicitly warn against using search for a search-as-you-type
  feature (SET17).
- Global rate limits exist irrespective of IP; exceeding them returns HTTP 503 (SET17).
- Exceeding the per-IP limits can result in an IP ban (SET17).
- Requests must always carry a custom `User-Agent` identifying the application, in the
  form `AppName/Version (ContactEmail)`, to avoid being treated as a bot (SET17).
- Bulk needs (hundreds of products) should use the published CSV/JSONL exports instead of
  the API (SET17).

**Design consequence:** any Open Food Facts call must be proxied through Bloom's server so
that (a) the rate limit is per-server-IP rather than per-user-device, (b) the User-Agent is
ours, and (c) caching and backoff are in one place. See
[`SETUP.md`](SETUP.md) §7.

### 3c. Licence — considerations, not legal advice

From the Open Food Facts documentation (SET17), the licensing position stated by the project
is:

- The **database** is available under the **Open Database License (ODbL)**.
- The **individual contents** of the database are available under the **Database Contents
  License (DBCL)**.
- **Product images** are under **CC BY-SA 3.0**, and may contain third-party rights.
- The project asks users to read its terms of use and to fill in an API usage form so it can
  understand real-world usage.

What this means for Bloom, stated as **considerations to raise with whoever owns the licence
decision** — this document makes no licence determination and is not legal advice:

1. **Attribution.** If Bloom displays Open Food Facts data, the source should be named. This
   is a product-copy decision (a "Source: Open Food Facts" line), not a technical detail.
2. **Share-alike.** ODbL and DBCL are share-alike licences; the practical question is
   whether and how Bloom's use of the data triggers an obligation to release derived data
   under the same terms. **That question is not answered here.**
3. **Images.** If Bloom ever shows product photographs, the CC BY-SA 3.0 terms and possible
   third-party rights in those images apply. The safest MVP position is to show no product
   images at all — Bloom needs nutrient values and serving sizes, not packaging photos.
4. **Preferred alternative.** Because USDA Branded Foods is public domain (CC0) and needs no
   attribution beyond a source line, using USDA first keeps the licence surface small. Open
   Food Facts is worth keeping only for the gap cases USDA cannot cover.

No legal review has been obtained. Before shipping an Open Food Facts-backed feature, the
owner should get the attribution and share-alike questions answered by counsel.

---

## 4. Barcode mechanics

### 4a. A barcode is an identifier, not nutrition

A barcode (EAN/UPC/GTIN) identifies a **trade item**. It carries no nutrient data at all.
Looking one up can return a product record that *contains* nutrient data, but the barcode
itself is only a key. Every statement in the app that ties a barcode to nutrients must be
carrying the provenance of the *record* that was found, never the barcode.

### 4b. The GTIN family

GS1 material (SET20, SET21) and the GTIN reference article (SET22) describe the family this
way:

- A GTIN is built from a **GS1 Company Prefix**, a **variable-length item reference** and a
  **trailing check digit**. The GTIN-14 form adds an **indicator digit** at the front.
- Lengths used in retail: **GTIN-8** (EAN-8), **GTIN-12** (UPC-A), **GTIN-13** (EAN-13) and
  **GTIN-14** (case/pallet level, not consumer-facing). GTIN-8s are encoded in EAN-8,
  GTIN-12s in UPC-A, GTIN-13s in EAN-13 (SET22).
- The GS1 GTIN executive summary (SET21, a 2015 GS1 document) shows the uniform 14-digit
  representation and the rule that for applications requiring a uniform 14-digit format,
  "leading zeroes need to be added": six zeros for GTIN-8, two for GTIN-12, one for GTIN-13.
- The GS1 EDI-XML technical guide (SET20) states the same operational rule: "GS1 recommends
  that GTIN is always stored as a 14-digit number in the data bases", and that shorter
  formats must be filled with leading zeroes up to 14 characters (GTIN-13 → `0` + 13 digits;
  UPC-A → `00` + 12; GTIN-8 → six zeroes + 8).

### 4c. Storage rules for Bloom

1. **Store barcodes as strings, always.** A 13-digit EAN-13 such as `0034000470693` has a
   leading zero; a numeric column or a JSON number would silently lose it and the identifier
   would no longer match the database. (An earlier version of this item called that example
   "UPC-A"; it is 13 digits, so it is an EAN-13 — a UPC-A is 12 digits.) The schema's `text`
   columns (`foods.external_id`) are correct for this.
2. **Keep the scanned form alongside the canonical form.** A scanner may hand back 8, 12, 13
   or 14 digits for the same product. Record what was scanned, the format that was declared
   for it, and the canonical identity — and never overwrite one with another.
3. **The canonical form is GTIN-14 (decided).** The canonical identity of a trade item is
   its **GS1 uniform 14-digit form**: six leading zeroes for a GTIN-8, two for a GTIN-12,
   one for a GTIN-13 (SET20, SET21). The **original input and its declared format are
   preserved separately** and are never replaced by the canonical form. The earlier proposal
   in this document — a *13-digit* zero-padded lookup key — is **withdrawn**: it is not the
   canonical form, and adopting it would contradict both the GS1 storage rule and the
   implemented contract in `backend/food-data/gtin.ts`.
   - **Provider lookup aliases may be 12 or 13 digits.** A provider may index the same item
     under a shorter form, so both sides of a comparison are canonicalised before they are
     compared. A 13-digit alias exists **only** for a UPC-12 input (the one cross-length
     equivalence GS1 defines for consumer codes). A GTIN-14 (case-level) input gets **no**
     12/13-digit alias: a case-level code is a different trade item from its unit code and
     the two must **not** be collapsed into each other.
   - **An 8-digit code is ambiguous, never a blind EAN-8.** Eight digits may be an EAN-8 or
     the printed UPC-E form, and the digits alone cannot say which. Either the caller
     declares the format, or the lookup reports the code as ambiguous and asks. It is never
     silently treated as EAN-8.
4. **Check digits.** The trailing digit is a modulo-10 check digit (SET22); the Open Food
   Facts scanning guidance advises calculating it to know whether a scanned code is valid
   (SET19). A code that fails the check digit is **invalid** — reject it before any network
   call. A note from that same guidance is worth keeping in mind: some producers issue codes
   that are not properly constructed, so "invalid" should mean "we will not look this up",
   not "your product is fake".
5. **UPC-E.** UPC-E is an 8-digit encoded form (7 digits plus a check digit) of a
   UPC-A/GTIN-12; the GTIN reference article (SET22) states that GS1's encoding and decoding
   rules use the entire GTIN-12 and that the whole GTIN-12 is what should be delivered when
   scanned. The readable primary GS1 UPC-E expansion table was **not** retrievable in this
   session (see [`SETUP.md`](SETUP.md) §12 and `SET26`), so the exact expansion rule is
   **unverified here**. **UPC-E expansion is therefore deliberately NOT implemented.**
   `backend/food-data/gtin.ts` refuses to expand a UPC-E code by default, and only expands
   when a table transcribed from a primary GS1 source is supplied explicitly — and every
   expansion is then re-validated with the modulo-10 check digit, so a mis-transcribed table
   is rejected instead of silently producing a wrong UPC-A. Until such a table exists, a
   UPC-E code can only be matched by **literal string**, never by canonical GTIN-14. A UPC-E
   code must also be **declared** as such (see item 3); eight digits are never assumed to
   be EAN-8.

### 4d. Lookup outcomes — all of them are normal

A barcode lookup has more outcomes than "found" and "not found". Each needs a defined,
honest product behaviour (decisions for the owner; nothing is implemented):

| Situation | What it means | Suggested behaviour |
| --- | --- | --- |
| Malformed code (wrong length, non-digits) | Not a barcode | Reject at input; do not call any service |
| Fails the check digit | Not a valid trade-item code | Reject at input; do not call any service |
| Valid code, no match in any source | The product is not in the databases | Offer the existing **custom food** path (`custom_foods`, `source = 'label'`), where the user enters the label values and every blank field stays unknown |
| Match in USDA Branded | A product record exists | Show it **with its provenance** (USDA FoodData Central, Branded Foods, FDC id, retrieval date) |
| Match in Open Food Facts only | A community record exists | Show it **with its provenance and attribution**, subject to the licence decision in §3c |
| Several candidate records for one code | e.g. a Branded record and an OFF record for the same product, or several package sizes | Let the user pick, showing the distinguishing fields (brand, size, source). **Never silently pick one** — a wrong pick is a wrong nutrient claim |
| Record found but the vitamin is absent | The source does not report that nutrient | The vitamin is **unknown** (`null`). Do not display 0 and do not include it in the day's coverage as a known zero |
| Record found with a serving but no grams | The source's household serving has no gram weight | Ask the user for grams, or use `100 g` if the source provides per-100 g values |

### 4e. Duplicate keys and the same GTIN across sources

- The same GTIN can legitimately appear in **more than one source** (USDA Branded and Open
  Food Facts) and, in a single source, in **more than one record** (different package sizes,
  or a re-submitted record).
- The schema already handles the in-catalogue case: `foods` is unique on
  `(catalogue_version_id, external_id)`, and `food_catalogue_versions` keeps versions
  separate, so the same `external_id` can exist in two catalogue versions without a
  conflict.
- The `foods.source` column is constrained to `('usda','label')`. If an Open Food Facts
  record is ever ingested as a catalogue row, that constraint (and the frontend type in
  `src/data/foodTypes.ts`) has to change — **a migration and a type change, both outside
  this document's scope**. Until then, an OFF-sourced record has no lawful home in the
  catalogue table, and the honest interim is to keep OFF lookups **out of the catalogue**
  entirely and resolve them at lookup time.
- `diary_entries` snapshots `food_name`, `food_source`, `fdc_id`, `catalogue_version` and
  `per_100g_snapshot` at log time, so a later source conflict does not rewrite what was
  logged. That is the behaviour to preserve.

### 4f. Per-100 g versus per-serving, and household-serving gaps

- The schema stores **per-100 g** values plus a list of **servings** (label + grams). The
  frontend scales linearly (`src/lib/nutrition.ts` `scaleFood`) and never fills gaps.
- Branded records often give a **package weight** and sometimes a household serving with no
  gram weight. When only a package weight exists, the portion must come from the user
  (grams or servings); it is not inferred.
- "Serving" is not one thing. A label serving (1 cup, 30 g) and a catalogue serving are
  different objects; blending them produces a wrong number. Keep the label and its grams
  together.
- Rounding: the frontend rounds to 2 decimals at scale time. A nutrient value that rounds
  to `0.0` at a tiny portion is still a **known** value; a nutrient that was never reported
  is **unknown**. These must not collapse into each other.

### 4g. Provenance, versioning, caching and refresh

- **Every ingested record carries its origin.** `foods.external_id`, `fdc_id`, `source` and
  the catalogue version are the provenance fields the schema already provides; the
  `food_import_staging` table is where a raw payload lands before validation.
- **Catalogue versions are immutable once published.** `status` moves
  `draft → curated → published → retired`. A new USDA release is a **new version row**, not
  an edit of the old one, and `diary_entries.catalogue_version` keeps history attributable.
- **Caching / refresh strategy for a future builder (proposed, not implemented):**
  1. Look up in the **local published catalogue first** — free, fast, provenance-complete.
  2. On a miss, run the **documented Branded search server-side** (§2e: `api_key`, `query`,
     `dataType=Branded`, `pageSize`) and match an **exact canonical GTIN-14** against the
     `gtinUpc` values returned on the records — `gtinUpc` is a result field, never a request
     parameter. Then stage the raw payload into `food_import_staging`, validate, and publish
     a new catalogue version (or a curated addition to it) rather than writing straight into
     `foods`.
  3. Cache the raw upstream response with the upstream id and retrieval date, and honour the
     USDA `X-RateLimit-Remaining` header before making another call (SET13).
  4. Rate-limit and back off on 429; the API guide documents that exceeding the limit
     blocks the key for an hour (SET13).
  5. Re-verify cached records on a schedule (USDA publishes release histories) and record
     the upstream version in the catalogue version string.
- Nothing in this list is implemented; `phase-plan.md` puts the ingestion pipeline in Phase 3.

---

## 5. Camera scanning — future capability only

**Nothing in this section exists in the repository.** There is no camera code, no barcode
decoder dependency, no barcode UI, and **no barcode UI design is authorized in this phase**
— the primary is finalising the Figma handoff separately. This section explains the
mechanics a future builder will need so that the setup is not a surprise later.

### 5a. Web (browser) requirements

From the MDN `getUserMedia()` reference (SET23, page last modified 2025-11-30):

- **Secure context required.** The API is available only in secure contexts — an HTTPS page
  (or `localhost`). In an insecure context `navigator.mediaDevices` is `undefined`, and
  calling the method raises a `TypeError`. A page opened over plain HTTP from a LAN address
  therefore cannot use the camera even though `localhost` can.
- **Explicit user permission is always required** before the camera opens. If the user
  denies access the promise rejects with `NotAllowedError`; if no matching device exists it
  rejects with `NotFoundError`. The promise may also neither resolve nor reject if the user
  ignores the prompt — so the UI needs a timeout/cancel path, not an infinite spinner.
- **Permissions Policy** directives `camera` and `microphone` control access, including from
  an embedded frame.
- The browser must also indicate that the camera is in use.

Practical consequences for Bloom:

- Local development over `http://localhost:5173` works for camera access; testing from a
  phone on the LAN over `http://` does not.
- A real deployment needs HTTPS, which is the same requirement the reminder plan already
  records as a blocker for browser notifications.
- Camera support differs across browsers; a manual entry path is not optional (see 5c).

### 5b. Future iOS (Phase 6)

The native iOS app does not exist yet; native iOS is Phase 6 in [`phase-plan.md`](phase-plan.md).
For completeness, Apple's documentation (SET24) states that `NSCameraUsageDescription` is a
required Info.plist key when an app uses camera APIs, and describes it as "A message that
tells people why the app is requesting access to the device's camera." The key is available
from iOS 7.0 onwards. The exact wording of that message is a copy decision for the owner and
must not imply a capability the app does not have.

### 5c. Manual entry fallback

Manual barcode entry is a **requirement, not a nicety**: a damaged barcode, a denied
permission, an unsupported browser, a camera failure, or a code that is not in any database
all end in manual entry. The Open Food Facts scanning guidance makes the same point and
recommends always offering an "enter barcode manually" escape hatch (SET19). Bloom already
has the destination for that flow: the **custom food** screen
(`src/components/CustomFoodScreen.tsx`), where the user enters label values and every blank
field stays unknown.

### 5d. The decoding layer is an open decision

Reading a barcode from a camera stream needs a **barcode decoding library** (for example a
ZXing-family decoder, or the platform's own APIs on iOS). That is a dependency and a code
decision, deliberately not made here; `package.json` currently has no such dependency and
this document does not propose adding one.

Also still open for a future builder, and listed as questions rather than answers:
whether to scan in-browser at all versus handing a typed code to the server, how the
preview is framed, and what the offline behaviour is (scan → queued lookup → retry).

---

## 6. Quick reference — the rules that must not be broken

1. A barcode is an identifier. It never carries nutrient values by itself.
2. Store barcodes as strings. Leading zeros are part of the identifier.
3. Validate length and check digit locally before any network call.
4. A missing nutrient is **unknown** (`null`), never `0`. Bloom's coverage and copy must
   reflect that.
5. Show the source and the record's provenance with the value; do not present a community
   record as a USDA value.
6. Never let the USDA key or the `service_role` key reach the browser.
7. A catalogue version, once published, is immutable; a new upstream release is a new
   version.
8. Do not pick silently between several candidate records for one code.
9. Do not claim completeness: a scanned product's vitamin panel may be partial or absent.
10. Do not state a USDA price, a Supabase plan requirement, or a licence obligation in
    product copy without checking the official page on the day it is written.

---

## 7. Open questions for the owner

1. Do we ship Open Food Facts at all in the MVP? (Recommendation: no. Keep USDA Branded as
   the only barcode path until the licence/attribution questions are answered.)
2. **Decided — no longer open: GTIN-14 is canonical.** Per the binding v5 handoff and the
   implemented contract (`backend/food-data/gtin.ts`,
   [`food-lookup-contracts.md`](food-lookup-contracts.md) §2.2), the canonical identity is
   the GS1 uniform 14-digit form; the scanned string and its declared format are preserved
   separately; provider lookup aliases may be 12 or 13 digits. The earlier 13-digit
   lookup-key proposal is withdrawn (§4c item 3).
3. Is a barcode-scanned branded product allowed to enter the **published catalogue** (shared
   across users) or only the user's own **custom foods** (private)? This has schema
   consequences (`foods.source`, and who may write catalogue rows).
4. Which vitamin set does a scanned product need to report before Bloom will use it at all
   — or is partial data acceptable with honest "unknown" gaps?
5. Does the app ever show product images? (Recommendation: no — this keeps the CC BY-SA 3.0
   image question out of scope entirely.)
6. What is the copy when a scan finds nothing? (The custom-food path, with an honest
   "we don't know this product" message, and no suggestion that the product lacks
   nutrients.)
7. Do we want a future iOS barcode scanner to share the same lookup endpoint? (It should —
   but the native app does not exist yet, so this is a Phase 6 design note.)

---

## 8. Sources

Full records — URL, publisher, access date, retrieval status, what each source supports —
are in [`setup-sources.json`](setup-sources.json). All sources were accessed on
**2026-11-16**.

Two entries are flagged as **not verified**: the GS1 GTIN landing page (`SET26`), whose
content is JavaScript-rendered and could not be extracted, and the Open Food Facts wiki page
on barcode normalisation (`SET27`), which is behind an anti-bot challenge. The Open Food
Facts normalisation rules quoted in §4c come from the project's own API documentation
(`SET18`), not from the blocked wiki page. The exact GS1 UPC-E expansion table is therefore
listed as unverified in §4c.

This document makes no licence determination, no regulatory determination and no clinical
claim, and it is not legal advice.
