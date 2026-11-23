# Bloom backend architecture (local scaffold)

## Stack
- **Auth:** Supabase Auth (managed) — email + Apple + Google OAuth. No custom password store.
- **Database:** Postgres (local via Supabase CLI; Docker required and currently unavailable).
- **Frontend:** React/Vite prototype uses anon/publishable key only; service_role is server-only.

## Layers
1. **Auth layer** — Supabase Auth issues JWTs; frontend stores session in browser; redirect allowlist + PKCE.
2. **Data layer** — Postgres with RLS owner isolation; global catalogue versioned & read-only to clients.
3. **Ingestion layer** — server-side only (service_role); raw staging → validation → curated publish.
4. **Recommendation layer** — server computes response contract with algorithm_version, input_revision, source_version, rationale, contributions, coverage, reference basis (FDA general reference only).

## Key invariants
- Owner cannot spoof other user ids (RLS `auth.uid() = owner_id` on every private table).
- Past diary totals survive catalogue updates via immutable `per_100g_snapshot` in `diary_entries`.
- Missing nutrients are NULL, never 0.
- Guest migration is explicit, confirmed, idempotent; never silent upload.
- Supplement education evidence is kept separate from food-dose recommender.