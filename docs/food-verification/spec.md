# Mike: verified shared custom foods (spec, phase 1)

Status: implementation plan for local-only phase 1. No remote changes are authorized. Dec 11, 2026 (CT).

## Goal

When a signed-in user saves a custom food, a server job checks it against USDA FoodData Central and then Open Food Facts. If identity and nutrition agree, a clean copy built only from source data is added to a shared table. Otherwise the food stays local. Quick macro foods and recipes are never sent.

## User flow and states

Save remains instant. The client queues eligible foods and sends them to the verification edge function. Statuses are `not_eligible`, `pending`, `verified`, `already_in_catalog`, `local_only`, and `error_retry`. A user's own food and diary entries are never rewritten; the shared copy uses source values.

## Data and privacy

`shared_foods` is public-read and contains source-derived product data only: source, source ID, optional GTIN, source name/brand, serving data, nutrients, license, and status. It has no owner, user, or client-entry columns. `custom_food_verifications` stores a private submitted snapshot readable only by its owner. Service-role-only settings, blocks, aggregate counters, quota checking, and publish functions control the pipeline. The snapshot is needed because current custom-food sync omits several nutrients and identifiers.

No user text or nutrition values are published. Provider requests contain only query terms or GTIN, never user ID, JWT, or client entry ID. No analytics events are added. Signed-out users are not sent; their eligible items can flush after sign-in. No search merge is included in this phase.

## Matching and verification

GTIN identity requires an exact canonical GTIN-14 match. Without GTIN, normalized name and brand must agree (if supplied), token similarity must be at least 0.8, and the best candidate must beat the runner-up by at least 0.1. Ambiguous matches are rejected. USDA is preferred when both providers pass.

Submitted per-serving values are converted to per-100-g using the entered serving grams. Energy tolerance is the larger of 10% or 10 kcal/100 g. Protein, carbohydrate, and fat tolerance is the larger of 15% or 1.5 g/100 g. Missing required values fail. User macros must also pass a 4/4/9 Atwater check within 25% of stated energy. Source records require all four core nutrients. OFF rows carry ODbL-1.0 and attribution; USDA rows carry public-domain license metadata.

`local_only` records may be checked again after 3, 14, and 30 days. Provider failures use exponential retry. Results are cached per edge-function isolate for 24 hours. Quotas count verification rows by their `updated_at` timestamps in the last minute and day, which represents the most recent attempt/update time.

## Dedupe and access

Server dedupe checks source ID, GTIN, existing verified barcode foods, and a generated bundled catalogue ID list. Client search integration is deferred. RLS permits public reads only for active shared foods; clients cannot write them. Verification rows are owner-readable only. Publishing and quota functions are service-role only.

## User interface

No UI is included before Figma approval. Planned later: status, shared-food mark, consent explanation, per-food share opt-out control on typed custom-food creation, and attribution.

## Config switches

- **Switch A — providers:** `FOOD_VERIFY_PROVIDERS` is a comma-separated server environment value. The default is `usda,off`; the edge function intersects it with `food_verification_settings.providers`. Set it to `usda` to disable OFF. Default provider order and OFF attribution were confirmed by Fin, Dec 11 2026.
- **Consent & Switch B — barcode consent flag:** (Fin, Dec 11 2026 4:50 PM; per-food opt-out likely, pending final confirmation.) Barcode custom foods (valid `gtinUpc`) are always eligible and ignore opt-out by default. Typed custom foods (no barcode) are eligible by default and skipped when `CustomFood.shareOptOut === true` (persisted locally; no UI yet). Both client (`VITE_FOOD_VERIFY_BARCODE_REQUIRES_CONSENT=true`) and server (`FOOD_VERIFY_BARCODE_REQUIRES_CONSENT=true`) support `barcodeFoodsRequireConsent` (default `false`); when `true`, barcode foods also honor `shareOptOut`. `quickMacro` entries are never eligible.

## Local implementation boundary

All work is local to the `t3/custom-food-verification` worktree. Do not push, fetch, open a PR, deploy, link Supabase, apply a remote migration, or call live USDA/OFF APIs. No UI, analytics, search merge, or new dependencies. Tests use fixtures and mocked fetch.

## Run locally / tests

Run `npm run typecheck`, `npx vitest run tests/food-verify`, and `npm test`. To regenerate the bundled catalog ID list for the edge function, run `node scripts/build-verify-catalog-ids.mjs`. If Deno is available, run `deno test --allow-env --allow-read supabase/functions/verify-custom-food/handler_test.ts`. For pgTAP, first run `supabase status`; if no local stack is running, use `supabase start`, `supabase db reset`, `supabase test db`, then stop only the stack started for this task. Never connect this migration to a remote project.
