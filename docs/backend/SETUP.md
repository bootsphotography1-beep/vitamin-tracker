# Bloom backend setup guide (owner-actionable)

**Status:** Documentation only. No cloud project, no key, no provider, no migration and no
code was created while writing this guide. Every step that requires an account, a console
or a secret is marked as an **owner action**.
**Date prepared:** 2026-11-16.
**Applies to:** this repository (`/Users/fin/.t3/projects/vitamin-tracker`) at its current commit.
**Companion documents:** [`food-data-and-barcodes.md`](food-data-and-barcodes.md) (data sources and
barcode mechanics) · [`env-setup.md`](env-setup.md) (existing short local notes) ·
[`architecture.md`](architecture.md) · [`contracts.md`](contracts.md) · [`testing.md`](testing.md) ·
[`threat-model.md`](threat-model.md) · [`works-vs-placeholders.md`](works-vs-placeholders.md) ·
[`phase-plan.md`](phase-plan.md) · [`meal-reminder-system-plan.md`](meal-reminder-system-plan.md)
(approved plan for the reminder/outbox work — a plan, not an implementation).
**Source list:** [`setup-sources.json`](setup-sources.json) (IDs `SET1`–`SET28`, all accessed
2026-11-16).

---

## 0. What exists today, and what does not

Read this before following any step. It is the honest starting point.

### Exists in the repo now

| Thing | Where | State |
| --- | --- | --- |
| 5 SQL migrations | `supabase/migrations/202611150001_init_extensions.sql` … `202611160005_meal_reminders.sql` | Written. **Never executed** (no container runtime on this machine — see §5) |
| Seed catalogue | `supabase/seed.sql` | Written. 10 nutrients + 28 USDA SR Legacy foods, catalogue version `usda-sr-legacy-2018-04-v1`, `status = 'published'` |
| pgTAP isolation suite | `supabase/tests/rls_tenant_isolation.sql` | Written. **Never executed** |
| pgTAP reminder suite | `supabase/tests/rls_meal_reminders.sql` | Written (62 pgTAP assertions). **Never executed** |
| Local Supabase config | `supabase/config.toml` | Written. `project_id = "bloom-local"`, API 54321, DB 54322, Studio 54323, inbucket 54324; Apple + Google providers present but `enabled = false` with empty credentials |
| Env template | `.env.example` | 15 names, placeholders only |
| Frontend | `src/` | Prototype. It does **not** read `import.meta.env` yet, and `@supabase/supabase-js` is **not** a dependency in `package.json` — the client wiring is Phase 1 work, not setup work |

### Does not exist (so this guide never implies it does)

- No hosted Supabase project, no project ref, no keys of any kind.
- No Edge Functions directory (`supabase/functions/` does not exist).
- No server routes for food search or barcode lookup (those are *planned*, §7).
- No reminder **dispatcher or transport**: the reminder migration and its pgTAP
  suite exist, but no outbox dispatcher, no Edge Function, no push provider and no
  APNs/WebPush configuration (§8).
- No `supabase/functions/.env`, no `.env.local` file in the repo.

### Tools present on this machine (verified 2026-11-16)

| Tool | Version / state |
| --- | --- |
| Supabase CLI | `2.122.0` installed (`supabase --version`). The CLI reports that `v3.2.0` is available; updating is a separate, unapproved action |
| Docker | **not installed** (`docker: command not found`) |
| Podman | **not installed** (`podman: command not found`) |
| Node / npm | `v26.11.1` / `11.20.0` |
| `.gitignore` contents | `node_modules/`, `dist/`, `coverage/`, `test-results/`, `playwright-report/`, `*.log`, `.DS_Store`, `.env`, `.env.*`, `!.env.example`, `*.p8`, `*.key`, `supabase/.temp/`, `supabase/functions/secret.env` — the env-file gap that used to exist is **closed** (see §2b) |

---

## 1. Step 1 — Create a separate development Supabase project (owner action)

Bloom's data is health-adjacent personal data. Use a **dev project that is not the
production project** and never reuse a project that holds real user data.

Two equivalent routes. The dashboard route is the documented default; the CLI route exists
for scripted setup.

### 1a. Dashboard route (recommended for a first-time setup)

1. Sign in to the Supabase dashboard and create a **new project** (the "New project" flow asks
   for a name, a database password and a region). The project URL will be
   `https://<project-ref>.supabase.co`.
2. Store the database password in a password manager. It is a project credential; it is not
   one of the `.env.example` names and does not belong in this repository.
3. Note the **project ref** — the random string in the URL. You need it for `supabase link`.

### 1b. CLI route (needs `supabase login` first)

```bash
supabase login                  # stores a personal access token in the local CLI credential store
supabase projects list          # shows project refs
supabase link <project-ref>     # links THIS repo's supabase/ directory to the hosted project
```

**Creating the project itself: use the dashboard route in §1a.** The installed CLI's
`supabase projects create` takes the database password as a command-line flag
(`--db-password`), which would put the credential in your shell history and in the
process list. Use the dashboard, or a method that never places the password in
`argv`.

`supabase link` connects the local directory to the hosted project. On its own it does **not**
push schema or data — `supabase db push --linked` is the command that applies migrations to the
linked project, and it is a separate, owner-run step (§3d). Keep those two steps separate on
purpose: pushing to a hosted project is not part of this setup guide's scope.

### 1c. Free tier — what is verified, and the recommendation

