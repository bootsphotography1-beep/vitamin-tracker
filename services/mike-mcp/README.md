# mike-mcp

Log food with your own AI. `mike-mcp` is a remote [Model Context Protocol](https://modelcontextprotocol.io) server that lets any MCP-capable agent (Claude, ChatGPT, Cursor, Claude Code or your own client) write meals to a person's Mike food diary.

A person sends their agent a meal photo. The agent works out the foods and grams, then calls Mike's tools. Mike matches each food against its USDA catalogue and writes it to the person's diary, which syncs to the Mike iPhone app. Mike tracks all 28 vitamins and minerals for each entry.

The photo is read by the agent, not by Mike. Mike only receives food names and grams.

## Tools

| Tool | What it does |
| --- | --- |
| `search_foods` | Find USDA catalogue entries that match a food name, and return their ids. |
| `log_meal` | Write one or more matched foods, with grams, to the person's diary in one call. Pass a `request_id`, and reuse it when retrying the same call: a replay returns the original result with `already_logged: true` and logs nothing twice. |
| `get_day` | Read today's logged food and nutrient totals. |
| `get_targets` | Read the person's daily nutrient targets. |
| `delete_entry` | Remove one diary entry by id. Deleting it again succeeds with `already_deleted: true`. |
| `undo_last` | Remove the most recent `log_meal` call the agent made, as one batch (every food in that meal). |

For the exact instructions an agent should follow, see [docs/agent-instructions.md](./docs/agent-instructions.md).

## Rules for agents

Mike sends these rules to every agent when it connects. They are short on purpose, so any MCP client can follow them.

1. **Log a whole meal in one `log_meal` call**, with every food in `items`. Do not search first: `log_meal` matches food names itself. Use `search_foods` only if `log_meal` returns `unresolved_items`.
2. **Always send a `request_id`.** After a network error, retry **once** with the **same** `request_id`. Never change it for the same meal.
3. **Do not read the diary after every log.** `log_meal` returns the day's totals. Call `get_targets` at most once per conversation.
4. **Keep calls few.** About 5 tool calls per message at most. No polling and no loops.
5. **Respect limits.** On a `rate_limited` result, stop, tell the person, and wait `retry_after` seconds.
6. **Photos stay with the agent.** The agent names the foods and estimates grams. Send names and grams only, never the image.

## Authentication

- **OAuth 2.1** with **PKCE** (S256) for every client. Clients do not need a pre-shared key.
- **Dynamic client registration**, so an MCP client can register itself the first time it connects.
- **Sign-in through Supabase**: Apple, Google, or an email one-time code. The consent page is served from `src/ui/`.
- **Scopes**:
  - `diary:write`: log food to the person's Mike diary.
  - `diary:read`: see today's food and the person's targets.
- People can see and revoke connected agents at any time in **Mike → Settings → Connected agents**.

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

```bash
cd services/mike-mcp
npx wrangler secret put SUPABASE_URL      # TODO: list the real secret names from wrangler.jsonc
npx wrangler secret put SUPABASE_ANON_KEY # TODO: confirm
npx wrangler deploy
```

The production endpoint is `https://mcp.mike.app/mcp` <!-- TODO: placeholder, confirm the custom domain before launch -->.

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
| `src/index.ts` | Worker entry: `OAuthProvider` (`/token`, `/register`, `/.well-known/*`), `/mcp` + `/sse` → `MikeMcpAgent` |
| `src/tools.ts` | The six tools, the prompt, scope + rate-limit enforcement (transport independent) |
| `src/app.ts` | The only file importing the iPhone app's own modules (catalogue, search ranking, nutrients, DRI tables, targets, sync wire types) |
| `src/vault.ts` | `GrantVault` Durable Object: encrypted Supabase refresh token (single-flight rotation), 60 writes/hour limit |
| `src/oauth/authorize.ts` | `/authorize`, `/callback`, email-code sign-in, approval; `src/oauth/grants-api.ts` is `/api/grants` |
| `src/supabase/` | Auth (Apple/Google PKCE, email OTP, refresh, `/user`) and PostgREST **as the user** (anon key + user JWT; RLS enforces ownership) |
| `src/ui/` | Consent pages. `consent.stub.ts` is a placeholder; the UI agent's `consent.ts` replaces it |
| `tests/` | vitest; `support/supabase-mock.ts` enforces the real schema's constraints and RLS |

### The approval form contract (for the UI)

All forms POST `application/x-www-form-urlencoded` with the hidden fields `csrf` and `state` that `renderConsentPage` is given.

- `emailStartAction` (`/authorize/email/start`): `email`
- `emailVerifyAction` (`/authorize/email/verify`): `email`, `code`
- **Approve / deny** (step `approve`): POST to **`/authorize`** with `decision=approve` or `decision=deny`
  (optional repeated `scope` checkboxes: `diary:read`, `diary:write`; none sent = everything requested).
