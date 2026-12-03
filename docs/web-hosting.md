# Web hosting: Cloudflare Pages for the Mike web app (W-04)

Config only. Nothing here deploys, changes accounts, or writes to Supabase.

## Projects

| Project | Source | Output | Config |
|---|---|---|---|
| `mike-beta` (existing, TestFlight landing) | `landing/` | `./landing` | `wrangler.jsonc` |
| `mike-web` (new, this doc) | repo root, Vite app | `dist/` | `wrangler.app-pages.jsonc` |

Keep them as two Pages projects. Do not point `mike-beta` at `dist/`.

## Build settings for `mike-web`

Set these in the Cloudflare Pages dashboard for the new project:

- Project name: `mike-web`
- Production branch: `main`
- Root directory: `/`
- Build command: `npm ci && npm run build`
- Build output directory: `dist`
- Environment variables (build time, public values only): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and any other `VITE_*` names you need. Use the names from `.env.example`. Never put a service-role key or any other secret in a `VITE_*` variable, because Vite inlines it into the public bundle.

Caveat: `wrangler.jsonc` at the root belongs to `mike-beta` and sets `pages_build_output_dir: ./landing`. If a Git-connected build for `mike-web` reads that file, it will publish the wrong folder. Verify the dashboard's output directory is `dist` after the first build. If in doubt, use Direct Upload: `npm run build`, then `wrangler pages deploy dist --project-name mike-web`. Check the `--config` behaviour before relying on `wrangler.app-pages.jsonc` with the CLI, since this was not verified.

## Routing and headers

- `public/_redirects` contains `/* /index.html 200`. Vite copies it into `dist/`. Static files are served first, so only unmatched paths fall back to the app shell. This is needed once W-01 adds URL routes.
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
| `connect-src` | `'self'`, `https://*.supabase.co`, USDA FoodData Central `api.nal.usda.gov`, Open Food Facts `search.openfoodfacts.org` and `world.openfoodfacts.org`, TheMealDB `www.themealdb.com`, PostHog `*.i.posthog.com` | Every `fetch` in `src/` that is not same-origin. Supabase Auth, data and the `mike-chat` function use `*.supabase.co`. |
| `frame-ancestors` / `X-Frame-Options` | `'none'` / `DENY` | Clickjacking protection. Both are set for older clients. |
| `object-src`, `base-uri`, `form-action` | `'none'`, `'self'`, `'self'` | Minimal surface. |

### Trade-offs and tightening

- `img-src https:` is broad because remote recipe image hosts are not fixed. Tighten it once the list of image hosts is known.
- `*.supabase.co` allows any Supabase project. Pin it to the project host (for example `https://<project-ref>.supabase.co`) once the production project is fixed.
- If you set `VITE_RECIPE_AI_URL`, `VITE_BARCODE_LOOKUP_URL` or `VITE_BARCODE_VERIFIED_URL` to a host outside the list above, add that host to `connect-src`. Otherwise the browser blocks it.
- If PostHog's toolbar, recorder or surveys are enabled, their scripts load from PostHog asset hosts. Add those to `script-src` and `connect-src` before enabling them. The current `posthog-js` init does not load them.
- `VITE_USDA_FDC_API_KEY` is read in the browser (`src/lib/onlineFoodSearch.ts`), so any value is public in the bundle. Treat it as a public key, or move the USDA call behind a server route. This is an existing issue, not a hosting one.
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

Create the `mike-web` project with the build settings above. Deploy only when you give the go-ahead.

## Verification done in this change

- `npx tsc --noEmit -p tsconfig.json`: passed.
- `npx vite build --outDir <scratchpad>/dist-w04 --emptyOutDir`: passed. This was an alternate output directory, so the existing `dist/` was not overwritten. `_headers` and `_redirects` were copied into the output root.
- Static checks on the built output: one external module script, no inline scripts, no `eval`. Hosts in the bundles were compared against `connect-src`.
- Not run: a browser check of CSP violations, a live Pages deploy, and Supabase redirect checks. These need the owner's authorization.