Verified from the Supabase pricing page on 2026-11-16 (SET12):

- The Free plan is `$0 / month`, with unlimited API requests, 50,000 monthly active users,
  a 500 MB database, 5 GB egress, 1 GB file storage.
- "Free projects are paused after 1 week of inactivity." and there is a limit of 2 active
  free projects.
- The Pro plan is listed "From $25 / month"; the first project is included.
- Automated daily database backups are documented for Pro / Team / Enterprise projects
  (SET11). The same page recommends that free-tier projects export their own data with the
  Supabase CLI `db dump` command.

**Recommendation: do not purchase anything for this phase.** The Free plan covers a dev
project with a 28-food seed catalogue. Two consequences of the free tier that the owner
should decide about, rather than being surprised by:

1. **Pause after one week of inactivity.** A paused dev project is restarted from the
   dashboard; nothing in this repo depends on a project being continuously running.
2. **No automated daily backups on the free tier.** §9 covers the manual export routine.

No paid USDA dataset, paid API plan or paid push provider is implied anywhere in this guide.
The USDA data used by this repository is public-domain data (see
[`food-data-and-barcodes.md`](food-data-and-barcodes.md) §2).

---

## 2. Step 2 — Secret hygiene: exactly where each value goes

`.env.example` already defines the names. **Do not rename them and do not add new ones
without a code change** — this guide only maps existing names to real values.

| `.env.example` name | Reaches the browser? | Where the value comes from | Notes |
| --- | --- | --- | --- |
| `SUPABASE_URL` | No | Hosted: `https://<project-ref>.supabase.co`. Local: `http://127.0.0.1:54321` | Server-side Supabase client URL |
| `SUPABASE_ANON_KEY` | No | Dashboard → Project Settings → API Keys → publishable key. Local: the publishable key printed by `supabase start` | Server-side use of the public-role key |
| `SUPABASE_SERVICE_ROLE_KEY` | **Never** | Dashboard → API Keys → secret key. Local: the secret key printed by `supabase start` | Bypasses RLS. Server-only. See the warning below |
| `VITE_SUPABASE_URL` | **Yes** | Same value as `SUPABASE_URL` | Vite inlines `VITE_*` into the browser bundle |
| `VITE_SUPABASE_ANON_KEY` | **Yes** | Same value as `SUPABASE_ANON_KEY` | The only key the browser may hold |
| `USDA_API_KEY` | **Never** | USDA FoodData Central API key (owner signs up; §2 of the food-data doc) | Server-side ingestion only, matching the comment already in `.env.example` |
| `USDA_API_BASE_URL` | No | `https://api.nal.usda.gov/fdc/v1` (already the placeholder value) | Server-side only |
| `APPLE_CLIENT_ID` | No | Apple Developer console Services ID | Also configured in the Supabase dashboard provider page |
| `APPLE_TEAM_ID` | No | Apple Developer console Team ID | 10-character alphanumeric identifier |
| `APPLE_KEY_ID` | No | Apple Developer console signing key ID | |
| `APPLE_PRIVATE_KEY_PATH` | No | Local path to the downloaded `.p8` signing key | **Keep the `.p8` file outside this repository.** The repo stores a *path*, never the key |
| `GOOGLE_CLIENT_ID` | No | Google Cloud console OAuth client ID | |
| `GOOGLE_CLIENT_SECRET` | No | Google Cloud console OAuth client secret | This is the name in `.env.example` — use it exactly as written, and do not rename it |
| `APP_ENV` | No | `local` while developing | Already set to `local` |
| `LOG_LEVEL` | No | e.g. `info` | Already set to `info` |

### 2a. The key-type change that affects this repo (verified 2026-11-16)

Supabase's current API-keys documentation (SET1) states that the legacy `anon` and
`service_role` JWT keys are being deprecated by the end of 2026 in favour of short
publishable keys (`sb_publishable_…`) and secret keys (`sb_secret_…`). The documentation also
states that both key systems work at the same time, and that legacy keys stay valid until
they are disabled separately in the dashboard's API Keys settings.

What this means for Bloom, concretely:

- The **variable names** in `.env.example` stay as they are. What changes is the **value**
  you paste: it may be a new short publishable/secret key or a legacy JWT, and the same
  variable name accepts either.
- A publishable key is the low-privilege role (`anon` when signed out, `authenticated` when
  signed in); a secret key maps to `service_role`, which has the `BYPASSRLS` attribute and
  skips every RLS policy (SET1). That is the technical reason `SUPABASE_SERVICE_ROLE_KEY`
  must never reach the browser.
- The same page notes that a secret key does not work in a browser: the platform matches on
  the `User-Agent` header and rejects browser requests. That is a useful second line of
  defence, but it is **not** a substitute for never shipping the key.

### 2b. Creating the local env file — the `.gitignore` gap is now closed

```bash
cp .env.example .env.local     # fill in real values in .env.local only
```

**Closed — verified 2026-11-16.** The repository's `.gitignore` now covers env
files and key material. Verified with `git check-ignore`:

| Rule | Covers |
| --- | --- |
| `.env` | the local env file |
| `.env.*` | `.env.local`, `.env.production`, any other env variant |
| `!.env.example` | the placeholder template — **stays committable** (`git check-ignore` exits 1 for it) |
| `*.p8` | Apple signing keys |
| `*.key` | other private key material |
| `supabase/.temp/` | the CLI's local project state |
| `supabase/functions/secret.env` | the Edge Functions secrets file |

