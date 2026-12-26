-- Plain TAP so this same transaction can run on embedded PostgreSQL.
begin;
select '1..1';
insert into auth.users(id, email) values
  ('a1000000-0000-4000-8000-000000000001','active-a@example.test'),
  ('a2000000-0000-4000-8000-000000000002','active-b@example.test');
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
begin
  begin
    insert into public.active_workouts(owner_id,session_id,started_ms,edit_version,source,body)
      values (auth.uid(),gen_random_uuid(),1,1,'phone','{"lifts":[]}');
    raise exception 'write without consent';
  exception when insufficient_privilege then null;
  end;
  insert into public.workout_sync(owner_id,enabled) values (auth.uid(),true);
  insert into public.active_workouts(owner_id,session_id,started_ms,edit_version,source,body)
    values (auth.uid(),gen_random_uuid(),1,1,'phone','{"lifts":[]}');
  update public.active_workouts set edit_version = 2, source = 'agent', updated_at = '1970-01-01';
  if not found or (select updated_at from public.active_workouts) < now() then raise exception 'missing server timestamp'; end if;
  update public.active_workouts set edit_version = 2, body = '{"lifts":[],"note":"stale"}';
  if found then raise exception 'stale version accepted'; end if;
  update public.active_workouts set edit_version = 4;
  if found then raise exception 'version skipped'; end if;
end $$;

set local request.jwt.claims to '{"sub":"a2000000-0000-4000-8000-000000000002","role":"authenticated"}';
do $$
begin
  if exists (select from public.active_workouts) then raise exception 'read another owner'; end if;
  update public.active_workouts set edit_version = 3;
  if found then raise exception 'changed another owner'; end if;
  begin
    insert into public.active_workouts(owner_id,session_id,started_ms,edit_version,source,body)
      values ('a1000000-0000-4000-8000-000000000001',gen_random_uuid(),2,1,'phone','{"lifts":[]}');
    raise exception 'inserted as another owner';
  exception when insufficient_privilege then null;
  end;
end $$;

set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
do $$
begin
  update public.active_workouts set edit_version = 3, source = 'phone', body = null;
  if not found then raise exception 'close failed'; end if;
  update public.active_workouts set edit_version = 4, body = '{"lifts":[]}';
  if found then raise exception 'reopened'; end if;
  update public.active_workouts set session_id = gen_random_uuid(), started_ms = 2, edit_version = 4, body = '{"lifts":[]}';
  if not found then raise exception 'new session rejected'; end if;
  update public.workout_sync set enabled = false;
  if exists (select from public.active_workouts) then raise exception 'opt-out did not erase data'; end if;
end $$;
set local role anon;
do $$
begin
  perform 1 from public.active_workouts;
  raise exception 'anonymous access';
exception when insufficient_privilege then null;
end $$;
select 'ok 1 - consent, ownership, CAS, close, replacement and erasure';
rollback;
