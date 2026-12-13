-- Blood Buddy shadow-food suggestions for Mike.
--
-- HELD FOR APPROVAL (release 152): NOT applied anywhere. This version number is older than the newest migrations on
-- main (202612110003), so a remote apply needs `supabase db push --include-all` (or a rename to a later version).
-- The RLS policies wrap auth.uid() in (select ...) like the 202612110002 initplan pass.
--
-- Blood Buddy (a separate iOS app) pushes suggested foods into this table. The Mike user sees each suggestion
-- as a "shadow food" they can add to a diary day. Blood Buddy writes NAMES ONLY: no serving size, grams, portion,
-- quantity, nutrient amount or blood-type / health data may be stored here, and none of those columns exist.
--
-- Blood Buddy upserts through PostgREST with on_conflict=owner_id,source,for_date,food_name,meal. That needs a real
-- unique constraint, and meal is nullable, so the constraint is NULLS NOT DISTINCT (PostgreSQL >= 15;
-- supabase/config.toml pins major_version = 17). An expression index would not satisfy on_conflict.
--
-- Conventions follow 202612040008_account_documents.sql (owner-only RLS, immutable owner_id) and
-- 202611150003_rls.sql. Additive and re-runnable: every statement is `if not exists`, `or replace` or
-- `drop ... if exists` first. Migrations are applied in one transaction by the Supabase CLI.
--
-- Realtime: this table is NOT added to the supabase_realtime publication here. The publication script is held for
-- owner approval in docs/sync/realtime-publication.held.sql and would need this table added to its list.

create table if not exists public.food_suggestions (
  id                    uuid primary key default gen_random_uuid(),
  owner_id              uuid not null default auth.uid() references auth.users(id) on delete cascade,
  source                text not null check (source = 'blood-buddy'),
  for_date              date not null,
  meal                  text check (meal is null or meal in ('breakfast','lunch','dinner','snacks')),
  food_name             text not null check (char_length(trim(food_name)) between 1 and 200),
  search_term           text not null check (char_length(trim(search_term)) between 1 and 200),
  fdc_id                int,
  replaces_food_name    text check (replaces_food_name is null or char_length(trim(replaces_food_name)) between 1 and 200),
  reason                text check (reason is null or char_length(reason) <= 280),
  status                text not null default 'pending' check (status in ('pending','added','dismissed')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint food_suggestions_owner_key unique nulls not distinct (owner_id, source, for_date, food_name, meal)
);

create index if not exists food_suggestions_owner_date_idx on public.food_suggestions (owner_id, for_date);

-- ---------------------------------------------------------------- RLS (owner only, like 003 and account_documents)
alter table public.food_suggestions enable row level security;

drop policy if exists food_suggestions_select_own on public.food_suggestions;
create policy food_suggestions_select_own on public.food_suggestions
  for select to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists food_suggestions_insert_own on public.food_suggestions;
create policy food_suggestions_insert_own on public.food_suggestions
  for insert to authenticated with check ((select auth.uid()) = owner_id);

drop policy if exists food_suggestions_update_own on public.food_suggestions;
create policy food_suggestions_update_own on public.food_suggestions
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

drop policy if exists food_suggestions_delete_own on public.food_suggestions;
create policy food_suggestions_delete_own on public.food_suggestions
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- immutability + updated_at (like 004 and account_documents)
-- owner_id can never change after insert. updated_at is stamped on every update with clock_timestamp(), not now():
-- now() is the transaction start time, so a second update inside the same transaction would not move it.
create or replace function public.food_suggestions_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'food_suggestions owner_id cannot be modified' using errcode = '42501';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists food_suggestions_guard on public.food_suggestions;
create trigger food_suggestions_guard
  before update on public.food_suggestions
  for each row execute function public.food_suggestions_guard();

-- ---------------------------------------------------------------- grants: signed-in owners only, nothing anonymous
revoke all on table public.food_suggestions from public, anon, authenticated;
grant select, insert, update, delete on table public.food_suggestions to authenticated;

-- ---------------------------------------------------------------- documentation
comment on table public.food_suggestions is
  'Shadow-food suggestions pushed by Blood Buddy for the owning Mike user. Blood Buddy writes names only: no serving size, grams, portion, quantity, nutrient or blood-type data.';
comment on column public.food_suggestions.owner_id is
  'Owning Mike user. Set from auth.uid() on insert; immutable afterwards.';
comment on column public.food_suggestions.source is
  'Producer of the suggestion. Only ''blood-buddy'' is accepted.';
comment on column public.food_suggestions.food_name is
  'Display name of the suggested food. Name only; Blood Buddy never sends serving size, grams or nutrients.';
comment on column public.food_suggestions.search_term is
  'Text Mike uses to search its catalogue for the suggested food. Name only.';
comment on column public.food_suggestions.reason is
  'Optional short explanation shown to the user (max 280 characters). Name only; no health or blood-type data.';
comment on column public.food_suggestions.status is
  'Lifecycle of the suggestion: pending (not acted on), added (added to the diary), dismissed (declined).';
