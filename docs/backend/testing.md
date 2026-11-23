# Testing

## Local executable (no Docker)
- `npm test` runs `tests/backend/backend.test.ts` (validation + in-memory adapter idempotency/ownership). These do NOT prove RLS works.

## RLS / tenant isolation tests
- `supabase/tests/rls_tenant_isolation.sql` requires a local Postgres/Supabase instance (`supabase start`, Docker).
- **NOT EXECUTED in this environment** because Docker/Podman is not available (`docker: command not found`).
- Exact blocker: `supabase status` -> "failed to inspect container health: docker: command not found (podman also not found)".
- Do not substitute regex/static checks as proof that RLS works.
## pgTAP test file
- `supabase/tests/rls_tenant_isolation.sql` now contains real pgTAP assertions (not comments) covering anon reads, cross-owner isolation, spoofed inserts, catalogue write denial, upsert idempotency, stale edit_version, null nutrient preservation, and audit_log service_role-only access.
- To execute: install Docker/Podman, then `supabase start && supabase db reset && supabase test db` (or `psql` against the local DB running the file). Results are NOT reported here because the runtime is unavailable.

## v5 meal reminders — schema + pgTAP suite (NOT EXECUTED)
- Migration `supabase/migrations/202611160005_meal_reminders.sql` (11 tables, owner-scoped RLS, stable occurrence/delivery key uniqueness, server-only write paths) is written and **NOT EXECUTED** — same blocker: no container runtime.
- `supabase/tests/rls_meal_reminders.sql` (350 lines, 62 pgTAP assertions) is written and **NOT EXECUTED**. It covers anon isolation on every reminder table, cross-owner SELECT/UPDATE/DELETE denial, spoofed owner inserts, ownership transitivity (owner → schedule → meal → occurrence → outbox), server-only write paths (plans, outbox, attempts, delivery marking), consent-version enforcement, stable occurrence and delivery key uniqueness, at most one snooze per occurrence, plan-snapshot immutability, server-only registry entries, and scheduling-state cascades.
- Execute both files only once a runtime exists: `supabase start && supabase db reset && supabase test db`.
- Until then there is **no RLS or reminder-runtime proof**; static checks are not a substitute.


## Consistency pass (this correction pass)
- SQL migrations and pgTAP tests were NOT executed (Docker absent). A manual consistency pass reconciled fixtures against `202611150002_core_schema.sql`, `202611150003_rls.sql`, and `202611150004_ownership_immutability.sql` (column names, enum values, NOT NULL constraints, FK ownership). This is NOT execution proof.
- Backend unit tests (`npm test`) are the only executed verification; see report.
