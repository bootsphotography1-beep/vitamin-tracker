# Speak to Log

Apply `20261220230000_voice_log_quota.sql` before deploying `mike-chat` and the LLM gateway. Both call `take_voice_log_slot` with the server-only `SUPABASE_SERVICE_ROLE_KEY`. A verified account can submit 10 parses across both routes in any rolling 60 seconds. When guest access is enabled, all guests share one additional bucket. Existing stricter limits still apply. A full bucket returns 429 with `Retry-After`. A quota outage returns 503 before inference.

# Mike recipe search

The Mike tab sends `kind: "recipes"` to the existing Edge Function. Gemini uses
Google Search to find candidate pages. The function reads each page’s Recipe
JSON-LD for the source link, ingredients, and any published per-serving nutrition.
When the page gives a serving yield, the app can estimate missing nutrition and
micronutrient coverage from ingredient weights using its USDA catalogue. If
search is unavailable, the Mike tab shows a short message and checks the local
recipe library.

| Environment variable | Purpose |
| --- | --- |
| `MIKE_AI_PROVIDER` | Set to `gemini` to enable native Gemini tool calls. This is the default. |
| `MIKE_AI_API_KEY` | Server-side Gemini API key with Google Search grounding available in its project. |
| `MIKE_RECIPE_MODEL` | Optional recipe-model override. Choose a Gemini model that supports Google Search on `generateContent`. Defaults to `MIKE_AI_MODEL` or the function’s Gemini default. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | The app’s existing Supabase project URL and public key, used to reach the function. |
| `VITE_RECIPE_AI_URL` | Set to the Supabase project URL followed by `/functions/v1/mike-chat`. |
| `MIKE_AI_ALLOW_GUEST`, `VITE_RECIPE_AI_ALLOW_GUEST` | Existing server and client opt-ins for guest requests. Signed-in limits and validation continue to apply. |

Run the function’s mocked-fetch coverage with `npx vitest run tests/mike-gemini-modes.test.ts`.
