-- Owner chose the 8 s poll on 2026-12-04; not applied.
-- (Moved out of supabase/migrations so `supabase db push` can never apply it. The app's live connection is off by default.)
-- HELD FOR APPROVAL (auto-sync ticket, 2026-12-04): NOT applied anywhere. The owner applies it.
--
-- Live sync: put the synced tables in the `supabase_realtime` publication so a signed-in device is told within a
-- few seconds that another device wrote, and pulls at once. The app works WITHOUT this migration: it polls every
-- 8 s while the page is visible (and on focus, visibility and reconnect), so the change shows up in <= ~10 s.
--
-- What the app does with an event: nothing but start its existing pull. The event payload is never applied as data.
--
-- Who receives an event: Realtime delivers a row change to a subscriber only if that subscriber's own access token
-- passes the table's SELECT policy. Every table below has an owner-only select policy
-- (`auth.uid() = owner_id`: 202611150003_rls.sql for diary_days, diary_entries, custom_foods;
-- 202612040008_account_documents.sql for account_documents), and the client also filters on `owner_id=eq.<uid>`.
-- So an account only ever hears about its own rows.
--
-- Not added on purpose: profiles, preferences, consents, guest_migrations, diary_day_totals,
-- recommendation_responses, account_deletion_jobs, audit_log and every catalogue table. Nothing syncs live from them.
--
-- The client subscribes to INSERT and UPDATE only. Realtime cannot apply filters or RLS to DELETE events, so a DELETE
-- subscription would hear other accounts' deletions (primary keys only). Synced rows are never hard-deleted by the app.
--
-- Replica identity stays at its default: updates are soft deletes (`deleted_at`) and row versions, and the filter
-- column `owner_id` is in every new row, so no `replica identity full` (extra WAL volume) is needed.
--
-- Idempotent and additive: safe to re-run; a table already in the publication is skipped, and a project without the
-- publication (a plain Postgres) is left untouched.

do $$
declare
  t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['diary_entries', 'diary_days', 'custom_foods', 'account_documents'] loop
      if to_regclass('public.' || t) is not null
         and not exists (
           select 1
           from pg_publication_tables
           where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
         ) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end
$$;
