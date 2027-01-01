# mike-mcp

Log food, read your training and get coached with your own AI. `mike-mcp` is a remote [Model Context Protocol](https://modelcontextprotocol.io) server that lets any MCP-capable agent (Claude, ChatGPT, Cursor, Claude Code or your own client) write meals to a person's Mike food diary.

A person sends their agent a meal photo. The agent works out the foods and grams, then calls Mike's tools. Mike matches each food against its USDA catalogue and writes it to the person's diary, which syncs to the Mike iPhone app. Mike tracks all 28 vitamins and minerals for each entry.

The photo is read by the agent, not by Mike. Mike only receives food names and grams.

## Tools

| Tool | What it does |
| --- | --- |
| `get_portion_references` | Read a bundled grid of four weighed Nutrition5k photos, macros, scale cues and sources. Available to all connections within the read budget. |
| `search_foods` | Find USDA catalogue entries that match a food name, and return their ids. |
| `log_meal` | Write one or more foods, with grams or servings, to the person's diary in one call. Takes the agent's own calorie, macro and micro estimate for foods Mike does not have, plus a `source` (photo, label, text, voice) and a short `note`. Estimates stay in the diary by default. Set `save_as_custom_food: true` per item (or on `quick_log`) only on explicit request, then ask if the person wants to take a picture of it. Pass a `request_id`, and reuse it when retrying the same call: a replay returns the original result with `already_logged: true` and logs nothing twice. |
| `quick_log` | Write one entry with calories and any macros or micros exactly as given, with no catalogue match. Missing nutrients stay unknown. |
| `get_day` | Read one day: each entry with calories, macros and notes, totals, targets and gaps, and all 28 micronutrients on request. |
| `get_nutrition_history` | Read up to 92 days: calories and macros per day, unlogged days, the average day against targets, average micronutrients and the trend. |
| `get_targets` | Read the person's daily nutrient targets. |
| `get_profile` | Read the person's goal, age, height, weight, activity and diet. Needs `profile:read`. |
| `delete_entry` | Remove one diary entry by id. Deleting it again succeeds with `already_deleted: true`. |
| `undo_last` | Remove the most recent `log_meal` or `quick_log` call the agent made, as one batch (every food in that meal). |
| `list_workouts` | Read finished workouts in a date range, with every set. |
| `get_workout_details` | Read one workout in full, with the records it set. |
| `get_exercise_history` | Read one exercise workout by workout, with estimated one-rep max. |
| `get_personal_records` | Read the best sets for every exercise. |
| `list_routines` | Read the routines (plans) the person built. |
| `get_active_workout` | Read an in-progress session and its version. Optional `exercise_search` looks up catalogue IDs. |
| `edit_active_set` | Add, change, complete, reopen or remove a set. |
| `edit_active_exercise` | Add, swap, remove or reorder lifts and change exercise or session notes. |
| `get_workout` | Read the one workout summary the person explicitly shared with this connection. |
| `log_workout` | Queue one short strength workout for today for the person to review in the Mike app. Pass a `request_id`; a replay with the same `request_id` and text returns `already_queued: true` and never overwrites a pending workout. |

None of the tools checks for a Mike subscription.

For the exact instructions an agent should follow, see [docs/agent-instructions.md](./docs/agent-instructions.md).

## Rules for agents

Mike sends these rules to every agent when it connects. They are short on purpose, so any MCP client can follow them.

1. **Log a whole meal in one `log_meal` call**, with every food in `items`. Do not search first: `log_meal` matches food names itself. Use `search_foods` only if `log_meal` returns `unresolved_items`.
2. **Always send a `request_id`.** After a network error, retry **once** with the **same** `request_id`. Never change it for the same meal.
3. **Do not read the diary after every log.** `log_meal` returns the day's totals. Call `get_targets` at most once per conversation.
4. **Keep calls few.** About 5 tool calls per message at most. No polling and no loops.
5. **Respect limits.** On a `rate_limited` result, stop, tell the person, and wait `retry_after` seconds.
6. **Photos stay with the agent.** The agent names the foods and estimates grams. Send names and grams only, never the image.
7. **Proposed workouts require review.** The history tools work only while the person saves workouts to their account. `get_workout` reads only the one summary the person chose to share. `log_workout` queues one short, typed workout for today (for example "Bench press 3x8 60kg") for the person to review in the Mike app; nothing is saved to their training until they approve it. Always send a `request_id`, retry once with the same one, and never queue another while one is waiting.

## Authentication

- **OAuth 2.1** with **PKCE** (S256) for every client. Clients do not need a pre-shared key.
- **Dynamic client registration**, so an MCP client can register itself the first time it connects.
- **Sign-in through Supabase**: Apple, Google, or an email one-time code. The consent page is served from `src/ui/`.
- **Scopes**:
  - `diary:write`: log food to the person's Mike diary.
  - `diary:read`: see the logged food and the person's targets.
  - `profile:read`: see age, height, weight, goal and diet.
  - `workout:read`: see workouts the person saves to their account, and the one summary they explicitly share with the connection.
  - `workout:live` allows reading and immediately editing the current session while workout saving is enabled. Reconnect to opt in. Only act on explicit requests. Use the session ID and version returned by the last read or edit. After a conflict or uncertain response, read again before deciding whether a change is still needed.
  - `workout:write`: suggest one workout at a time for the person to review in Mike.
- **The profile and workout scopes are opt-in.** A client that omits `scope` gets the diary scopes only (`diary:read`, `diary:write`). The others are granted only when the client requests them and the person checks each requested permission, and existing grants are never widened when new scopes are added.
- People can see and revoke connected agents in **Mike → Profile → Connect an agent** (in app builds that set `VITE_AGENT_MCP_URL`), or remove the connector in their AI app.

## Workout history (opt-in)

Workouts live on the person's device. If they turn on **Save workouts to your account** (Train settings in the app), the app keeps a copy of finished workouts, routines and custom exercises in `workout_items` (`supabase/migrations/20261222010000_workout_sync.sql`), and the history tools read it as the signed-in person, under row level security.

- Two permissions are needed: the connection's `workout:read` scope and the person's switch. Off answers `workout_history_off`; a database without the tables answers `workout_history_unavailable`.
- Turning the switch off deletes the account copy in the same transaction, so agents lose access at once.
- Workouts from Apple Health are never copied. Volume and personal records use the app's own functions (`src/lib/train`).

## Workout exchange (device-local)

Mike can also carry two small workout values per connection, both stored encrypted in that grant's `GrantVault` Durable Object (bound to the vault id, deleted on revoke).

- the ONE workout summary the person explicitly chose to share, so the agent can read it with `get_workout`;
- the ONE typed workout an agent queued with `log_workout` for the person to review, approve or discard in the app.

The app talks to the grant's vault through the same `/api/grants` handler, with its own verified Supabase JWT. The grant must belong to that person, and the grant's own scope is checked:

| Request | Body | Required grant scope | Result |
| --- | --- | --- | --- |
| `GET /api/grants/:id/workout` | — | `workout:write` | `200 { "pending": { "request_id": string, "text": string } \| null }` |
| `PUT /api/grants/:id/workout` | `{ "summary": string }` | `workout:read` | `204`; 1–4000 chars after trimming, an empty summary clears sharing |
| `DELETE /api/grants/:id/workout` | `{ "request_id": string }` | `workout:write` | `204`; discards only the matching pending workout, `409` if another request is waiting |

- `get_workout` requires `workout:read` and spends one read from the connection's daily budget. It returns `{summary}` or `{summary: null}` and never exposes a pending workout, the diary or training history.
- `log_workout({request_id, text})` requires `workout:write` and spends one write only when a new request is queued. The vault also retains the last 64 reviewed request IDs encrypted to prevent replay after review. `text` is 1–500 characters and `request_id` is 8–64 safe characters (letters, digits, `_`, `-`), like `log_meal`'s. It queues one pending workout and never overwrites: a retry with the same `request_id` and text returns `already_queued: true`; the same `request_id` with different text is `request_id_reused`; a different `request_id` while one is waiting is `pending_exists`.
- Every `/api/grants/*` answer carries `cache-control: no-store`, and CORS allows only the app's WebView origins (`capacitor://localhost`, `https://localhost`, `http://localhost:5173`). Revoking the grant clears both workout values.

## Local development

Requirements: Node.js 20 or later, and a Cloudflare account for deploys.

```bash
cd services/mike-mcp
npm install
npx wrangler dev
```

The server listens on `http://localhost:8787/mcp` by default.

To try the tools without an agent, run the MCP Inspector and connect it to that URL:

```bash
npx @modelcontextprotocol/inspector
```

Local secrets go in `.dev.vars`, which is git-ignored. Never commit it.

## Deploy

Live at **https://mike-mcp.bootsphotography1.workers.dev/mcp** (Workers Free plan). `wrangler.jsonc` holds the public settings: `SUPABASE_URL`, `PUBLIC_BASE_URL`, `SIGNIN_METHODS` and the KV namespace id.

```bash
cd services/mike-mcp
# Needs a Cloudflare API token with the "Edit Cloudflare Workers" template.
export CLOUDFLARE_API_TOKEN=...   # never commit it
npx wrangler deploy               # secrets persist between deploys
# First deploy only: pass the two secrets in a git-ignored JSON file, then delete it.
#   npx wrangler deploy --secrets-file secrets.json   # {"SUPABASE_ANON_KEY": "<publishable key>", "TOKEN_ENC_KEY": "<openssl rand -base64 32>"}
```

Supabase Auth must allow `${PUBLIC_BASE_URL}/callback` as a redirect URL.

`SIGNIN_METHODS` lists the sign-in options the consent page offers. Add one only when Supabase can serve it:
- `apple` (on) uses web Sign in with Apple: Services ID `com.bootsphotography.Mike.web` (return URL `https://lunogrxfxqgvblyarchc.supabase.co/auth/v1/callback`), listed first in Supabase's Apple client IDs, before the app's bundle ID `com.bootsphotography.Mike`, which keeps native sign-in working. The client secret is a JWT signed with Sign in with Apple key `2NBCDW26VG` (team `DB7Z964WPV`). Apple caps it at six months; **the current one expires 2027-06-07**, so regenerate it and update Supabase before then.
- `email` needs custom SMTP (Supabase's built-in sender only mails team members, 2 an hour) and the code `{{ .Token }}` in the magic-link email template.

## Runs on the Workers Free plan

Mike's server runs on the Workers Free plan: no paid product is required. It uses only the Workers, Durable Objects (SQLite) and KV features that the Free plan includes. Upgrade to Workers Paid ($5 a month) only when a trigger below is reached.

### Budget

An **active user** is a person who uses their agent on a given day. The estimates assume 3 meals logged a day (3 `log_meal` calls), about 14 tool calls, about 21 MCP HTTP requests (tool calls plus session setup), about 70 Durable Object requests (each budget check, vault call and MCP request is one), 2 KV reads per MCP request, and one access-token refresh a day (2 KV writes). These are estimates, not measurements: check them against the first week of real usage.

| Free-plan limit | Limit per day | Our cost per active user per day | Active users that fit |
| --- | --- | --- | --- |
| KV writes | 1,000 | 2 (one refresh: grant and token) | **about 500** (first to hit) |
| Durable Object requests | 100,000 | about 70 | about 1,400 |
| KV reads | 100,000 | about 42 (21 requests, 2 reads each) | about 2,400 |
| Durable Object rows written | 100,000 | about 40 (estimate, not measured) | about 2,500 |
| Workers requests | 100,000 | about 21 | about 4,700 |
| Durable Object duration | 13,000 GB-s | about 2 GB-s (14 calls of about 1 s wall time, 128 MB) | about 6,500 |
| Durable Object rows read | 5 million | about 30 (estimate, not measured) | not binding |
| KV deletes and list | 1,000 each | 0 unless a person revokes a connection | not binding |
| Durable Object storage | 5 GB total | a few KB per person (estimate) | not binding |

Per-invocation limits do not add up across users, so they are not in the table: Workers CPU is 10 ms per HTTP request, subrequests 50 per request, Worker size 64 MiB uncompressed, and startup 1 second. Our Worker is 6.6 MiB uncompressed and 1.5 MiB gzipped (`npm run bundle-size`). Each Supabase call is one subrequest.

**Which limit hits first:** KV writes. Access tokens last one day (see `src/index.ts`), so each active user costs about two writes a day. At about 500 active users, the daily KV write allowance is used up. Durable Object requests come next, at about 1,400 users.

**The per-connection caps are per agent connection, not per person.** Each connection (grant) has 60 writes an hour and 300 reads a day. A person with three connected agents has three allowances. We did not add a per-person counter, because it would cost a second Durable Object request on every call and bring the request limit forward. One runaway connection can use at most about 1,740 tool calls a day under the caps (300 reads, and 60 writes an hour for 24 hours), which is a few thousand Durable Object requests, about 5% of the daily allowance.

### When to upgrade to Workers Paid ($5 a month)

Upgrade when any of these is true:

- You expect more than about 400 active users a day (80% of the KV writes allowance).
- A normal day shows Error 1027 (daily request limit) or any "limit exceeded" error in the dashboard.
- The Durable Object CPU question below is answered "10 ms", and workerd measurements of a cold first tool call are above 10 ms.

Paid includes 1 million Durable Object requests and 400,000 GB-s of duration a month, and it removes the daily KV write and read caps. Its daily KV limits are unlimited on the [KV limits page](https://developers.cloudflare.com/kv/platform/limits/).

### Open question: Durable Object CPU on the Free plan

The [Workers limits page](https://developers.cloudflare.com/workers/platform/limits/) lists CPU time per HTTP request as 10 ms on Free and 5 minutes (30 seconds by default) on Paid. The [Durable Objects limits page](https://developers.cloudflare.com/durable-objects/platform/limits/) lists CPU per request as 30 seconds by default, configurable to 5 minutes, and does not give a Free-plan figure. Its FAQ says Durable Objects "have the same per invocation CPU limits as any Workers do". So the docs do not say which limit applies to a Durable Object request on Free.

The tools run inside the `MikeMcpAgent` and `GrantVault` Durable Objects. The Worker entry only routes requests and checks the bearer token. Until this is confirmed, treat 10 ms as the bound for a cold first tool call. Our Node measurement of a cold first search is about 6.8 ms, and it has not been measured in workerd.

### Other Free-plan facts we rely on

- Durable Objects with SQLite storage are on the Free plan. The key-value storage backend is not used.
- The Durable Objects limits page says 5 GB of storage in total on Free. Its FAQ says 1 GB per object. Each person's data is a few KB, so this does not matter at our size.
- The standing GET stream is refused (405), so a connection does not hold a Durable Object open for hours.

## Architecture

```mermaid
flowchart LR
  P[Person] -->|meal photo| A[Their AI agent<br/>Claude, ChatGPT, Cursor, ...]
  A -->|MCP over HTTPS<br/>OAuth 2.1 + PKCE| M[mike-mcp<br/>Cloudflare Worker]
  M -->|sign-in and consent| S[Supabase Auth<br/>Apple, Google, email code]
  M -->|search_foods| U[(USDA catalogue)]
  M -->|log_meal, get_day, ...| D[(Mike diary)]
  D -->|sync| I[Mike iPhone app]
```

- `src/**` holds the server core and the tool handlers. Pages in `src/ui/` render the consent flow.
- `public/` holds the static setup page for people who want to connect an agent.
- `docs/` holds agent guidance.

## Registry

`server.json` is the manifest for the [MCP Registry](https://registry.modelcontextprotocol.io). Before publishing, replace the `OWNER` placeholders in `name` and `repository`. The `name` must be in the form `io.github.<your-github-owner>/mike-mcp` so the registry can verify the namespace.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md). To report a security problem, see [SECURITY.md](./SECURITY.md). Please do not open public issues for vulnerabilities.

## Licence

MIT. See [LICENSE](./LICENSE).

## Server internals

### Layout

| Path | What |
|---|---|
| `src/index.ts` | Worker entry: `OAuthProvider` (`/token`, `/register`, `/.well-known/*`), `/mcp` → `MikeMcpAgent`. The OAuth resource is `${PUBLIC_BASE_URL}/mcp`. `/sse` is retired and answers 410 |
| `src/tools.ts` | The logging tools, `get_day`, `get_targets`, the workout exchange and the prompt (transport independent) |
| `src/coachTools.ts` | The coaching reads: nutrition history, profile and workout history; `src/workoutHistory.ts` turns stored workouts into answers |
| `src/toolkit.ts` | What every tool shares: context, result shapes, scope and rate-limit checks |
| `src/app.ts` | The only file importing the iPhone app's own modules (catalogue, search ranking, nutrients, DRI tables, targets, sync wire types) |
| `src/vault.ts` | `GrantVault` Durable Object: encrypted Supabase refresh token (single-flight rotation), per-connection budgets (60 writes/hour, 300 reads/day), and the encrypted workout summary + pending workout |
| `src/workout.ts` | Shared workout-exchange limits, types and request-id validation |
| `src/oauth/authorize.ts` | `/authorize`, `/callback`, email-code sign-in, approval; `src/oauth/grants-api.ts` is `/api/grants` and the `/workout` exchange |
| `src/supabase/` | Auth (Apple/Google PKCE, email OTP, refresh, `/user`) and PostgREST **as the user** (anon key + user JWT; RLS enforces ownership) |
| `src/ui/` | Sign-in, allow, done and error pages (`consent.ts`, `html.ts`). `public/` holds the setup page and the shared `sprig.css`, font and icon |
| `tests/` | vitest; `support/supabase-mock.ts` enforces the real schema's constraints and RLS |

### The approval form contract (for the UI)

All forms POST `application/x-www-form-urlencoded` with the hidden fields `csrf` and `state` that `renderConsentPage` is given.

- `emailStartAction` (`/authorize/email/start`): `email`
- `emailVerifyAction` (`/authorize/email/verify`): `email`, `code`
- **Approve / deny** (step `approve`): `approveAction` (`/authorize`), with `decision=approve` or `decision=deny`.
  Always set the form's `action`: after Apple or Google sign-in the page is served at `/callback?code=…`, and a form without one
  posts back there. The Worker accepts that POST too, for pages that were already open.
  (Allow approves the displayed diary permissions. Each requested profile or workout permission also requires its own checked `scope` box.)
  A client that omits `scope` in its authorization request is offered the diary scopes only; the profile and workout scopes are opt-in and are
  never added to an existing grant.
