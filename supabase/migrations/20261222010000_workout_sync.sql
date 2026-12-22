-- Workout history in the account (opt-in), so a person's other devices and their own connected agent can read it.
--
-- NOT APPLIED to the hosted project. Fin applies it. Additive and re-runnable.
-- Until it is applied the app says "This isn't available yet", keeps everything on the device and stores nothing.
--
-- Privacy model (starts closed):
--   * Workouts live on the device. Nothing reaches workout_items until the person turns on "Save workouts to your
--     account", which sets workout_sync.enabled for their own row. A trigger refuses every write while it is off.
--   * Turning it off deletes the account copy in the same transaction. The copy on the device stays.
--   * Rows are visible to their owner only. No sharing, no service that reads them: the Mike MCP Worker uses the
--     person's own access token, so these same policies apply to an agent.
--   * Everything goes with the account (cascade).

-- ================================================================ 1 · the switch

create table if not exists public.workout_sync (
  owner_id   uuid primary key references auth.users(id) on delete cascade,
  enabled    boolean not null default false,
  -- Set each time it goes from off to on. A device whose baseline is from an earlier period starts over.
  enabled_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table public.workout_sync is
  'One row per person who has used the "Save workouts to your account" switch. Off (or no row) means no workout rows exist.';

-- ================================================================ 2 · the workouts

create table if not exists public.workout_items (
  owner_id     uuid not null references auth.users(id) on delete cascade,
  kind         text not null check (kind in ('session', 'routine', 'exercise')),
  -- The app's own id for the workout, routine or custom exercise.
  item_id      text not null check (char_length(item_id) between 1 and 120),
  -- The local day a workout counts toward. Null for routines and exercises.
  local_date   date,
  -- The app's own record. New set types and fields need no migration.
  body         jsonb not null default '{}'::jsonb
               check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 131072),
  edit_version int not null default 1 check (edit_version >= 1),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- A removed item keeps its id so other devices remove it too, but nothing else.
  deleted_at   timestamptz,
  primary key (owner_id, kind, item_id),
  constraint workout_items_session_has_day check (kind <> 'session' or deleted_at is not null or local_date is not null),
  constraint workout_items_removed_is_empty check (deleted_at is null or body = '{}'::jsonb)
);

create index if not exists workout_items_owner_updated_idx on public.workout_items (owner_id, updated_at);
create index if not exists workout_items_owner_day_idx on public.workout_items (owner_id, kind, local_date desc) where deleted_at is null;

comment on table public.workout_items is
  'Opt-in copy of a person''s workouts, routines and custom exercises. Own-row RLS; writable only while workout_sync.enabled.';

-- ================================================================ 3 · row level security

alter table public.workout_sync enable row level security;
alter table public.workout_items enable row level security;

revoke all on public.workout_sync, public.workout_items from anon, authenticated;
-- No delete for clients: turning the switch off is the delete.
grant select, insert, update on public.workout_sync to authenticated;
grant select, insert, update on public.workout_items to authenticated;

drop policy if exists workout_sync_select_own on public.workout_sync;
create policy workout_sync_select_own on public.workout_sync
  for select to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists workout_sync_insert_own on public.workout_sync;
create policy workout_sync_insert_own on public.workout_sync
  for insert to authenticated with check ((select auth.uid()) = owner_id);

drop policy if exists workout_sync_update_own on public.workout_sync;
create policy workout_sync_update_own on public.workout_sync
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

drop policy if exists workout_items_select_own on public.workout_items;
create policy workout_items_select_own on public.workout_items
  for select to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists workout_items_insert_own on public.workout_items;
create policy workout_items_insert_own on public.workout_items
  for insert to authenticated with check ((select auth.uid()) = owner_id);

drop policy if exists workout_items_update_own on public.workout_items;
create policy workout_items_update_own on public.workout_items
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- ================================================================ 4 · triggers

-- The server decides when a period began and when a row changed; a client's clock never does.
create or replace function public.workout_sync_stamp() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  if tg_op = 'INSERT' then
    new.enabled_at := case when new.enabled then clock_timestamp() end;
  else
    new.owner_id := old.owner_id;
    new.enabled_at := case when new.enabled and not old.enabled then clock_timestamp() else old.enabled_at end;
  end if;
  return new;
end $$;

drop trigger if exists workout_sync_stamp on public.workout_sync;
create trigger workout_sync_stamp before insert or update on public.workout_sync
  for each row execute function public.workout_sync_stamp();

-- Off means gone. Security definer because clients have no delete grant; it only ever touches the row's own owner,
-- and the update policy above has already proved the caller is that owner.
create or replace function public.workout_sync_forget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.workout_items where owner_id = new.owner_id;
  return null;
end $$;
revoke all on function public.workout_sync_forget() from public, anon, authenticated;

drop trigger if exists workout_sync_forget on public.workout_sync;
create trigger workout_sync_forget after update on public.workout_sync
  for each row when (old.enabled and not new.enabled) execute function public.workout_sync_forget();

create or replace function public.workout_items_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- FOR SHARE makes a write and "turn it off" take turns, so no row can slip in behind the delete.
  perform 1 from public.workout_sync s where s.owner_id = new.owner_id and s.enabled for share;
  if not found then
    raise exception 'workout sync is off' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if (new.owner_id, new.kind, new.item_id) is distinct from (old.owner_id, old.kind, old.item_id) then
      raise exception 'workout item identity cannot change' using errcode = '42501';
    end if;
    -- Another device got there first: skip this row (the client sees it missing from the answer and pulls).
    if new.edit_version <= old.edit_version then
      return null;
    end if;
    new.created_at := old.created_at;
  else
    new.created_at := clock_timestamp();
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists workout_items_guard on public.workout_items;
create trigger workout_items_guard before insert or update on public.workout_items
  for each row execute function public.workout_items_guard();