`docs/backend/env-setup.md` calls `.env.local` "gitignored"; that is now true. The
Supabase Edge Functions secrets documentation (SET10) gives the same instruction
for `supabase/functions/.env` — covered by the `supabase/functions/secret.env`
rule, and a `supabase/functions/.env` file should use that exact name. Nothing
else in this guide edits `.gitignore`; the rules are already in place.

### 2c. Rules that are not negotiable

1. Never put `SUPABASE_SERVICE_ROLE_KEY`, `USDA_API_KEY`, `APPLE_*` secrets or
   `GOOGLE_CLIENT_SECRET` into a `VITE_*` variable. Vite ships every `VITE_*` value to the browser.
2. Never commit a `.env` file, a `.p8` key, or a real key value in any file.
3. Never paste a real key into a chat message, a log line, a screenshot or a note. Key
   *paths* and key *names* are fine; key *values* are not.
4. The USDA API key is only ever used server-side. The FoodData Central API guide states
   that the key holder is responsible for keeping it out of public places and that keys
   found in public code repositories are deactivated (SET13).

---

## 3. Step 3 — Local stack: container runtime + Supabase CLI

### 3a. The container runtime (owner action — installation is not authorised here)

The local stack runs in containers, so a container runtime is required (SET2). Verified on
this machine: neither Docker nor Podman is installed. The official CLI documentation lists
Docker Desktop, Orbstack (the macOS recommendation in the docs), Rancher Desktop, Podman and
colima as compatible options (SET2). There is also an experimental native runtime that runs
services as local processes on Linux and macOS on Apple silicon (SET2) — untested here.

Installing any of these is **an owner action** (checklist item 5); no installation was
performed while writing this guide.

### 3b. Start the local stack

The repository already contains the `supabase/` directory and `supabase/config.toml`, so
`supabase init` is **not** needed — `supabase init` creates that scaffold, and it already
exists. Running it could overwrite local config.

```bash
supabase start        # starts Postgres, Auth, Storage, Studio; prints local keys
supabase status       # prints URLs and keys again while the stack is running
supabase stop         # stops services; does NOT reset the database
```

Ports come from `supabase/config.toml` and match the CLI's documented defaults:

| Service | Port (config.toml) |
| --- | --- |
| API gateway / Auth | 54321 |
| Postgres | 54322 |
| Shadow database | 54320 |
| Studio | 54323 |
| inbucket (local mail catcher; called Mailpit in the CLI output) | 54324 |

Postgres connection string, as documented by the CLI guide (SET2):
`postgresql://postgres:postgres@127.0.0.1:54322/postgres`.

`supabase stop --no-backup` deletes local schema and data changes. It is not part of this
setup path.

### 3c. Apply the five existing migrations

```bash
supabase db reset       # recreates the local Postgres container, applies ALL migrations, then seeds
```

Per the CLI reference (SET4), `supabase db reset` "recreates the local Postgres container and
applies all local migrations found in `supabase/migrations` directory", and if test data is
defined in `supabase/seed.sql` it is seeded after the migrations. The five migrations apply in
filename order:

| Migration | What it does |
| --- | --- |
| `202611150001_init_extensions.sql` | `pgcrypto` (uuid generation), `citext` (case-insensitive email), `pg_trgm` (trigram food-name search) |
| `202611150002_core_schema.sql` | Nutrient registry, profiles/preferences/consents, diary days + entries + totals, versioned food catalogue (`foods`, `food_nutrients`, `food_servings`, `food_catalogue_versions`), import staging, custom foods, recommendation responses, guest migrations, audit log, account-deletion jobs |
| `202611150003_rls.sql` | Enables RLS on every table; owner-scoped policies on private tables; published-catalogue read policies; `audit_log` restricted to `service_role`; no client write policies on catalogue or server-materialized tables |
| `202611150004_ownership_immutability.sql` | Composite owner foreign keys, a trigger that validates custom-food ownership and catalogue existence, and a trigger that blocks mutation of the immutable snapshot/provenance columns |
| `202611160005_meal_reminders.sql` | The v5 meal-reminder schema (additive; modifies nothing that already exists): 11 tables — `reminder_consent_policies`, `reminder_schedules`, `reminder_meals`, `reminder_preferences`, `reminder_plans`, `reminder_occurrences`, `reminder_outbox`, `reminder_outbox_attempts`, `reminder_occurrence_actions`, `education_entries`, `timing_constraints` — with owner-scoped RLS, transitive ownership, stable occurrence/delivery key uniqueness and server-only write paths |

Inspect what the database thinks was applied:

```bash
supabase migration list                 # local migration files + local migration history
supabase migration list --linked        # history of the linked hosted project (needs `supabase link`)
```

`supabase migration list` is documented to list the migration files next to the migration
history of the target database, defaulting to the local database (SET3). **The installed CLI
2.122.0 has no `--remote` flag** — see §3d and §11.3.

### 3d. Applying the same migrations to the hosted project (separate decision)

The installed CLI 2.122.0 has **no `--remote` flag**. The target flags are `--linked`
(the linked project), `--local`, `--db-url` and `--project-ref`. Validate first,
then let the owner apply:

```bash
supabase db push --linked --dry-run   # prints the migrations that WOULD be applied; applies nothing
```

