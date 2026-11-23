# Works locally vs placeholder/unconfigured

## Works locally (scaffold)
- Migrations SQL, RLS policies, seed SQL (28 USDA foods), backend types/validation/adapters, unit tests (validation + adapter).
- Config file `supabase/config.toml` (auth providers disabled until configured; secrets empty).

## RLS hardening (this pass)
- `audit_log`: RLS enabled, no client policies, grants revoked from anon/authenticated -> service_role only.
- `diary_day_totals`: client write policy removed; server-materialized by service_role; owner read only.
- Hard DELETE on `diary_entries`/`custom_foods`: client delete policies removed; soft delete via UPDATE (deleted_at); hard delete service_role only (retention jobs).

## Placeholder / unconfigured (external)
- Docker/Postgres runtime (not installed) -> `supabase start` cannot run; RLS tests NOT EXECUTED.
- Apple OAuth client_id/secret.
- Google OAuth client_id/secret.
- Hosted Supabase project + production redirect allowlist.
- USDA API key for ingestion.
- Account linking flows (manual, not auto-merge) — needs frontend wiring (Phase 1).
- Guest migration, export/delete, deletion jobs — needs frontend + server wiring.

## RLS hardening (ownership + immutability, this pass)
- Composite ownership FKs for `diary_entries`/`diary_day_totals`/`recommendation_responses` vs `diary_days` owner; trigger validates custom-food ownership and catalogue existence for polymorphic `food_ref_id`.
- `diary_entries` immutable snapshot/provenance columns blocked from client UPDATE via trigger; `recommendation_responses` writes are service_role-only (no client insert policy).
- These are SQL scaffold changes; NOT EXECUTED (Docker absent) — see testing.md.
