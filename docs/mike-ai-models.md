# Mike’s cloud model options

Mike uses the local meal finder and screened recipe sources by default. On eligible iPhones running iOS 26 or later, Apple Foundation Models can help with replies on-device. A configured Supabase Edge Function also gives signed-in users access to hosted coaching. The recipe finder owns dietary screening, nutrition, and the order of verified results.

| Route | Default model | Tradeoff |
| --- | --- | --- |
| Apple Foundation Models | On-device system model | Runs offline on eligible devices and keeps inference on the device. Best suited to short replies. |
| Gemini | `gemini-3.5-flash-lite` | Low-cost / free-tier option for fast, structured JSON coaching replies via Google AI Studio. |
| Groq | `llama-3.3-70b-versatile` | Low-latency hosted inference with provider quotas. |
| OpenRouter | `openrouter/auto` | One provider key with automatic model selection. Set a specific model ID when you need repeatable model behavior or cost. |
| OpenAI | `gpt-4.1-mini` | Hosted option for structured replies. `gpt-5-nano` is available through a model override. |

Check provider availability, quotas, and pricing before enabling a route. [Apple Foundation Models](https://developer.apple.com/documentation/foundationmodels) · [Google model deprecations](https://ai.google.dev/gemini-api/docs/deprecations) · [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Groq models](https://console.groq.com/docs/models) · [OpenRouter Auto](https://openrouter.ai/openrouter/auto) · [OpenAI models](https://developers.openai.com/api/docs/models)

## Deploy on Supabase

1. Link the Supabase CLI to your project with `supabase link --project-ref <project-ref>`.
2. Create a private environment file outside the repository with `MIKE_AI_PROVIDER` (`gemini`, `groq`, `openrouter`, or `openai`), `MIKE_AI_API_KEY`, and optionally `MIKE_AI_MODEL` and `MIKE_AI_ALLOW_GUEST=true` (enables per-IP rate-limited guest access using the project's public publishable key alongside signed-in Supabase JWTs). Configure `MIKE_AI_ALLOWED_ORIGINS` with comma-separated browser origins if the deployment requires an allowlist.
3. Set the secrets and deploy the function (`verify_jwt = false` in `supabase/config.toml` because `mike-chat` verifies user JWTs internally via `/auth/v1/user` and checks the project publishable key + per-IP rate limit for guest mode).

   ```sh
   supabase secrets set --env-file /private/path/mike-ai.env && supabase functions deploy mike-chat --no-verify-jwt
   ```

4. Set these public app build variables and rebuild (and add them as Xcode Cloud Workflow Environment Variables for TestFlight). Keep the provider key strictly in Supabase secrets.

   ```dotenv
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<project-publishable-key>
   VITE_RECIPE_AI_URL=https://<project-ref>.supabase.co/functions/v1/mike-chat
   VITE_RECIPE_AI_ALLOW_GUEST=true
   ```

Deployment and the provider key are optional. Guest, device-only, offline, and unavailable-provider sessions use the local recipe flow.

## Request and reply

The function receives the prompt, a bounded window of recent chat, diet, exclusions, nutrient focus, diary context, and screened candidate recipes. Diary context can contain food names, logged nutrient totals, targets, and nutrient gaps. Each recipe projection contains its ID, title, and available source-reported nutrition and prep time. The chosen provider receives this data to compose the reply. The Supabase user token is used to authenticate the request.

The response carries `reply` and may include `selectedIds`, `searchTerms`, and `wantsRecipes`. The function checks those fields against the supplied candidates and request. The app keeps final control of which recipe cards and nutrient values it shows.

Provider and authentication contracts are exercised with mocked requests in `tests/mike-cloud-chat-contract.test.ts`.