Read that list before anything else. Only then, as a **separate owner-run step**,
apply the same migrations to the linked project:

```bash
supabase db push --linked              # OWNER ACTION — writes to the hosted database
```

This is **not** part of the setup path and is deliberately left out of the checklist: it
writes to a hosted database. Only run it after the local stack has been verified (§5) and
after the owner has decided the hosted project is the right target. The dry run is safe to
repeat; the apply is not.

---

## 4. Step 4 — Seed the verified catalogue

`supabase/seed.sql` is the seed file, and `supabase db reset` applies it automatically after
the migrations. To apply it by hand against a running local database:

```bash
psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -f supabase/seed.sql
```

What the seed contains (verified by reading the file):

- **10 nutrients** with FDA general Daily Values as the reference: `energy` (no DV), `protein`,
  `fiber`, `calcium`, `iron`, `magnesium`, `vitaminC`, `vitaminD`, `vitaminB12`, `folateDfe`.
  The `unit` and `category` values are constrained by the schema in
  `202611150002_core_schema.sql`.
- **One catalogue version** `usda-sr-legacy-2018-04-v1`, source `usda-sr-legacy-csv`,
  `source_url` pointing at the official USDA download page, `status = 'published'`,
  `published_at = now()`.
- **28 foods**, each with `external_id` (`usda-<fdcId>`), the numeric `fdc_id`, name, qualifier,
  `source = 'usda'`, a trigram/TSV search vector, up to 10 nutrient rows with
  `amount_per_100g`, and household servings plus a `100 g` serving.

Two properties of the seed that matter operationally:

1. **It is idempotent.** Foods use `on conflict (catalogue_version_id, external_id) do nothing`;
   nutrients use `on conflict (id) do nothing`; `food_nutrients` upserts on
   `(food_id, nutrient_id)`; servings are inserted only when the label does not already
   exist. Re-running the seed is safe.
2. **`amount_per_100g` NULL means "unknown", 0 means "reported zero".** The schema comment in
   `202611150002_core_schema.sql` states this, the pgTAP suite asserts it
   (`food_nutrients null preserved`), and the frontend enforces the same rule in
   `src/lib/nutrition.ts` and `src/data/foods.ts`. **Never rewrite a NULL as 0 during
   ingestion** — that is the app's central data-integrity invariant.

`published_at = now()` means the catalogue is visible to clients through the published-catalogue
RLS policies as soon as the seed has run.

---

## 5. Step 5 — RLS / tenant-isolation verification (honest current status)

### Status right now: NOT EXECUTED

`supabase/tests/rls_tenant_isolation.sql` has **never been executed in this environment**,
and the same is true of `supabase/tests/rls_meal_reminders.sql`, the five migrations and the
seed. The blocker is the missing
container runtime, recorded in [`testing.md`](testing.md) and
[`works-vs-placeholders.md`](works-vs-placeholders.md). **This guide therefore asserts nothing
about RLS correctness.** The only executed verification in this repository today is
`npm test` (the Vitest unit tests), which does not prove RLS behaviour.

### What the owner runs once a container runtime is installed

```bash
supabase start && supabase db reset && supabase test db
```

`supabase test db` executes the pgTAP tests against the local database and requires the local
stack to be running (SET3). Per the command's own reference entry (SET28), it runs `pg_prove`
in a container with the unit-test files volume-mounted from the **`supabase/tests`** directory,
accepting `.sql` or `.pg` files — which is exactly where
`supabase/tests/rls_tenant_isolation.sql` **and** `supabase/tests/rls_meal_reminders.sql`
already live. As an alternative, run each file directly with `psql` against the local
database.

### What the suites cover (read the files for the assertions)

There are **two** pgTAP files in `supabase/tests/`:

| File | Size | Covers |
| --- | --- | --- |
| `rls_tenant_isolation.sql` | 221 lines of real pgTAP assertions, not comments | The diary/catalogue/consent tables (below) |
| `rls_meal_reminders.sql` | 350 lines, 62 real pgTAP assertions, not comments | The v5 reminder tables: anon sees no rows on any reminder table; cross-owner SELECT/UPDATE/DELETE is impossible; spoofed owner inserts fail WITH CHECK; ownership transitivity owner → schedule → meal → occurrence → outbox; clients cannot write plans, outbox rows or attempts, and cannot mark a delivery successful; consent-version enforcement (forged version, wrong owner, no schedule); stable occurrence-key and delivery-key uniqueness (23505); at most one snooze per occurrence (23505); plan-snapshot immutability (42501); registry entries are server-only and only approved ones are readable; promotion requires a named reviewer and a server role; deletion cascades the whole scheduling state |

Both files are **written but never executed** — they are real assertions, and they are
unproven. The reminder suite also states this in its own header comment.

`rls_tenant_isolation.sql` groups are:

