-- pgTAP: opt-in workout history (20261222010000_workout_sync.sql).
-- Run with: supabase start && supabase db reset && supabase test db

begin;
select no_plan();

reset role;
do $$
begin
  insert into auth.users (id, email) values ('c1000000-0000-4000-8000-000000000001', 'lift1@example.test') on conflict (id) do nothing;
  insert into auth.users (id, email) values ('c2000000-0000-4000-8000-000000000002', 'lift2@example.test') on conflict (id) do nothing;
end $$;

-- 1. Nothing can be stored before the person turns it on.
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(
  $$insert into public.workout_items (owner_id, kind, item_id, local_date, body)
    values ('c1000000-0000-4000-8000-000000000001', 'session', 's1', '2026-12-20', '{"id":"s1"}')$$,
  '42501', null, 'No workout is stored while the switch has never been on');

insert into public.workout_sync (owner_id, enabled) values ('c1000000-0000-4000-8000-000000000001', true);
select isnt((select enabled_at from public.workout_sync), null, 'Turning it on stamps the period');

insert into public.workout_items (owner_id, kind, item_id, local_date, body, edit_version) values
  ('c1000000-0000-4000-8000-000000000001', 'session', 's1', '2026-12-20', '{"id":"s1"}', 2),
  ('c1000000-0000-4000-8000-000000000001', 'routine', 'r1', null, '{"id":"r1"}', 1);
select is((select count(*)::int from public.workout_items), 2, 'The owner reads their own workouts');

-- 2. An older or equal version never replaces a newer one, and says so by returning no row.
with w as (
  insert into public.workout_items (owner_id, kind, item_id, local_date, body, edit_version)
  values ('c1000000-0000-4000-8000-000000000001', 'session', 's1', '2026-12-20', '{"id":"s1","stale":true}', 2)
  on conflict (owner_id, kind, item_id) do update set body = excluded.body, edit_version = excluded.edit_version
  returning 1)
select is((select count(*)::int from w), 0, 'A stale write is skipped');
select is((select body ? 'stale' from public.workout_items where item_id = 's1'), false, 'The newer body stays');

-- 3. Rows can't change identity, removed rows keep no body, and clients can't hard-delete.
select throws_ok($$update public.workout_items set item_id = 's9', edit_version = 9 where item_id = 's1'$$,
  '42501', null, 'Identity is fixed');
select throws_ok($$update public.workout_items set deleted_at = now(), edit_version = 9 where item_id = 's1'$$,
  '23514', null, 'A removed workout must be emptied');
select throws_ok($$delete from public.workout_items$$, '42501', null, 'No client delete');
select throws_ok(
  $$insert into public.workout_items (owner_id, kind, item_id, body) values ('c1000000-0000-4000-8000-000000000001', 'session', 's2', '{}')$$,
  '23514', null, 'A workout needs its day');

-- 4. Another person sees and changes nothing, and can't write as the owner.
set local request.jwt.claims to '{"sub":"c2000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.workout_items), 0, 'Someone else reads no workouts');
select is((select count(*)::int from public.workout_sync), 0, 'Someone else reads no switch');
with w as (update public.workout_items set edit_version = 99 returning 1)
select is((select count(*)::int from w), 0, 'Someone else updates nothing');
with w as (update public.workout_sync set enabled = false returning 1)
select is((select count(*)::int from w), 0, 'Someone else cannot turn it off');
insert into public.workout_sync (owner_id, enabled) values ('c2000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$insert into public.workout_items (owner_id, kind, item_id, body) values ('c1000000-0000-4000-8000-000000000001', 'routine', 'x', '{}')$$,
  '42501', null, 'No writing as someone else');
insert into public.workout_items (owner_id, kind, item_id, body) values ('c2000000-0000-4000-8000-000000000002', 'routine', 'r2', '{}');

set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$select 1 from public.workout_items$$, '42501', null, 'Signed out: no access to workouts');
select throws_ok($$select 1 from public.workout_sync$$, '42501', null, 'Signed out: no access to the switch');

-- 5. Turning it off deletes that person's copy and nobody else's, and closes the door again.
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';
update public.workout_sync set enabled = false;
select is((select count(*)::int from public.workout_items), 0, 'Off deletes the account copy');
select throws_ok(
  $$insert into public.workout_items (owner_id, kind, item_id, body) values ('c1000000-0000-4000-8000-000000000001', 'routine', 'r1', '{}')$$,
  '42501', null, 'Off refuses new rows');
reset role;
select is((select count(*)::int from public.workout_items where owner_id = 'c2000000-0000-4000-8000-000000000002'), 1,
  'The other person''s workouts are untouched');

-- 6. Deleting the account takes everything with it.
delete from auth.users where id = 'c2000000-0000-4000-8000-000000000002';
select is((select count(*)::int from public.workout_items), 0, 'Account deletion removes the workouts');
select is((select count(*)::int from public.workout_sync where owner_id = 'c2000000-0000-4000-8000-000000000002'), 0, 'and the switch');

select * from finish();
rollback;
