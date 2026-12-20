-- Mike Build 162: sanitized crash reports and server-side premium entitlements.
--
-- ALREADY APPLIED to the hosted project (version 20261220220944,
-- name crash_reports_and_user_entitlements). This file mirrors the live schema
-- exactly so a fresh `supabase db reset` matches production. Do not edit it in
-- place: change the schema with a new migration.

-- ---------------------------------------------------------------------------
-- 1. crash_reports
--
-- Best-effort, write-only crash diagnostics from the app (src/lib/crashReporting.ts).
-- The client scrubs every row before sending it: no emails, tokens, food names,
-- typed text, nutrition, health or GLP-1 values. Clients (signed in or guest)
-- may INSERT only, and only for themselves or with no user id. Nobody can read,
-- change or delete rows from the app: triage runs with the service role.
-- ---------------------------------------------------------------------------

create table if not exists public.crash_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  session_id text,
  platform text not null,
  app_version text,
  build_number text,
  screen text,
  error_name text not null,
  error_message text not null,
  stack_trace text,
  fingerprint text,
  severity text not null default 'error' check (severity in ('fatal', 'error', 'warning')),
  context jsonb not null default '{}'::jsonb
);

create index if not exists crash_reports_created_at_idx on public.crash_reports (created_at desc);
create index if not exists crash_reports_user_id_idx on public.crash_reports (user_id);
create index if not exists crash_reports_app_version_idx on public.crash_reports (app_version);
create index if not exists crash_reports_fingerprint_idx on public.crash_reports (fingerprint);

alter table public.crash_reports enable row level security;

revoke all on public.crash_reports from anon, authenticated;
grant insert on public.crash_reports to anon, authenticated;

drop policy if exists crash_reports_insert_anon_or_own on public.crash_reports;
create policy crash_reports_insert_anon_or_own
  on public.crash_reports
  for insert
  to anon, authenticated
  with check (user_id is null or user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 2. user_entitlements
--
-- Server-side premium entitlements (entitlement `mike_pro`). A row is written
-- only by the service role: grandfathered founding members, RevenueCat
-- webhooks, or a manual grant. The signed-in person may read their own rows;
-- the app treats an `active` row whose `expires_at` is empty or in the future
-- as Premium (src/lib/entitlements.ts). No client INSERT, UPDATE or DELETE.
-- ---------------------------------------------------------------------------

create table if not exists public.user_entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entitlement_id text not null default 'mike_pro',
  status text not null check (status in ('active', 'expired', 'revoked')),
  source text not null check (source in ('grandfathered', 'revenuecat', 'manual')),
  expires_at timestamptz,
  granted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  unique (user_id, entitlement_id)
);

alter table public.user_entitlements enable row level security;

revoke all on public.user_entitlements from anon, authenticated;
grant select on public.user_entitlements to authenticated;

drop policy if exists user_entitlements_select_own on public.user_entitlements;
create policy user_entitlements_select_own
  on public.user_entitlements
  for select
  to authenticated
  using ((select auth.uid()) = user_id);