| Group | Assertions |
| --- | --- |
| Anon role | 0 rows on every private table; can read published foods; cannot read or insert `audit_log` (expects SQLSTATE 42501) |
| Cross-owner isolation | User A cannot SELECT / UPDATE / DELETE user B's diary entries, custom foods, diary days, totals, recommendation responses, guest migrations, deletion jobs or consents |
| Spoofed writes | A forged `owner_id` INSERT fails the WITH CHECK (42501) |
| Catalogue write denial | `authenticated` cannot insert into `foods`, `food_nutrients`, `food_servings`, `food_catalogue_versions` (42501) |
| Server-only tables | `authenticated` cannot insert into `recommendation_responses` (42501) |
| Idempotency | Duplicate `(owner_id, client_entry_id)` raises a unique violation (23505) |
| Optimistic concurrency | A stale `edit_version` update affects 0 rows |
| Null semantics | `food_nutrients.amount_per_100g` NULL survives the round trip |
| Transitive ownership | A cannot reference B's diary day or B's custom food even with A's own `owner_id` (23503) |
| Snapshot immutability | Client UPDATE of `food_name` or `per_100g_snapshot` is rejected (42501) |
| Service-role boundary | `service_role` can read and write `audit_log` |

Record the result (pass/fail counts, date, CLI and Postgres versions) in
[`testing.md`](testing.md) **after** running it. Until then, the correct statement is the one
already written there: not executed.

---

## 6. Step 6 — Auth providers: console configuration (activation is not claimed)

`supabase/config.toml` already contains the provider blocks for Apple and Google with
`enabled = false` and empty credentials, plus `site_url = "http://localhost:5173"` and the
redirect allowlist `http://localhost:5173/auth/callback` and
`http://127.0.0.1:5173/auth/callback`. The Vite dev server is pinned to port 5173 with
`strictPort: true` (`vite.config.ts`), so those values line up.

Everything below is **configuration documentation**. Editing `supabase/config.toml` is a
config change outside this worker's allowlist, and **no provider is enabled by this guide**.
No sign-in flow has been exercised against a hosted project.

### 6a. Email magic link / email OTP

Verified from Supabase's passwordless email documentation (SET5, page updated 2026-11-06):

- Magic Links are a passwordless sign-in where the user clicks a link sent to their email.
  They work only with email addresses and are one-time use only. Email authentication methods,
  including Magic Links, are enabled by default.
- Email OTPs are the six-digit-code variant and share the implementation with Magic Links;
  they are also enabled by default. By default a user can request an OTP once every 60
  seconds, and codes expire (the documentation states an expiry of one hour).
- The client call is `signInWithOtp({ email, options: { emailRedirectTo, shouldCreateUser } })`.
  Setting `shouldCreateUser: false` prevents automatic sign-up for an unknown address.
- For a PKCE flow the Magic Link template must point at a `/auth/confirm` route carrying the
  token hash, and the app exchanges it with `verifyOtp({ token_hash, type: 'email' })`.
  **That callback route does not exist in `src/` yet** — it is Phase 1 frontend work.

Local testing note: the local stack catches outbound mail on the inbucket port 54324
(`supabase/config.toml`); a hosted project needs SMTP configuration in the dashboard before
real email is deliverable. No SMTP provider is selected or configured here.

### 6b. Redirect URLs (hosted project)

Verified from Supabase's redirect-URL documentation (SET6, page updated 2026-10-30):

- Redirect URLs are controlled from the dashboard's URL Configuration page. The **Site URL**
  is the default redirect when the code passes no `redirectTo`, and it matters for email
  confirmations and password resets.
- Wildcards are supported (`*`, `**`, `?`, character classes) for preview deployments; the
  docs recommend setting the exact redirect path for the site URL in production.
- Values needed for Bloom: the production app origin and its `/auth/callback` route, plus
  `http://localhost:5173/**` for local development.

### 6c. Apple

Verified from Supabase's Sign-in-with-Apple documentation (SET7). The web OAuth flow needs,
in the Apple Developer console:

1. **Team ID** (10-character alphanumeric identifier) → `APPLE_TEAM_ID`.
2. **App ID** for the app, with Sign in with Apple enabled in Capabilities.
3. **Services ID** for the web sign-in → `APPLE_CLIENT_ID`.
4. **Website URLs** on the Services ID set to the Supabase project domain
   (`https://<project-ref>.supabase.co`), with the redirect URL
   `https://<project-ref>.supabase.co/auth/v1/callback`. `supabase/config.toml` already
   carries the local equivalent, `http://localhost:54321/auth/v1/callback`.
5. A **signing key** (`.p8`) → `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY_PATH`. Keep the `.p8`
   outside this repository.
6. A generated **client secret** entered in the Supabase dashboard's Apple provider page.
   The docs state the secret must be regenerated every 6 months using the signing key, and
   recommend a recurring reminder. That rotation is an owner responsibility.

Two behaviours worth knowing before enabling it: Apple's identity token does not include the
user's full name on subsequent sign-ins (the name is only provided on the first sign-in), and
Supabase's dashboard page notes that the Apple provider page is where the client IDs are
registered — the Services ID must be listed **first** if a native App ID is also used, because
the web flow uses the first entry.

### 6d. Google

Verified from Supabase's Google-auth documentation (SET8):

1. In the Google Auth Platform console, create an OAuth client of type **Web application**.
2. **Authorized JavaScript origins**: the app's URL (for local development,
   `http://localhost:5173`; the docs say to remove the local entry when going to production).
3. **Authorized redirect URIs**: the Supabase project callback URL — for local development
   `http://127.0.0.1:54321/auth/v1/callback`; for a hosted project,
   `https://<project-ref>.supabase.co/auth/v1/callback`.
4. Add the client ID and client secret on the Supabase dashboard's Google provider page →
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the local env file (the names
   `.env.example` defines).
