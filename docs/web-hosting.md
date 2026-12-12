# Web hosting: Cloudflare Pages for the Mike web app (W-04)

Config only. Nothing here deploys, changes accounts, or writes to Supabase.

## Projects

| Project | Source | Output | Config |
|---|---|---|---|
| `mike-beta` (existing, TestFlight landing) | `landing/` | `./landing` | `wrangler.jsonc` |
| `mike-web` (new) | repo root, Vite app | `dist/` | `hosting/web/wrangler.jsonc` |

Keep them as two Pages projects. Do not point `mike-beta` at `dist/`.

## Build settings for `mike-web`

Use a separate Direct Upload project named `mike-web`. Build at the repository root with `npm ci && npm run build`. Vite outputs the web app to `dist/`.

`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are public build inputs. See `.env.example` for the remaining names. Vite inlines `VITE_*` variables into the public bundle. Keep service-role keys and other credentials out of those variables.

When a deployment is authorized, run `wrangler pages deploy --cwd hosting/web` from the repository root. Wrangler reads `hosting/web/wrangler.jsonc`, which points to the root build output. The root config belongs to the landing page. [Pages Wrangler configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/) · [Wrangler Pages deploy](https://developers.cloudflare.com/workers/wrangler/commands/pages/#pages-deploy)

## Routing and headers

- Pages serves `index.html` for unmatched paths because the Vite output has no top-level `404.html`. This supports direct navigation to app routes and serves matched scripts, styles, and images normally. [Pages SPA rendering](https://developers.cloudflare.com/pages/configuration/serving-pages/#single-page-application-spa-rendering)
- `public/_headers` contains the Content-Security-Policy, `nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`. `/assets/*` gets a one-year immutable cache, because Vite file names are content-hashed.
- `vite preview` and `npm run dev` do not apply `_headers`. Check headers only on a Pages preview deploy or with `curl -sI`.

## Content-Security-Policy: what each host is for

Checked against the built `dist/` output and the source (no runtime browser check was run).

| Directive | Value | Why |
|---|---|---|
| `script-src` | `'self'` | The built `index.html` has one external module script. There are no inline scripts and no `eval` in the bundles. |
| `style-src` | `'self' 'unsafe-inline'` | `index.html` has an inline `<style>` block (page background). React and inline styles also need it. |
| `img-src` | `'self' data: blob: https:` | Recipe thumbnails come from remote `https:` URLs returned by the recipe service (TheMealDB or the AI endpoint). `data:` comes from canvas JPEG exports, and `blob:` from photo previews. |
| `font-src` | `'self'` | Fonts are bundled from `@fontsource`. There is no Google Fonts request. |
| `media-src` | `'self' blob:` | Sound effects are local `mp3` files. |
| `connect-src` | `'self'`, `https://*.supabase.co` (Auth, data, and the `mike-chat`, `usda-barcode` and `delete-account` functions), Open Food Facts `search.openfoodfacts.org` and `world.openfoodfacts.org`, TheMealDB `www.themealdb.com`, PostHog `*.i.posthog.com` | Every `fetch` in `src/` that is not same-origin. Supabase Auth, data and the `mike-chat` function use `*.supabase.co`. Sync is the 8 s poll, so no `wss://` socket is allowed (Realtime is off). |
| `frame-ancestors` / `X-Frame-Options` | `'none'` / `DENY` | Clickjacking protection. Both are set for older clients. |
| `object-src`, `base-uri`, `form-action` | `'none'`, `'self'`, `'self'` | Minimal surface. |

### Trade-offs and tightening

- `img-src https:` is broad because remote recipe image hosts are not fixed. Tighten it once the list of image hosts is known.
- `*.supabase.co` allows any Supabase project. Pin it to the project host (for example `https://<project-ref>.supabase.co`) once the production project is fixed.
- If you set `VITE_RECIPE_AI_URL`, `VITE_BARCODE_LOOKUP_URL` or `VITE_BARCODE_VERIFIED_URL` to a host outside the list above, add that host to `connect-src`. Otherwise the browser blocks it.
- If PostHog's toolbar, recorder or surveys are enabled, their scripts load from PostHog asset hosts. Add those to `script-src` and `connect-src` before enabling them. The current `posthog-js` init does not load them.
- USDA FoodData Central is reached through the `usda-barcode` Supabase Edge Function, which holds the API key as a function secret (`USDA_FDC_API_KEY`). The app no longer reads `VITE_USDA_FDC_API_KEY` and nothing USDA-related ships in the bundle. See `docs/perf/usda-edge-proxy.md`.
- Not set here: `Permissions-Policy` (camera and microphone are used for barcode and voice input). The browser default allows same-origin use.

## Owner actions (not done by a worker)

### 1. Supabase Auth redirect URLs

The app sends `redirect_to` as `window.location.origin + pathname`, both for email signup and resend, and for OAuth. The `pathname` changes with routes, so use wildcards. In Supabase Dashboard → Authentication → URL Configuration, or in `supabase/config.toml` for local development:

- Site URL: `https://<PROD_DOMAIN>` for production. Local stays `http://localhost:5173`.
- Redirect allow-list, add:
  - `http://localhost:5173/**`
  - `http://127.0.0.1:5173/**`
  - `https://<PROD_DOMAIN>/**`

The current `supabase/config.toml` lists only `http://localhost:5173/auth/callback` and `http://127.0.0.1:5173/auth/callback`. The app does not send `/auth/callback`, so those entries alone do not match. Add the wildcard entries. Do not change the hosted project from this repo. Make the change in the dashboard yourself.

### 2. CORS for `mike-chat` (`MIKE_AI_ALLOWED_ORIGINS`)

`supabase/functions/mike-chat/index.ts` reads `MIKE_AI_ALLOWED_ORIGINS` as a comma-separated list of exact origins (scheme, host and port, no path). An empty value or `*` allows every origin. Set it as a function secret, in the Supabase dashboard or with the CLI:

```
MIKE_AI_ALLOWED_ORIGINS=http://localhost:5173,https://<PROD_DOMAIN>
```

Do not include a trailing slash. Add a preview origin only if you need one. Set the value yourself. Do not paste the secret into chat or into a file in the repo.

### 3. Pages project

Create the separate `mike-web` Direct Upload project when you authorize deployment.

## Verification done in this change

- `npx tsc --noEmit -p tsconfig.json`: passed.
- The Vite build passed and copied `_headers` into the output root. Pages supplies the SPA fallback when the build output has no top-level `404.html`.
- Static checks on the built output: one external module script, no inline scripts, no `eval`. Hosts in the bundles were compared against `connect-src`.
- Not run: a browser check of CSP violations, a live Pages deploy, and Supabase redirect checks. These need the owner's authorization.
