# Mike LLM gateway

One Cloudflare Worker that serves Mike's three AI routes, plus the accuracy stress-test harness.

| Route | What it does | Default model |
|---|---|---|
| `POST /photo-log` | Plate photo (+ optional caption) → strict JSON items → USDA / Open Food Facts macros | Gemini 2.5 Flash-Lite (paid), `media_resolution: medium`; escalates to Gemini 3.8 Flash at high resolution |
| `POST /type-log` | Typed line → foods/exercises → USDA macros; barcodes skip the model | Workers AI Qwen3-30B-A3B, fallback Gemini 2.5 Flash-Lite |
| `POST /coach` | Streaming Coach chat (SSE) with Supabase tool calling | Gemini 2.5 Flash-Lite (paid) or Workers AI Gemma |
| `GET /health` | Liveness only | — |

The iPhone handles Tier 0 for free first (barcode scan, label OCR, recent foods, templates, Apple Foundation Models). The app only calls this Worker when Tier 0 can't answer.

## Privacy and provider rules (enforced in code)

- **Never** send production photos or health logs to Gemini's free tier, OpenRouter `:free`, Groq free, or DeepSeek first-party. `src/shared/policy.ts` blocks those providers and any `:free` model id, and refuses Gemini unless `GEMINI_BILLING_TIER=paid`. Fin approved the paid Gemini API tier for Mike health, nutrition, workout and medication data on Dec 19, 2026. Coach requests carry no medication data: the app's snapshot holds only food totals, workouts and units.
- The only approved providers are `gemini` (paid tier) and `workers-ai` (Cloudflare Workers AI, which does not retain inputs).
- All provider keys live in Worker secrets. None of them ship in the iOS binary. No Anthropic key is needed.
- Every request needs a valid Supabase user access token. The Worker checks it with `GET /auth/v1/user`, caches the SHA-256 hash of the token for 60 s, and rejects anonymous users.
- EXIF, XMP, comments and text chunks are stripped from JPEG, PNG and WebP before any upload (`src/image.ts`).
- Logs carry only route, provider, model, token counts, latency, status and escalation (`logUsage` whitelist). Images, captions, food text and chat text are never logged.
- Coach is wellness-only. Clinical, dosing and crisis messages get fixed replies without a model call, and model output that strays into diagnosis or dosing is withheld (`guardUserMessage` / `guardModelReply`).
- Coach write tools (`log_food`, `log_workout`) only return a proposal. The app saves it after the person taps **Log it**.

## Limits

- Daily caps per user (Durable Object `UsageLimiter`, UTC day): photo 30, type 150, coach 80 (`DAILY_PHOTO_CAP`, `DAILY_TYPE_CAP`, `DAILY_COACH_CAP`).
- Global daily spend cap: `GLOBAL_DAILY_SPEND_USD` (default $5). Each request reserves an upper-bound cost and settles to the real token cost afterwards.
- USDA FoodData Central: `USDA_HOURLY_CAP` (default 900, hard max 950), under USDA's 1,000 requests per hour per IP. Lookups are cached in Supabase `food_lookup_cache` (hits 30 days, misses 1 day).
- Without the `USAGE_LIMITER` binding the Worker fails closed (503).

## Secrets and vars

```sh
wrangler secret put SUPABASE_URL
wrangler secret put SUPABASE_ANON_KEY
wrangler secret put SUPABASE_SERVICE_ROLE_KEY   # cache table writes only
wrangler secret put GEMINI_API_KEY              # paid-tier project only
wrangler secret put USDA_API_KEY
```

Set `GEMINI_BILLING_TIER` to `paid` in `wrangler.jsonc` only after billing is on for the Gemini project. Model routes are `provider:model` strings (`VISION_PRIMARY`, `VISION_ESCALATION`, `VISION_WORKERS_AI`, `TYPE_LOG_MODEL`, `COACH_MODEL`). Set `VISION_BACKEND=workers-ai` to try the free Workers AI vision model first. To A/B test Gemini 3.5 Flash-Lite, or to fall back when 2.5 is retired, set `VISION_PRIMARY=gemini:gemini-3.5-flash-lite`.

To use Workers AI Llama 3.2 11B Vision instead of Llama 4 Scout, accept Meta's license once for the account (send `{"prompt":"agree"}` to the model) before routing traffic to it.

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

```sh
npm run bench:mock                                   # reproducible; synthetic model profiles
npx vite-node bench/run.ts -- --mode mock --escalation off --name mock-no-escalation
GEMINI_API_KEY=… GEMINI_BILLING_TIER=paid npm run bench:live -- --photos ./weighed-photos
```

- Fixtures: 60 weighed meals (20 templates at small, medium and large portions, weighted toward oils, butter, dressings, sauces and mixed bowls) and 40 tricky typed lines (`bench/fixtures`).
- Metrics per model: macro MAE and MAPE (model only, and after the portion-confirm card), per-tag breakdowns, hidden-fat recall (model, + caption, + card prompts), first-pass valid JSON, escalation rate and reasons, p50/p95 latency, estimated cost per 1k.
- Live photo runs read `<photos>/<meal-id>.jpg` and skip missing files. Only use photos you took and weighed for the test. Never use production user photos.
- Live mode runs the same provider policy check, so it refuses an unpaid Gemini tier.
- `--grounding usda` uses real USDA lookups (needs `USDA_API_KEY`); the default `fixture` grounding uses the reference macros so model error is measured on its own.
- Prices marked `*` in reports are unverified placeholders (`src/shared/pricing.ts`). Override them with `--pricing prices.json`.

Mock numbers check the pipeline and the maths, not real model accuracy.