5. For local development the docs show the pattern of keeping the secret in an environment
   variable referenced from `supabase/config.toml` (`secret = "env(SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET)"`).
   That is the **dashboard provider page's own** environment-variable name — a different
   namespace from this repository's `.env.example` names — and it edits
   `supabase/config.toml`, which this guide does not do.

### 6e. Account-linking posture (unchanged)

[`contracts.md`](contracts.md) records the deliberate product policy: Bloom does not merge
accounts by email unless the app itself wrote that email, and Apple's private-relay
addresses must never auto-merge two accounts. `supabase/config.toml` keeps
`enable_manual_linking = true` and `enable_anonymous_sign_ins = false`. Nothing in this
guide changes that posture, and the existence of a documented configuration mechanism to
*prevent* Supabase's automatic linking is still marked UNVERIFIED in
[`contracts.md`](contracts.md).

---

## 7. Step 7 — Planned server routes for food search and barcode lookup (to be built)

**None of the files in this section exist.** They are the intended shape for the later
builder, consistent with the server-side ingestion layer in [`architecture.md`](architecture.md)
and the Phase 3 ingestion plan in [`phase-plan.md`](phase-plan.md). A later reconciliation
pass will align the exact paths after the schema builder runs; the paths below are proposals,
not commitments.

### 7a. The boundary

```
browser ──(publishable key only)──▶ our server route / Edge Function ──(secret key)──▶ Postgres
                                              │
                                              └──(USDA_API_KEY)──▶ api.nal.usda.gov
                                              └──(User-Agent)────▶ world.openfoodfacts.org
```

The USDA key and the `service_role` key must never reach the browser. The catalogue tables
are already read-only to clients by design: `supabase/migrations/202611150003_rls.sql`
grants no `anon`/`authenticated` write policies on `foods`, `food_nutrients`,
`food_servings` or `food_catalogue_versions`, so catalogue writes are `service_role` only.

### 7b. Intended paths (proposed — to be created by the later builder)

| Proposed path | Purpose |
| --- | --- |
| `supabase/functions/food-search/index.ts` | Server-side food search over the published catalogue, plus optional live USDA search when a catalogue miss occurs. Reads `USDA_API_KEY` from the function environment |
| `supabase/functions/barcode-lookup/index.ts` | Barcode → product lookup proxy. Normalises the GTIN, queries the catalogue first, then (only if enabled) the USDA Branded `gtinUpc` path and/or the Open Food Facts fallback. Applies its own rate limiting and caching |
| `supabase/functions/.env` | **Local** secrets file, loaded by the local stack on `supabase start` (SET10). Must be gitignored — see §2b |
| `backend/src/food-search.ts`, `backend/src/barcode.ts` | If the search/lookup logic is implemented in the shared `backend/` package rather than in Edge Functions |

### 7c. Edge Function facts the builder needs (verified)

- Edge Functions run on the Supabase Edge Runtime, a Deno-compatible TypeScript runtime;
  functions are `.ts` files exporting a handler; `supabase functions serve` runs them locally
  with production-like parity, and they can be deployed from the dashboard, the CLI or MCP
  (SET9).
- Cold starts are possible, so functions should be short-lived and idempotent; long-running
  jobs belong in background workers (SET9).
- Secrets: locally from `supabase/functions/.env`; remotely with `supabase secrets set`
  (individually or with `--env-file`), and they become readable without a redeploy (SET10).
  Supabase's key guidance (SET1) is to use the `@supabase/server` SDK inside a function rather
  than reading the key out of the environment by hand.
- On a hosted project the secret key is the one to use for privileged work; the publishable
  key must not be used for server-to-server calls (SET1).

### 7d. USDA ingestion rules that apply to any builder

- The FoodData Central API guide (SET13) requires a data.gov API key on every request, and
  states the key holder must keep it out of public places; keys found in public repositories
  are deactivated.
- Default limit is 1,000 requests per hour per IP address, and exceeding it returns HTTP 429
  and temporarily blocks the key for an hour. Every response carries `X-RateLimit-Limit` and
  `X-RateLimit-Remaining` headers (SET13). The `DEMO_KEY` used in documentation examples is
  limited to 30 requests per hour and 50 per day (SET13) — it is for exploration only.
- Ingestion should stage into `food_import_staging` (the table already exists), validate,
  then publish a new `food_catalogue_versions` row — never mutate a published version in
  place. `diary_entries.per_100g_snapshot` keeps history stable across catalogue updates.

---

## 8. Step 8 — Reminders: in-app preview versus real push

These are two different things, and the repo currently delivers neither.

**What exists:** the approved design, the database schema and the typed contracts.
[`meal-reminder-system-plan.md`](meal-reminder-system-plan.md) is the approved plan;
[`meal-reminder-contracts.md`](meal-reminder-contracts.md) is the implemented contract.
The plan's §6.12 transport table records the capabilities honestly:

| Transport | Capability in the plan | Background delivery |
| --- | --- | --- |
| `browser_local` | `preview_only` | No |
| `ios_local` | `unavailable` (no native app exists; native iOS is Phase 6 in `phase-plan.md`) | No |
| `server_push` | `unavailable` (needs a push provider) | No |

**What now exists in the repository** (written, **never executed** — no container
runtime, §5):

| Thing | Where | State |
| --- | --- | --- |
| Reminder schema | `supabase/migrations/202611160005_meal_reminders.sql` | Written (11 tables, owner-scoped RLS). **Never executed** |
| Reminder pgTAP suite | `supabase/tests/rls_meal_reminders.sql` | Written (62 assertions). **Never executed** |
| Typed contracts + pure planner | `backend/reminders/` | Written and unit-tested |

