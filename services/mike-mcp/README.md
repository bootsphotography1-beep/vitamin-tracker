# Mike Agent Connector (`services/mike-mcp`)

An MCP server (Cloudflare Workers + Agents SDK) that lets a person log food through their own AI agent. The agent works out
foods and grams from a photo; Mike resolves them against its own USDA-backed catalogue (all 28 vitamins and minerals are real
values) and writes the entries to the person's Mike diary in Supabase. The iPhone app picks them up through its existing sync.

**Status: local scaffolding and tests only. Nothing here is deployed.**

```
npm install
npm run check          # tsc + vitest (Workers runtime via @cloudflare/vitest-plugin)
npm run bundle-size    # local bundle, no deploy
cp .dev.vars.example .dev.vars   # fill TOKEN_ENC_KEY, then:
npx wrangler dev       # http://localhost:8787  (dev-only fake sign-in; see .dev.vars.example)
```

## Layout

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

## The approval form contract (for the UI)

All forms POST `application/x-www-form-urlencoded` with the hidden fields `csrf` and `state` that `renderConsentPage` is given.

- `emailStartAction` (`/authorize/email/start`): `email`
- `emailVerifyAction` (`/authorize/email/verify`): `email`, `code`
- **Approve / deny** (step `approve`): POST to **`/authorize`** with `decision=approve` or `decision=deny`
  (optional repeated `scope` checkboxes: `diary:read`, `diary:write`; none sent = everything requested).
