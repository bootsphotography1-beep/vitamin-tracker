# Mike LLM gateway

One Cloudflare Worker that serves Mike's four AI routes, plus the accuracy stress-test harness.

| Route | What it does | Production model and outage fallback |
|---|---|---|
| `POST /photo-log` | Plate photo and optional caption, grounded in USDA or Open Food Facts | Gemini 2.5 Flash-Lite, medium resolution → Llama 4 Scout |
| `POST /label-scan` | Nutrition panel and optional package front, converted to Mike’s units | Gemini 2.5 Flash-Lite, high resolution → Llama 4 Scout |
| `POST /type-log` | Typed foods and exercises, with direct barcode lookup | Gemini 3.1 Flash-Lite → Gemma 4 26B-A4B |
| `POST /coach` | Streaming lifting and nutrition advice, diary and training context and rolling memory | Gemini 3.5 Flash-Lite → Gemma 4 26B-A4B |
| `GET /health` | Liveness only | — |

The iPhone handles Tier 0 for free first (barcode scan, label OCR, recent foods, templates, Apple Foundation Models). The app only calls this Worker when Tier 0 can't answer.

Macros always come from USDA FoodData Central (Foundation, SR Legacy and FNDDS, the survey database of mixed dishes such as sushi, pho and tarts; Branded for packaged foods) or Open Food Facts, never from the model. Searches use FDC's POST form: the GET form rejects `Survey (FNDDS)` in its comma-joined `dataType` list about half the time. The matcher (`src/shared/macros.ts`) needs at least half of the food words to match, counts cooking words for little, and rejects a record in a different form (fish oil for salmon, cherry juice for a tart, eel for eel sauce). It also marks down special variants the query didn't ask for (glutinous rice, broccoli raab, sweet potato tots, sandwich steak, deli chicken roll), mixed dishes when the query named one food (beef and broccoli for broccoli), raw records for cooked food, and fried records for food that wasn't fried. When the first search finds nothing usable, it searches once more with the food words alone in USDA's own names ("broccoli steamed" → "broccoli", burrata → mozzarella), still scoring against the full query.

One correction is applied on top of USDA: its survey (FNDDS) sushi records follow a lean home recipe of about 103 kcal per 100 g, while USDA's own label data for packaged sushi (310 Branded products: nigiri 153, California roll 150, tuna roll 147, salmon roll 164) has a median of 155. Sushi rice is seasoned with sugar, and rolls carry mayo, avocado and tempura. So survey sushi records are scaled by `SUSHI_LABEL_FACTOR` (1.5), every macro alike, and the grounded food carries `calibration: 1.5`. Nothing else is scaled: a global multiplier was tried on the saved runs and made the weighed Nutrition5k plates worse (32% to 41% average error at 1.15), because the model already overestimates cafeteria plates. The cache key kind is `usda-whole-dish`: rename it (letters and hyphens only, the table refuses digits) whenever matching changes, so older matches are not reused.

The vision reply carries a `count` for food that comes in pieces (nigiri, roll pieces, dumplings, rolls of bread). The review screen turns it into a stepper: one piece at a time for counted food, quarter portions of the photo's estimate for everything else, with the grams field still editable.

