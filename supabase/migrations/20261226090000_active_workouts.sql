-- One live session per account. Closing leaves only the session identity and
-- revision so a delayed phone write can't bring a finished workout back.
create table if not exists public.active_workouts (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  session_id uuid not null,
  started_ms bigint not null check (started_ms > 0),
  edit_version integer not null check (edit_version > 0),
  updated_at timestamptz not null default now(),
  source text not null check (source in ('phone', 'agent')),
  body jsonb check (body is null or (
    jsonb_typeof(body) = 'object' and body ? 'lifts' and jsonb_typeof(body->'lifts') = 'array'
    and octet_length(body::text) <= 131072
  ))
);

alter table public.active_workouts enable row level security;
revoke all on public.active_workouts from public, anon, authenticated;
grant select, insert, update on public.active_workouts to authenticated;
drop policy if exists active_workouts_owner on public.active_workouts;
create policy active_workouts_owner on public.active_workouts to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- Clients also filter PATCH by session and version. A lost race returns zero rows.
create or replace function public.active_workout_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from (select auth.uid()) then
    raise insufficient_privilege;
  end if;
  perform 1 from public.workout_sync where owner_id = new.owner_id and enabled for share;
  if not found then
    raise exception 'workout sync is off' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if new.edit_version <> 1 or new.source <> 'phone' then return null; end if;
  else
    if new.owner_id <> old.owner_id or new.edit_version <> old.edit_version + 1 then return null; end if;
    if new.session_id = old.session_id then
      if old.body is null or new.started_ms <> old.started_ms then return null; end if;
    elsif new.started_ms <= old.started_ms or new.source <> 'phone' then
      return null;
    end if;
    if new.source = 'agent' and new.body is null then return null; end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists active_workout_guard on public.active_workouts;
create trigger active_workout_guard before insert or update on public.active_workouts
  for each row execute function public.active_workout_guard();

create or replace function public.active_workout_forget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.active_workouts where owner_id = new.owner_id;
  return null;
end $$;
revoke all on function public.active_workout_forget() from public, anon, authenticated;
drop trigger if exists active_workout_forget on public.workout_sync;
create trigger active_workout_forget after update on public.workout_sync
  for each row when (old.enabled and not new.enabled) execute function public.active_workout_forget();

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
                 and schemaname = 'public' and tablename = 'active_workouts') then
    alter publication supabase_realtime add table public.active_workouts;
  end if;
end $$;