**What still does not exist:** no `supabase/functions/notification-dispatcher/`, no
`notification-dispatcher/cron.sql`, no outbox dispatcher, no Edge Function, no push
provider, no APNs/WebPush credential.

**Consequences for setup:**

1. **Nothing needs to be configured for reminders today.** No APNs key, no FCM credential, no
   VAPID key pair, no push subscription table. `push_subscriptions` in the plan is explicitly
   blocked until a provider is chosen.
2. **The migration and the pgTAP file already exist** (`202611160005_meal_reminders.sql`
   and `rls_meal_reminders.sql`); they were written but never run. The plan's §8.3 still
   lists `supabase/functions/notification-dispatcher/` and
   `supabase/functions/notification-dispatcher/cron.sql` as *to be created by the later
   builder* — those two do not exist.
3. **Honest UI wording is part of the design, not decoration.** A transport in `preview_only`
   may render the exact notification payload in-app and must label it as a preview; it may
   never display "sent", "scheduled" or "delivered". An in-app preview and a real APNs/WebPush
   delivery must be visually distinct.
4. **Opt-in gate.** The plan requires both a saved schedule and a current, non-revoked
   `consents` row (`consent_type = 'meal_reminders'`) before any permission prompt, any
   outbox row, or any "you'll be reminded" wording.

No part of the reminder plan is executed by this guide, and the reminder schema is not
applied by it either.

---

## 9. Step 9 — Backups, export, deletion, and connection checks

Proportional to what this project actually is: a personal nutrition diary with a
28-food catalogue.

### 9a. Backups and export (hosted dev project)

- Automated daily backups are documented for Pro / Team / Enterprise projects (SET11). The
  Free plan is not covered by them, and the same page recommends that free-tier projects
  export their data with the Supabase CLI `db dump` command and keep off-site copies.
- Manual export (owner action, run on a schedule). **Write the dump outside this repository:**

  ```bash
  supabase db dump -f ../bloom-backup.sql            # schema + data to a file outside the repo
  supabase db dump --data-only -f ../bloom-data.sql  # data only, to a file outside the repo
  ```

  **Caution:** the CLI documentation's own example writes a data-only dump straight to
  `supabase/seed.sql`. Doing that here would **overwrite the hand-curated
  `supabase/seed.sql`** in this repository. Never redirect a dump into `supabase/seed.sql`.
- Deleting a project permanently removes its data, including backups (SET11) — irreversible.

### 9b. Export and deletion features in the product (not wired)

- The schema already has `account_deletion_jobs` (queued / running / completed / failed) and
  `guest_migrations`, and `custom_foods` / `diary_entries` use soft delete via `deleted_at`
  with hard delete reserved for `service_role` retention jobs.
- The **service endpoints** for export, account deletion and guest migration are listed in
  [`contracts.md`](contracts.md) but are not implemented; `phase-plan.md` puts export/delete
  and the deletion job in Phase 5. `works-vs-placeholders.md` records them as needing
  frontend and server wiring.
- Do not describe account deletion, data export or guest migration as working.

### 9c. Connection checks

```bash
supabase status                                   # URLs + local keys while the stack runs
psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -c "\dt public.*"
open http://127.0.0.1:54323                      # Studio
curl 'http://127.0.0.1:54321/rest/v1/foods?select=name&limit=3' \
     -H "apikey: <publishable key>"               # expect published-catalogue rows only
```

The last check is meaningful: RLS should return only foods whose catalogue version is
`published`, and zero rows from every private table when called with an anonymous key. It
proves the policies are *applied*; it does not replace the pgTAP suite in §5.

---

## 10. Owner checklist

Ordered, and each item is something only the owner can do. Safe placeholders only.

1. **Create a separate dev Supabase project** in the dashboard, with a database password
   stored in a password manager. Note the project ref. (The CLI's `supabase projects create`
   takes the password as a `--db-password` argument, so it is not the recommended route here —
   §1b.) Recommendation: **do not purchase a plan**; the Free plan is sufficient for this
   phase. Be aware free projects are paused after a week of inactivity and have no automated
   daily backups.