The reply also marks each food `main`: true for the plate the photo is framed on, false for other dishes in the frame (a friend's pad thai behind the pho, a second roll at the edge, a drink on the table). Off-plate food comes back unticked with "Beside your plate. Tick it if you ate it." and stays out of the totals and the fat questions until the person ticks it. A reply that marks nothing as main counts everything.

## Label scan

`POST /label-scan` handles a barcode no food database knows: the person photographs the nutrition facts panel and, optionally, the front of the package. Unlike /photo-log, the vision model only **transcribes** what is printed (amounts, units, % Daily Value, the serving line, the product name and brand); it never estimates nutrition. The Worker then converts deterministically (`src/shared/labelScan.ts`, never trusting the model for maths): kJ to kcal, IU to mcg or mg, g/mg/mcg scaling into Mike's units, EU salt to sodium, and rows printed only as % Daily Value into amounts using the FDA daily values. Impossible values (energy over 3000 kcal, a gram nutrient heavier than the serving itself) are dropped with a warning, and the calories are checked against the 4/4/9 macro estimate. The route runs at high media resolution (labels are small print), shares the per-user **photo** cap and the vision model routes with /photo-log, strips EXIF from both images, and logs token counts only.

## Privacy and provider rules (enforced in code)

- **Never** send production photos or health logs to Gemini's free tier, OpenRouter `:free`, Groq free, or DeepSeek first-party. `src/shared/policy.ts` blocks those providers and any `:free` model id, and refuses Gemini unless `GEMINI_BILLING_TIER=paid`. Fin approved the paid Gemini API tier for Mike health, nutrition, workout and medication data on Dec 19, 2026.
- Only Gemini transport errors, timeouts, quota (429) and 5xx errors can switch to Workers AI. Missing keys, unconfirmed billing, other 4xx responses, low confidence and unreadable output never trigger a retry. A partially streamed Coach round is never replayed.
- `@cf/google/gemma-4-26b-a4b-it` gets `chat_template_kwargs.enable_thinking = false` for typed JSON (900 output tokens), Coach replies (500) and summaries (160). Both scan routes use `@cf/meta/llama-4-scout-17b-16e-instruct` for outages.
- All provider keys live in Worker secrets. None of them ship in the iOS binary. No Anthropic key is needed.
- Every request needs a valid Supabase user access token. The Worker checks it with `GET /auth/v1/user`, caches the SHA-256 hash of the token for 60 s, and rejects anonymous users.
- EXIF, XMP, comments and text chunks are stripped from JPEG, PNG and WebP before any upload (`src/image.ts`).
- Logs carry only route, provider, model, token counts, latency and status (`logUsage` whitelist). Images, captions, food text and chat text are never logged.
- Coach is wellness-only. Clinical, dosing and crisis messages get fixed replies without a model call, and model output that strays into diagnosis or dosing is withheld (`guardUserMessage` / `guardModelReply`).
- `/photo-log` is Mike Pro only: the gateway reads the caller's own `user_entitlements` row with their token (`supabase/functions/_shared/mikePro.ts`) and answers 403 `pro_required` before any cap, spend or model call. `/label-scan` stays free.
- With gateway consent, Coach receives up to 14 local dates of nutrition totals, manual weigh-ins and lifting data. Today's meals include up to five food names per meal, six meals, and general Daily Value percentages for five micronutrients. The previous seven calendar dates exclude today for nutrition. Averages include only days with complete data for each nutrient, with coverage counts and percentages of known targets. Training totals include today's completed sessions.
- The app builds a narrow snapshot and the gateway reconstructs it from allowed fields. Neither needs Apple Health samples, medication preferences, free-form notes or custom meal names. Supplements and per-dose entries are excluded. Text checks screen labels, chat and saved memory for recognized clinical and medication terms. The snapshot never enters analytics or the memory profile.
- Coach receives the six most recent lift summaries immediately. Its read-only workout tool can retrieve up to 40 over the same window, with top load and reps, average logged RIR and Epley e1RM for eligible sets. Unlogged values stay absent.

## Limits

| Per user | UTC day | Rolling 60 seconds |
|---|---:|---:|
| Photos and labels combined | 20 | 5 |
| Typed logs, including barcode lookups | 50 | 10 |
| Coach messages | 40 | 10 |

- Typed and dictated logs share 10 requests per rolling minute per verified account across `/type-log` and the `mike-chat` Edge Function's `voice_log` mode. Each parse returns at most 15 items. Apply `20261220230000_voice_log_quota.sql` before deploying either backend. Both require the same Supabase project and server-only service role key. If the quota RPC is unavailable, parsing returns 503.
- `UsageLimiter` checks both windows together. Unverified requests use a separate per-IP bucket based on Cloudflare’s `CF-Connecting-IP` and still require authentication (401). Missing IPs share an unknown bucket. Limit responses return HTTP 429 with a JSON error and `Retry-After` in seconds.
- `DAILY_PHOTO_CAP`, `DAILY_TYPE_CAP`, `DAILY_COACH_CAP` and `GLOBAL_DAILY_SPEND_USD` can lower the limits. Each model request reserves estimated spend against the $5 UTC day cap and settles to reported usage. Gemini 3.1 Flash-Lite costs $0.25 per million input tokens and $1.50 per million output tokens including thinking.
- Decoded images are limited to 900,000 bytes each. The JSON body limits are 1,300,000 bytes for a plate, 2,600,000 for a label scan and 16,000 for text.
- USDA FoodData Central: `USDA_HOURLY_CAP` (default 900, hard max 950), under USDA's 1,000 requests per hour per IP. Lookups are cached in Supabase `food_lookup_cache` (hits 30 days, misses 1 day).
- Without the `USAGE_LIMITER` binding the Worker fails closed (503).

## Secrets and vars

```sh
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_ANON_KEY
wrangler secret put SUPABASE_SERVICE_ROLE_KEY   # cache writes and voice quota RPC
wrangler secret put GEMINI_API_KEY              # paid-tier project only
wrangler secret put USDA_API_KEY
```

Configure the app with `VITE_LLM_GATEWAY_URL` pointing at the HTTPS Worker. Gateway builds ask again before sending expanded data and honor existing refusals. They keep label reads on the same gateway so the legacy reader cannot bypass caps.

Set `GEMINI_BILLING_TIER` to `paid` only after verifying billing and access to all three models for the project. It defaults to `unset` and fails closed. Production models are pinned in `src/env.ts`. Set `VISION_FALLBACK`, `TYPE_LOG_FALLBACK` or `COACH_FALLBACK` to `off` to disable that fallback. Other values cannot override the model IDs.

## Database

The migration `supabase/migrations/202612190001_llm_gateway_cache_and_coach_memory.sql` adds:

- `food_lookup_cache`: service-role only, RLS on with no policies.
- `coach_memory`: one row per user (rolling summary of at most 1,200 characters, the last 8 turns, a compact profile), with own-row RLS.

It has **not** been applied to any remote project. `supabase/tests/rls_llm_gateway.sql` is the pgTAP check to run against a local stack.

## Development

```sh
npm install
npm run typecheck
npm test                 # contract, intake, worker and harness tests (no network, no keys)
npm run build:dry        # wrangler deploy --dry-run (no deploy)
```

## Accuracy stress test

The gateway sends one meal image. Both vision routes receive the USDA measures and the measured weights of four Nutrition5k foods before estimating portions. The legacy benchmark can still attach the 384 ? 384 reference grid. In the December 31 evaluation, Flash-Lite included all four tiles at their exact weights in 253 of 345 replies and selected them in 39. See the [weighed photo harness](bench/weighed/README.md) for the separate public benchmark and scoring rules.

From the repository root, run `python3 references/food-portions/verify_images.py` with Pillow 13.0.0 to download the public metadata and original PNGs, decode them, check the source hashes and reproduce the JPEG. Use `--write` only for intentional updates and review the grid and pinned test hash. Neither Worker downloads references at runtime.

For a paired live evaluation, use identical held-out weighed photos and `--models gemini-2.5-flash-lite --suite photos` in both runs. Use `--name baseline --text-only-references` for the control and `--name grid` for the visual run. Compare model-only calorie and macro error, valid responses, p95 latency and cost on matching meal IDs. Exclude the four reference dishes from evaluation. Synthetic runs exercise the pipeline only.

```sh
npm run bench:mock                                   # reproducible; synthetic model profiles
GEMINI_API_KEY=… GEMINI_BILLING_TIER=paid npm run bench:live -- --photos ./weighed-photos
```

- Fixtures: 60 weighed meals (20 templates at small, medium and large portions, weighted toward oils, butter, dressings, sauces and mixed bowls) and 40 tricky typed lines (`bench/fixtures`).
- Metrics per model: macro MAE and MAPE (model only, and after the portion-confirm card), per-tag breakdowns, hidden-fat recall (model, + caption, + card prompts), first-pass valid JSON, confidence flags, p50/p95 latency, estimated cost per 1k.
- Live photo runs read `<photos>/<meal-id>.jpg` and skip missing files. Only use photos you took and weighed for the test. Never use production user photos.
- Live mode runs the same provider policy check, so it refuses an unpaid Gemini tier.
- For an outside check with true calories, [Nutrition5k](https://github.com/google-research-datasets/Nutrition5k) (CC BY 4.0) has about 5,000 cafeteria plates weighed ingredient by ingredient, with overhead photos. It is public data, so it may go to any approved provider. Tune on one half of a sample and report the other half.
- `--grounding usda` uses real USDA lookups (needs `USDA_API_KEY`); the default `fixture` grounding uses the reference macros so model error is measured on its own.
- Prices marked `*` in reports are unverified placeholders (`src/shared/pricing.ts`). Override them with `--pricing prices.json`.

Mock numbers check the pipeline and the maths, not real model accuracy.
