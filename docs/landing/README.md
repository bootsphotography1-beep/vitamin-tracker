# Mike — TestFlight Beta Landing Page

> **Frozen by the owner (2026-12-04):** the live TestFlight sign-up site at https://mike-beta.pages.dev must stay exactly as it is. The 2026-12-04 security edits (commit `880dbff3`, Cloudflare Pages deployment `4b222a5f`) are the final edits. Do not edit `landing/` or redeploy the `mike-beta` Pages project unless the owner explicitly asks.
>
> This README and `vercel.json` live in `docs/landing/`, not in `landing/`, so they are never published with the site. Everything inside `landing/` is public.

Standalone static landing page matching the Mike launch film (`mike-launch-v11-final.mp4`) and the Stone & Tide palette in `DESIGN.md`.

Links straight to Apple’s public TestFlight join page (https://testflight.apple.com/join/dR94PvbB, set in `landing/config.js` as `testflightPublicUrl`) and shows an Install TestFlight button (Apple's TestFlight app in the App Store). The page collects no email address. The `testflight-signup` Supabase Edge Function (`supabase/functions/testflight-signup/index.ts`) is no longer called by the site; it is still deployed.

The page is one scroll story (`story.js`): the phone, the app's micronutrient score ring and a 3D Mike are drawn in one Three.js scene (`story3d.js`, loaded only with WebGL 2 and motion allowed), while the words, the 28 nutrient tiles and the TestFlight tile are HTML laid over it. Without WebGL 2, or with reduced motion, the same content shows as a static page. The phone screens are captures of the current app (`assets/screens/story-*.jpg`, made with the App Store capture seed). Mike is built from the mascot SVG (`assets/brand/mike-3d.svg`), as in the X ad. [Three.js r187](https://github.com/mrdoob/three.js/releases/tag/r187) (`assets/vendor/three-r187/three-story.2.min.js`, a tree-shaken ESM build with SVGLoader, RoomEnvironment and BufferGeometryUtils) · [Vendor license](assets/vendor/three-r187/LICENSE)

## 1. Push the database migration

```bash
supabase db push
```

## 2. Set your TestFlight Public Link & deploy the Edge Function

> **No longer called by the site; still deployed.** The page now links straight to the public TestFlight URL in `landing/config.js` (`testflightPublicUrl`), so it collects no email address. The steps below are kept for the deployed Supabase function only.

In App Store Connect → **TestFlight → External Testing → [Your Group] → Enable Public Link**, copy your `https://testflight.apple.com/join/...` URL, then run:

```bash
supabase secrets set TESTFLIGHT_PUBLIC_URL="https://testflight.apple.com/join/YOUR_CODE"
supabase functions deploy testflight-signup --no-verify-jwt
```

Optional environment secrets:
- `TESTFLIGHT_ALLOWED_ORIGINS="https://yourdomain.com,https://www.yourdomain.com"` (restrict CORS once your domain is live)
- `TESTFLIGHT_RATE_LIMIT="10"` (max signups per IP per 10 minutes; default `10`)

> The function still saves entries with status `unlocked` and returns the link when the secret is set, or saves them as `waitlisted` without it. The site no longer calls the function, so none of this applies to visitors.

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
- **Analytics:** on, in the app's PostHog project (see *Analytics: where visitors leave* below). Clear `posthogKey` in `landing/config.js` to switch it off.
- **Other static hosts:** `docs/landing/vercel.json` is kept outside `landing/` so Cloudflare never publishes it. Copy it into `landing/` only for a Vercel or Netlify deploy (set Root Directory to `landing`, Build Command blank, Output Directory `.`).

## Analytics: where visitors leave

`analytics.js` sends a few events to PostHog (the app's project, key and host in `config.js`) so you can see how far each visit gets through the story and where it stops. The PostHog library is the slim build served from the site (`assets/vendor/posthog-js-1.455.2/posthog.slim.js`, Apache-2.0/MIT, `LICENSE` beside it), loaded once the story is on screen (or after 3 s) so it never slows the story's own loading; events from before then are queued with their real time. Privacy matches the app: memory persistence (no cookies or storage), no autocapture, session recording, heatmaps, surveys or performance capture, no feature flags or remote settings, Do Not Track honoured, and never the email address. Automated browsers (Playwright) send nothing. The privacy and support pages have no scripts at all.

| Event | When | Properties |
| --- | --- | --- |
| `$pageview` / `$pageleave` | page opens / closes (PostHog) | referrer, UTM tags, device; the leave event adds scroll depth and time on page |
| `story_ready` | the story is on screen | `story_mode` (`3d` or `static`), `load_ms`, `static_reason` or `fallback_reason` |
| `story_beat_reached` | each beat, once per visit, in order (a fast fling still counts every beat it passes) | `beat` 1–7, `beat_name` (`food`, `chat`, `nutrients`, `ring`, `fill`, `mike`, `signup`), `beat_caption` |
| `story_skipped_to_signup` | the skip link or keyboard focus jumps to the signup | `from_beat` |
| `story_fallback` | the 3D gave up after showing (the plain page takes over) | `reason`, `at_beat` |
| `beta_testflight_join_clicked` | the “Join the TestFlight beta” link is tapped | |
| `beta_testflight_install_clicked` | the “Install TestFlight” link is tapped | |

Every event after a beat carries `story_furthest_beat`, `story_furthest_beat_name` and `story_mode` as super properties, so they are on `$pageleave` too.

- **Where people leave:** Product analytics → New insight → Funnel, steps `story_beat_reached` filtered to `beat` = 1, 2, … 7, then `beta_testflight_join_clicked`. The drop-off between steps is where visits end.
- **Last beat per visit:** Trends on `$pageleave`, broken down by `story_furthest_beat_name`. (iOS sends page-leave only when the tab closes or navigates, so the funnel is the complete picture.)
- **Loading:** `load_ms` on `story_ready` is how long the loader took. A `$pageview` with no `story_ready` is a visit that left during a slow load (over 3 s); visits that end within the first 3 s, before the story shows, are not counted.

## Privacy and support pages

`landing/privacy.html` and `landing/support.html` are the App Store Privacy Policy and Support URLs (`/privacy`, `/support`). Cloudflare Pages serves them without the extension automatically and there is no `_redirects` file, so nothing else needs configuring. They share `styles.css` (tokens, fonts) and `legal.css` (document layout and dark mode).

Before release, replace `support@example.com` in the `data-contact` link on both pages (search for `data-contact`). Update the privacy policy whenever the app starts syncing the diary, adds in-app account deletion, or changes analytics or AI providers' data handling.

## 4. Export emails anytime (App Store Connect CSV format)

This covers earlier signups only; the site no longer collects emails.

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