2. **Copy the project URL and the keys** into a local, untracked env file:
   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` from
   the dashboard's API Keys section; `SUPABASE_SERVICE_ROLE_KEY` from the same page (secret
   key — server only). Decide whether to use the new short publishable/secret keys or the
   legacy `anon`/`service_role` JWTs; the existing variable names accept either.
3. **Confirm the `.gitignore` rules are still in place** before creating any env file. They
   now cover `.env`, `.env.*` (including `.env.local`), `*.p8`, `*.key`, `supabase/.temp/`
   and `supabase/functions/secret.env`, while `.env.example` stays committable (§2b) —
   verified with `git check-ignore` on 2026-11-16. Nothing to add unless the rules change.
4. **Register the USDA API key** for the server-side ingestion path and put it in
   `USDA_API_KEY` in the untracked env file only. `USDA_API_BASE_URL` stays as the existing
   placeholder.
5. **Install a container runtime** (Docker Desktop, Orbstack, Podman or colima) so the local
   Supabase stack can run. This is the blocker recorded in `testing.md`.
6. **Run the local stack** with `supabase start`, then `supabase db reset` to apply the five
   existing migrations and `supabase/seed.sql`, then `supabase migration list` to confirm
   what the database recorded.
7. **Run the pgTAP suites**: `supabase start && supabase db reset && supabase test db` — this
   runs both `supabase/tests/rls_tenant_isolation.sql` and
   `supabase/tests/rls_meal_reminders.sql` — and write the result (pass/fail counts, date,
   versions) into `docs/backend/testing.md`. Until this is done, RLS remains unexecuted and
   unclaimed.
8. **Configure the auth providers in the hosted dashboard** (documentation only until then):
   - Email: confirm the Site URL and the redirect allowlist; note that email OTP needs SMTP
     configured for real delivery.
   - Apple: App ID → Services ID → website URL `https://<project-ref>.supabase.co` → redirect
     `https://<project-ref>.supabase.co/auth/v1/callback` → signing key `.p8` (stored outside
     the repo) → generated client secret; set a recurring reminder to regenerate the secret
     every 6 months.
   - Google: Web-application OAuth client; authorized JavaScript origin = the app URL;
     authorized redirect URI = the Supabase callback URL; add the client ID and secret to the
     dashboard provider page.
9. **Decide the backup routine** for the free-tier dev project: schedule `supabase db dump`
   to a file outside the repository (never overwriting `supabase/seed.sql`).
10. **Nothing else is needed for this phase.** No push provider, no APNs/WebPush keys, no paid
    USDA dataset, no deployment, and no `supabase db push --linked` — the hosted project stays
    empty until the local stack has been verified and the owner decides otherwise. If that
    decision is made, dry-run first (`supabase db push --linked --dry-run`), then apply as a
    separate owner step (§3d).

---

## 11. Contradictions, gaps and open items found while writing this guide

Recorded rather than silently worked around.

1. **`.gitignore` did not cover env files — now fixed.** This was recorded when the guide
   was first written: `docs/backend/env-setup.md` calls `.env.local` "gitignored" while the
   repository's `.gitignore` did not list it. The repository now carries the rules
   (`.env`, `.env.*`, `!.env.example`, `*.p8`, `*.key`, `supabase/.temp/`,
   `supabase/functions/secret.env`), verified with `git check-ignore` on 2026-11-16 — see
   §2b. The gap is closed; nothing here depends on it any more.
2. **Supabase key deprecation.** The `anon`/`service_role` names in `.env.example` map to
   legacy JWTs that Supabase says are being deprecated by the end of 2026 in favour of
   `sb_publishable_…` / `sb_secret_…`. The variable names are unaffected; only the pasted
   value changes. This repository has not chosen a side, and nothing here requires it to.
3. **CLI version drift — the installed CLI has no `--remote` flag.** The installed CLI is
   `2.122.0`; the CLI itself reports `v3.2.0` as available. Verified against the installed
   binary on 2026-11-16: `supabase db push` and `supabase migration list` accept `--linked`,
   `--local`, `--db-url` and `--project-ref` (plus `--dry-run` and `--include-all` for
   `db push`), and **there is no `--remote` flag on either command**. This guide's commands
   are written against the installed major version. The earlier text in this document
   described `--linked` / `--remote` as "deprecated in favour of `--remote`"; that was
   garbled and is withdrawn. The `v3.2.0` banner the CLI prints is **informational, not a
   gate** — no CLI update is required for any work described here, and updating remains a
   separate, unapproved action.
4. **Free-tier pause + no automated backups.** Both are consequences of the free tier, not
   defects; they are in the checklist so the owner is not surprised.
5. **No frontend Supabase client yet.** `src/` does not read `import.meta.env`, and
   `@supabase/supabase-js` is absent from `package.json`. Steps 2 and 6 prepare values that
   the app cannot yet consume; Phase 1 in `phase-plan.md` is the code work.
6. **A source column cannot yet carry an Open Food Facts origin.** `foods.source` is
   constrained to `('usda','label')` in `202611150002_core_schema.sql`, and the frontend type
   is `"usda" | "label"`. If a barcode fallback ever ships with its own provenance, that
   requires a schema migration and a type change — a later, separately-approved change. See
   [`food-data-and-barcodes.md`](food-data-and-barcodes.md) §4.
7. **Auth activation is unclaimed.** §6 describes console configuration only. No provider is
   enabled in this repository, and no sign-in has been exercised.
8. **The reminder schema exists but has never run.** `202611160005_meal_reminders.sql` and
   `supabase/tests/rls_meal_reminders.sql` are written and **not executed** — there is no
   container runtime on this machine. §5 and §8 record this; there is no RLS or reminder
   runtime proof anywhere in this guide.

---

## 12. Sources

Full records — URL, publisher, access date, retrieval status, what each source supports —
are in [`setup-sources.json`](setup-sources.json). All sources were accessed on **2026-11-16**.

Two entries are flagged as **not verified** and are deliberately not relied on for any claim:
the GS1 GTIN landing page (`SET26`), whose content is JavaScript-rendered and could not be
extracted, and the Open Food Facts wiki page on barcode normalisation (`SET27`), which is
behind an anti-bot challenge. Where a fact about GTIN structure is used, it comes from
sources that could actually be read (SET20, SET21, SET22) and is labelled accordingly.

No statement in this guide is a production-readiness, security-compliance, privacy-compliance
or legal-compliance claim, and no regulatory determination is made or implied.
