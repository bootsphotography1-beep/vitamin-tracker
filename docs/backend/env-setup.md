# Environment setup (local)

## Prerequisites
- Node.js (existing)
- Supabase CLI (`supabase --version` -> 2.122.0 installed)
- Docker or Podman — **NOT currently available** on this machine. `supabase start` will fail until installed. Do not install without approval.

## Local scaffold (no cloud)
1. Copy `.env.example` to `.env.local` (gitignored) and fill placeholders.
2. `supabase start` (requires Docker) — starts Postgres + Auth + Studio.
3. `supabase db reset` applies migrations + `seed.sql`.
4. Studio: http://127.0.0.1:54323

## Frontend
- Only `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` reach the browser.
- Never expose `SUPABASE_SERVICE_ROLE_KEY`.

## External unconfigured steps (out of scope)
- Apple Developer console: create Services ID, configure redirect URI, generate client secret (rotates every 6 months).
- Google Cloud Console: OAuth consent screen + client ID/secret.
- Hosted Supabase project creation + DNS/redirect allowlist for production.
- USDA API key registration for ingestion pipeline.