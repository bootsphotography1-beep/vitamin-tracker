# Mike — TestFlight Beta Landing Page

Standalone static landing page matching the Mike launch film (`mike-launch-v11-final.mp4`) and the Stone & Tide palette in `DESIGN.md`.

Captures emails through the `testflight-signup` Supabase Edge Function (`supabase/functions/testflight-signup/index.ts`), stores them in `public.testflight_signups`, and immediately unlocks your TestFlight Public Link from server-side secrets.

The page is one scroll story (`story.js`): the phone, the app's micronutrient score ring and a 3D Mike are drawn in one Three.js scene (`story3d.js`, loaded only with WebGL 2 and motion allowed), while the words, the 28 nutrient tiles and the signup tile are HTML laid over it. Without WebGL 2, or with reduced motion, the same content shows as a static page. The phone screens are captures of the current app (`assets/screens/story-*.jpg`, made with the App Store capture seed). Mike is built from the mascot SVG (`assets/brand/mike-3d.svg`), as in the X ad. [Three.js r187](https://github.com/mrdoob/three.js/releases/tag/r187) (`assets/vendor/three-r187/three-story.min.js`, a tree-shaken ESM build with SVGLoader, RoomEnvironment and BufferGeometryUtils) · [Vendor license](assets/vendor/three-r187/LICENSE)

## 1. Push the database migration

```bash
supabase db push
```

## 2. Set your TestFlight Public Link & deploy the Edge Function

In App Store Connect → **TestFlight → External Testing → [Your Group] → Enable Public Link**, copy your `https://testflight.apple.com/join/...` URL, then run:

```bash
supabase secrets set TESTFLIGHT_PUBLIC_URL="https://testflight.apple.com/join/YOUR_CODE"
supabase functions deploy testflight-signup --no-verify-jwt
```

Optional environment secrets:
- `TESTFLIGHT_ALLOWED_ORIGINS="https://yourdomain.com,https://www.yourdomain.com"` (restrict CORS once your domain is live)
- `TESTFLIGHT_RATE_LIMIT="10"` (max signups per IP per 10 minutes; default `10`)

> If `TESTFLIGHT_PUBLIC_URL` is not set yet, the page automatically shows a clean waitlist confirmation instead of an invite link.

## 3. Deploy `landing/` to Cloudflare Pages (Free)

This folder is pure static HTML/CSS/JS and requires **no build step**. Security headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`) and immutable caching for `/assets/*` are configured in `landing/_headers`, and the root `wrangler.jsonc` points Cloudflare Pages at `./landing` without affecting the Vite or Capacitor app build.

### Option A: Deploy with Wrangler CLI

1. Authenticate with Cloudflare (browser OAuth):

   ```bash
   npx wrangler login
   ```

   *(For CI or non-interactive shells, export `CLOUDFLARE_API_TOKEN` with **Cloudflare Pages: Edit** permission and `CLOUDFLARE_ACCOUNT_ID` instead of running `wrangler login`.)*

2. Create the Cloudflare Pages project once (skip if `mike-beta` already exists):

   ```bash
   npx wrangler pages project create mike-beta --production-branch main
   ```

3. Deploy from the repository root (reads `wrangler.jsonc` and uploads `./landing`, including `landing/_headers`):

   ```bash
   npx wrangler pages deploy
   ```

   Your site will be live at `https://mike-beta.pages.dev` (and every branch deploy gets its own preview URL).

### Option B: Deploy via GitHub-connected Cloudflare Pages Dashboard

1. Open the [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Import an existing Git repository**.
2. Select this GitHub repository and configure the build settings:
   - **Project name:** `mike-beta`
   - **Production branch:** `main`
   - **Framework preset:** `None`
   - **Build command:** *(leave blank)*
   - **Build output directory:** `landing`
   - **Root directory:** *(leave empty / repository root so `wrangler.jsonc` is detected automatically)*
3. Click **Save and Deploy**. Cloudflare automatically serves `landing/_headers` and redeploys whenever you push to `main`.

### Post-deploy checklist

- **Custom domain (optional):** In Cloudflare Pages → **mike-beta** → **Custom domains**, attach your domain.
- **CORS lockdown (recommended once live):** Update `TESTFLIGHT_ALLOWED_ORIGINS` to include your `.pages.dev` and custom domain URLs:
  ```bash
  supabase secrets set TESTFLIGHT_ALLOWED_ORIGINS="https://mike-beta.pages.dev,https://yourdomain.com"
  ```
- **Analytics (optional):** Add your PostHog project key in `landing/config.js` to track ad clicks → signups → TestFlight taps.
- **Other static hosts:** `landing/vercel.json` is also included if you ever deploy to Vercel or Netlify (set Root Directory to `landing`, Build Command blank, Output Directory `.`).

## Privacy and support pages

`landing/privacy.html` and `landing/support.html` are the App Store Privacy Policy and Support URLs (`/privacy`, `/support`). Cloudflare Pages serves them without the extension automatically and there is no `_redirects` file, so nothing else needs configuring. They share `styles.css` (tokens, fonts) and `legal.css` (document layout and dark mode).

Before release, replace `support@example.com` in the `data-contact` link on both pages (search for `data-contact`). Update the privacy policy whenever the app starts syncing the diary, adds in-app account deletion, or changes analytics or AI providers' data handling.

## 4. Export emails anytime (App Store Connect CSV format)

Run in Supabase SQL Editor or export from the `testflight_signups` table:

```sql
select
  '' as "First Name",
  '' as "Last Name",
  email::text as "Email",
  utm_source,
  utm_campaign,
  status,
  created_at
from public.testflight_signups
order by created_at desc;
```
