# Threat model (tied to schema)

| Threat | Table/Column | Mitigation |
|---|---|---|
| Owner spoofing user_id | `diary_entries.owner_id`, `custom_foods.owner_id`, `diary_days.owner_id` | RLS `auth.uid() = owner_id` on SELECT/INSERT/UPDATE/DELETE; WITH CHECK on writes. |
| Cross-owner custom food read | `custom_foods` | RLS owner policy; no shared/public policy. |
| Cross-owner entry read | `diary_entries` | RLS owner policy; joins filter by owner. |
| Client writing global catalogue | `foods`, `food_nutrients`, `food_servings`, `food_catalogue_versions` | No authenticated/anon write policies; only service_role (RLS bypass) may write. |
| Anonymous data access | all private tables | RLS enabled; anon role has no policies on private tables -> 0 rows. |
| SECURITY DEFINER bypass | (none introduced) | No SECURITY DEFINER functions in this scaffold. If added later: locked search_path + ownership checks + restricted grants. |
| Client reading/writing audit log | `audit_log` | RLS enabled, no anon/authenticated policies, grants revoked -> service_role only. |
| Client writing materialized totals | `diary_day_totals` | No client write policy; server-materialized by service_role; owner read only. |
| Client hard-deleting diary/custom food rows | `diary_entries`, `custom_foods` | Client DELETE policies removed; soft delete via UPDATE (deleted_at); hard delete service_role only. |
| Secret leakage | env vars | `.env.example` placeholders only; service_role never in frontend bundle. |
| Full health payloads in logs | `audit_log.metadata` | Policy: metadata must not contain health payloads (enforced in code review). |
| Automatic account merge | auth identities | `enable_manual_linking = true`; no automatic email-match merge. |
| Silent guest upload | `guest_migrations` | Explicit confirmed client action; idempotent by (user, client_migration_id). |
| Replayed writes | `diary_entries.client_entry_id`, `custom_foods.client_entry_id` | Unique constraints; upsert returns existing. |
| Stale edits | `diary_entries.edit_version`, `custom_foods.edit_version` | Optimistic concurrency; 409 on mismatch. |
| Catalogue drift breaking history | `diary_entries.per_100g_snapshot` | Immutable snapshot at log time; totals computed from snapshot. |