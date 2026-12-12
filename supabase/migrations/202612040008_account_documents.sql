-- Applied to production on Dec 4, 2026 and retroactively approved by Fin on Dec 12, 2026, 3:54 PM CT (ticket M2-D1).
-- Comment-only header change: the SQL below is untouched and must never be re-applied from this file.
-- D1-R2: only change = anon/authenticated revoke at the end. The item-level merge (deletes, goals fields) and the
-- per-account provenance live on the device and need no new column: the body stays { "v": 1, "value": ... }.
--
-- Account documents: the small, per-account settings that are not diary rows, so a signed-in account is
-- backed up in full ("sign in just saves to Supabase so it's always backed up"):
--   nutrition_profile  age / sex / height / weight / activity / goal / pace (the "My Goals" profile)
--   diet_preferences   diet + exclusions
--   custom_recipes     the person's own recipes
--   saved_portions     pinned food + portion shortcuts
--
-- One row per (owner, doc_key). `body` is the whole document ({ "v": 1, "value": ... }); the client resolves
-- changes by comparing against what it last synced (compare-and-set on edit_version), never by guessing.
-- Rows are never hard-deleted by the client: clearing a document writes an empty value (edit_version + 1).
--
-- The client treats a missing table as "keep local": until this migration is applied the app still syncs the
-- diary and custom foods and keeps these documents on the device.
--
-- Mirrors 003 (owner-only RLS) and 004 (immutable identity, monotonic version). Additive and re-runnable.

create table if not exists public.account_documents (
  owner_id      uuid not null references auth.users(id) on delete cascade,
  doc_key       text not null check (doc_key ~ '^[a-z][a-z0-9_]{0,47}$'),
  body          jsonb not null default '{}'::jsonb check (pg_column_size(body) <= 524288),
  edit_version  int not null default 1 check (edit_version >= 1),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (owner_id, doc_key)
);
create index if not exists account_documents_owner_idx on public.account_documents (owner_id, updated_at);

-- ---------------------------------------------------------------- RLS (owner only, like 003)
alter table public.account_documents enable row level security;

drop policy if exists account_documents_select_own on public.account_documents;
create policy account_documents_select_own on public.account_documents
  for select using (auth.uid() = owner_id);

drop policy if exists account_documents_insert_own on public.account_documents;
create policy account_documents_insert_own on public.account_documents
  for insert with check (auth.uid() = owner_id);

drop policy if exists account_documents_update_own on public.account_documents;
create policy account_documents_update_own on public.account_documents
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);

-- No client delete policy: hard deletes are service_role only (retention / account deletion jobs).

-- ---------------------------------------------------------------- immutability (like 004)
create or replace function public.account_documents_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id
     or new.doc_key is distinct from old.doc_key
     or new.created_at is distinct from old.created_at then
    raise exception 'account_documents identity columns cannot be modified' using errcode = '42501';
  end if;
  if new.edit_version < old.edit_version then
    raise exception 'account_documents edit_version cannot go backwards' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists account_documents_guard on public.account_documents;
create trigger account_documents_guard
  before update on public.account_documents
  for each row execute function public.account_documents_guard();

-- Signed-in clients only: nothing is readable or writable anonymously (same hardening as 202612020007).
revoke all on public.account_documents from anon;
revoke all on public.account_documents from authenticated;
grant select, insert, update on public.account_documents to authenticated;
