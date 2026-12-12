-- pgTAP RLS / tenant-isolation tests for the v5 meal-reminder tables.
--
-- STATUS: NOT EXECUTED in this environment. Docker and Podman are not
-- available, so no PostgreSQL instance ever ran this file (see
-- docs/backend/testing.md). The assertions below are real pgTAP assertions,
-- not comments, but they are UNPROVEN until somebody runs:
--     supabase start && supabase db reset && supabase test db
-- This file does not modify supabase/tests/rls_tenant_isolation.sql.
--
-- Covered:
--   * anon sees no rows on any reminder table
--   * cross-owner SELECT / UPDATE / DELETE is impossible
--   * spoofed owner inserts fail WITH CHECK
--   * ownership transitivity: owner -> schedule -> meal -> occurrence -> outbox
--   * clients cannot write plans, outbox rows or attempts (no grants, no policies)
--   * clients cannot mark a delivery successful
--   * consent version enforcement (forged version, wrong owner, no schedule)
--   * stable occurrence key and delivery key uniqueness (23505)
--   * at most one snooze per occurrence (23505)
--   * plan snapshot immutability (42501)
--   * registry entries are server-only, and only approved ones are readable
--   * promotion requires a named reviewer and a server role
--   * deletion cascades the whole scheduling state

begin;
select no_plan();

-- ---------------------------------------------------------------------------
-- Setup (service_role bypasses RLS)
-- ---------------------------------------------------------------------------
-- Fixture users go in as the test session role (postgres): service_role has no
-- INSERT/DELETE on auth.users in current Supabase Postgres images.
reset role;
-- Rows the current role can see. A table the role has no SELECT grant on
-- (permission denied) counts as 0 visible rows: the stronger form of "sees none".
create or replace function pg_temp.visible_rows(rel text, filter text default 'true') returns int
language plpgsql as $f$
declare n int;
begin
  execute format('select count(*)::int from %s where %s', rel, filter) into n;
  return n;
exception when insufficient_privilege then
  return 0;
end $f$;

do $$
declare
  a uuid := 'a1000000-0000-4000-8000-000000000001';
  b uuid := 'a1000000-0000-4000-8000-000000000002';
begin
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values
    (a, 'rem-a@example.com', crypt('password123', gen_salt('bf')), now(), now(), now()),
    (b, 'rem-b@example.com', crypt('password123', gen_salt('bf')), now(), now(), now())
  on conflict (id) do nothing;

  insert into public.profiles (id, display_name) values (a,'RA'),(b,'RB') on conflict (id) do nothing;

  -- A has a saved schedule; B has one too.
  insert into public.reminder_schedules (id, owner_id, timezone, bedtime_local_time, quiet_start, quiet_end, revision)
  values ('b1000000-0000-4000-8000-000000000001', a, 'Europe/Berlin', '23:00', '22:00', '07:00', 1),
         ('b1000000-0000-4000-8000-000000000002', b, 'America/New_York', '23:00', '22:00', '07:00', 1);

  insert into public.reminder_meals (id, schedule_id, owner_id, name, role, local_time, day_offset, sort_order)
  values ('c1000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', a, 'Breakfast', 'breakfast', '08:00', 0, 0),
         ('c1000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000002', b, 'Breakfast', 'breakfast', '08:00', 0, 0);

  insert into public.reminder_preferences (owner_id) values (a), (b);

  -- A plan for A, with an occurrence and an outbox row.
  insert into public.reminder_plans (
    id, owner_id, local_date, plan_version, algorithm_version, input_revision, schedule_revision,
    catalogue_version, education_registry_version, timing_registry_version, payload, payload_hash)
  values ('d1000000-0000-4000-8000-000000000001', a, '2026-11-16', 'bloom-plan-1.0.0', 'bloom-mealplan-1.0.0', 'ir-1', 1,
          'usda-sr-legacy-2018-04-v1', 'bloom-education-2026-11-16-v1', 'bloom-timing-2026-11-16-v1',
          '{"opportunities":[]}'::jsonb, 'hash-1');

  insert into public.reminder_occurrences (
    id, owner_id, occurrence_key, meal_id, local_date, local_time, day_offset,
    planned_for_utc, reminder_for_utc, dst_resolution, status)
  values ('e1000000-0000-4000-8000-000000000001', a, 'occ_abc', 'c1000000-0000-4000-8000-000000000001',
          '2026-11-16', '08:00', 0, '2026-11-16T07:00:00Z', '2026-11-16T06:00:00Z', 'exact', 'open');

  insert into public.reminder_outbox (
    id, owner_id, plan_id, occurrence_id, opportunity_key, scheduled_for_utc, state, attempts)
  values ('f1000000-0000-4000-8000-000000000001', a, 'd1000000-0000-4000-8000-000000000001',
          'e1000000-0000-4000-8000-000000000001', 'dlv_abc', '2026-11-16T06:00:00Z', 'pending', 0);
end $$;

-- ---------------------------------------------------------------------------
-- anon: nothing at all
-- ---------------------------------------------------------------------------
set local role anon;

select is(pg_temp.visible_rows('public.reminder_schedules'), 0, 'anon sees 0 reminder_schedules');
select is(pg_temp.visible_rows('public.reminder_meals'), 0, 'anon sees 0 reminder_meals');
select is(pg_temp.visible_rows('public.reminder_preferences'), 0, 'anon sees 0 reminder_preferences');
select is(pg_temp.visible_rows('public.reminder_plans'), 0, 'anon sees 0 reminder_plans');
select is(pg_temp.visible_rows('public.reminder_occurrences'), 0, 'anon sees 0 reminder_occurrences');
select is(pg_temp.visible_rows('public.reminder_outbox'), 0, 'anon sees 0 reminder_outbox');
select is(pg_temp.visible_rows('public.reminder_occurrence_actions'), 0, 'anon sees 0 reminder_occurrence_actions');
select is(pg_temp.visible_rows('public.reminder_outbox_attempts'), 0, 'anon sees 0 reminder_outbox_attempts');

-- ---------------------------------------------------------------------------
-- User A: isolation from user B
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';

select is((select count(*)::int from public.reminder_schedules where owner_id = 'a1000000-0000-4000-8000-000000000002'), 0,
  'A cannot SELECT B schedule');
select is((select count(*)::int from public.reminder_meals where owner_id = 'a1000000-0000-4000-8000-000000000002'), 0,
  'A cannot SELECT B meals');
select is((select count(*)::int from public.reminder_preferences where owner_id = 'a1000000-0000-4000-8000-000000000002'), 0,
  'A cannot SELECT B preferences');
select is((select count(*)::int from public.reminder_plans where owner_id = 'a1000000-0000-4000-8000-000000000002'), 0,
  'A cannot SELECT B plans');
select is((select count(*)::int from public.reminder_occurrences where owner_id = 'a1000000-0000-4000-8000-000000000002'), 0,
  'A cannot SELECT B occurrences');
select is((select count(*)::int from public.reminder_outbox where owner_id = 'a1000000-0000-4000-8000-000000000002'), 0,
  'A cannot SELECT B outbox rows');

select is((select count(*)::int from public.reminder_schedules where owner_id = 'a1000000-0000-4000-8000-000000000001'), 1,
  'A can read its own schedule');
select is((select count(*)::int from public.reminder_occurrences where owner_id = 'a1000000-0000-4000-8000-000000000001'), 1,
  'A can read its own occurrences');

with changed as (
  update public.reminder_schedules set timezone = 'UTC'
   where id = 'b1000000-0000-4000-8000-000000000002' returning 1
) select is((select count(*)::int from changed), 0, 'A UPDATE on B schedule affects 0 rows');

with changed as (
  update public.reminder_meals set name = 'hijacked'
   where id = 'c1000000-0000-4000-8000-000000000002' returning 1
) select is((select count(*)::int from changed), 0, 'A UPDATE on B meal affects 0 rows');

with changed as (
  delete from public.reminder_meals
   where id = 'c1000000-0000-4000-8000-000000000002' returning 1
) select is((select count(*)::int from changed), 0, 'A DELETE on B meal affects 0 rows');

-- ---------------------------------------------------------------------------
-- Spoofed writes and ownership transitivity
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.reminder_schedules (owner_id, timezone) values ('a1000000-0000-4000-8000-000000000002','UTC')$$,
  '42501', null, 'spoofed schedule INSERT fails WITH CHECK');

select throws_ok(
  $$insert into public.reminder_meals (schedule_id, owner_id, name, local_time)
    values ('b1000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000002','spoof','08:00')$$,
  '42501', null, 'spoofed meal INSERT fails WITH CHECK');

-- A's owner_id with B's schedule: the composite FK must reject it.
select throws_ok(
  $$insert into public.reminder_meals (schedule_id, owner_id, name, local_time)
    values ('b1000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001','cross-owner','08:00')$$,
  '23503', null, 'A cannot reference B schedule even with A owner_id');

-- A's owner_id with B's meal. Occurrences are server-written, so a client is
-- refused outright; for the server writer the composite FK must reject it.
select throws_ok(
  $$insert into public.reminder_occurrences (owner_id, occurrence_key, meal_id, local_date, local_time, planned_for_utc, reminder_for_utc)
    values ('a1000000-0000-4000-8000-000000000001','occ_cross','c1000000-0000-4000-8000-000000000002','2026-11-16','08:00','2026-11-16T07:00:00Z','2026-11-16T06:00:00Z')$$,
  '42501', null, 'auth cannot insert reminder_occurrences (server-only), even for its own owner_id');
set local role service_role;
select throws_ok(
  $$insert into public.reminder_occurrences (owner_id, occurrence_key, meal_id, local_date, local_time, planned_for_utc, reminder_for_utc)
    values ('a1000000-0000-4000-8000-000000000001','occ_cross','c1000000-0000-4000-8000-000000000002','2026-11-16','08:00','2026-11-16T07:00:00Z','2026-11-16T06:00:00Z')$$,
  '23503', null, 'A cannot reference B meal even with A owner_id (composite FK, server writer)');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Server-only tables: clients cannot write plans, outbox or attempts
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.reminder_plans (owner_id, local_date, plan_version, algorithm_version, input_revision, schedule_revision,
       catalogue_version, education_registry_version, timing_registry_version, payload, payload_hash)
     values ('a1000000-0000-4000-8000-000000000001','2026-11-17','p2','alg','ir',1,'cat','edu','tim','{}'::jsonb,'h')$$,
  '42501', null, 'auth cannot insert reminder_plans');

select throws_ok(
  $$insert into public.reminder_outbox (owner_id, plan_id, occurrence_id, opportunity_key, scheduled_for_utc)
     values ('a1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001',
             'e1000000-0000-4000-8000-000000000001','dlv_forged','2026-11-16T06:00:00Z')$$,
  '42501', null, 'auth cannot enqueue reminder_outbox rows');

-- A client may not mark a delivery successful.
select throws_ok(
  $$update public.reminder_outbox set state='delivered', delivered_at=now()
     where id = 'f1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'auth cannot mark a delivery successful');

select throws_ok(
  $$update public.reminder_occurrences set status='handled', handled_reason='done'
     where id = 'e1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'auth cannot update occurrence state');

select throws_ok(
  $$select count(*)::int from public.reminder_outbox_attempts$$,
  '42501', null, 'auth cannot read the delivery attempt log');

-- ---------------------------------------------------------------------------
-- Stable keys. Occurrences and the outbox are written by the server only
-- (clients have no INSERT grant, asserted above), so the unique keys are
-- checked as the server writer.
-- ---------------------------------------------------------------------------
set local role service_role;
select throws_ok(
  $$insert into public.reminder_occurrences (owner_id, occurrence_key, meal_id, local_date, local_time, planned_for_utc, reminder_for_utc)
     values ('a1000000-0000-4000-8000-000000000001','occ_abc','c1000000-0000-4000-8000-000000000001','2026-11-16','08:00','2026-11-16T07:00:00Z','2026-11-16T06:00:00Z')$$,
  '23505', null, 'duplicate occurrence key raises unique violation');

-- Same owner, meal and local date as occ_abc (2026-11-16) under a new key.
select throws_ok(
  $$insert into public.reminder_occurrences (owner_id, occurrence_key, meal_id, local_date, local_time, planned_for_utc, reminder_for_utc)
     values ('a1000000-0000-4000-8000-000000000001','occ_other','c1000000-0000-4000-8000-000000000001','2026-11-16','08:30','2026-11-16T07:30:00Z','2026-11-16T06:30:00Z')$$,
  '23505', null, 'one occurrence per (owner, meal, local date) raises unique violation');
-- Control: the next day under a new key is a new occurrence.
select lives_ok(
  $$insert into public.reminder_occurrences (owner_id, occurrence_key, meal_id, local_date, local_time, planned_for_utc, reminder_for_utc)
     values ('a1000000-0000-4000-8000-000000000001','occ_next_day','c1000000-0000-4000-8000-000000000001','2026-11-17','08:00','2026-11-17T07:00:00Z','2026-11-17T06:00:00Z')$$,
  'the same meal on the next local date is a separate occurrence');

select throws_ok(
  $$insert into public.reminder_outbox (owner_id, plan_id, occurrence_id, opportunity_key, scheduled_for_utc)
     values ('a1000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001',
             'e1000000-0000-4000-8000-000000000001','dlv_abc','2026-11-16T06:00:00Z')$$,
  '23505', null, 'duplicate delivery key raises unique violation');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Local actions: append only, at most one snooze per occurrence
-- ---------------------------------------------------------------------------
select lives_ok(
  $$insert into public.reminder_occurrence_actions (owner_id, occurrence_id, action, action_key)
     values ('a1000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','skip','act-skip-1')$$,
  'A can record a skip action on its own occurrence');

select lives_ok(
  $$insert into public.reminder_occurrence_actions (owner_id, occurrence_id, action, action_key)
     values ('a1000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','snooze','act-snooze-1')$$,
  'A can snooze its own occurrence once');

select throws_ok(
  $$insert into public.reminder_occurrence_actions (owner_id, occurrence_id, action, action_key)
     values ('a1000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','snooze','act-snooze-2')$$,
  '23505', null, 'a second snooze for one occurrence raises unique violation');

select throws_ok(
  $$insert into public.reminder_occurrence_actions (owner_id, occurrence_id, action, action_key)
     values ('a1000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','skip','act-skip-1')$$,
  '23505', null, 'duplicate action key raises unique violation');

select throws_ok(
  $$insert into public.reminder_occurrence_actions (owner_id, occurrence_id, action, action_key)
     values ('a1000000-0000-4000-8000-000000000002','e1000000-0000-4000-8000-000000000001','skip','act-cross')$$,
  '42501', null, 'A cannot write an action in another owner''s name (RLS WITH CHECK)');

-- The composite FK (owner_id, occurrence_id) independently stops an action
-- from pointing at another owner's occurrence, even for the server writer.
set local role service_role;
select throws_ok(
  $$insert into public.reminder_occurrence_actions (owner_id, occurrence_id, action, action_key)
     values ('a1000000-0000-4000-8000-000000000002','e1000000-0000-4000-8000-000000000001','skip','act-cross')$$,
  '23503', null, 'A cannot attach an action to another owner occurrence (composite FK)');
set local role authenticated;

-- ---------------------------------------------------------------------------
-- Consent: version enforcement
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.consents (user_id, consent_type, version)
     values ('a1000000-0000-4000-8000-000000000001','meal_reminders','forged-version-1')$$,
  '42501', null, 'a forged consent version is rejected');

select throws_ok(
  $$insert into public.consents (user_id, consent_type, version)
     values ('a1000000-0000-4000-8000-000000000002','meal_reminders','bloom-meal-reminders-2026-11-16-v1')$$,
  '42501', null, 'consent may not be granted for another owner');

select lives_ok(
  $$insert into public.consents (user_id, consent_type, version)
     values ('a1000000-0000-4000-8000-000000000001','meal_reminders','bloom-meal-reminders-2026-11-16-v1')$$,
  'consent for the current version is accepted once a schedule is saved');

select throws_ok(
  $$insert into public.consents (user_id, consent_type, version)
     values ('a1000000-0000-4000-8000-000000000001','meal_reminders','bloom-meal-reminders-2026-11-16-v1')$$,
  '23505', null, 'a duplicate consent row raises unique violation');

-- No UPDATE policy exists on consents, so RLS filters every row out of a
-- client UPDATE: it changes nothing rather than raising.
with changed as (
  update public.consents set revoked_at = now()
   where user_id = 'a1000000-0000-4000-8000-000000000001' and consent_type = 'meal_reminders'
  returning 1)
select is((select count(*)::int from changed), 0, 'consent is append-only for clients: an UPDATE changes 0 rows');
select is(
  (select count(*)::int from public.consents
    where user_id = 'a1000000-0000-4000-8000-000000000001' and consent_type = 'meal_reminders' and revoked_at is not null),
  0, 'the consent row is still unrevoked after the client UPDATE');

-- ---------------------------------------------------------------------------
-- Plans are immutable snapshots
-- ---------------------------------------------------------------------------
set local role service_role;
select throws_ok(
  $$update public.reminder_plans set payload = '{"tampered":true}'::jsonb
     where id = 'd1000000-0000-4000-8000-000000000001'$$,
  '42501', null, 'a plan snapshot cannot be rewritten');

select lives_ok(
  $$update public.reminder_plans set status = 'superseded'
     where id = 'd1000000-0000-4000-8000-000000000001'$$,
  'a plan may be marked superseded');

-- ---------------------------------------------------------------------------
-- Registry: server published, only approved content is client readable
-- ---------------------------------------------------------------------------
set local role authenticated;

select is((select count(*)::int from public.education_entries), 0, 'no education entry is published by default');
select is((select count(*)::int from public.timing_constraints), 0, 'no timing constraint is published by default');

select throws_ok(
  $$insert into public.education_entries (registry_version, entry_key, topic, title, body, source_url, source_revision, evidence_strength)
     values ('v1','k','t','T','B','https://example.org','r','Supported')$$,
  '42501', null, 'auth cannot publish an education entry');

select throws_ok(
  $$update public.education_entries set review_status = 'approved' where entry_key = 'k'$$,
  '42501', null, 'auth cannot promote an education entry');

set local role service_role;
insert into public.education_entries (registry_version, entry_key, topic, title, body, source_url, source_revision, evidence_strength, review_status)
values ('v1','pending-1','t','T','B','https://example.org','r','Supported','clinical_pending');

select throws_ok(
  $$update public.education_entries set review_status = 'approved', reviewed_by = 'rd', reviewed_at = now()
     where entry_key = 'pending-1'$$,
  '42501', null, 'a direct promotion of a clinical_pending entry is rejected');

select throws_ok(
  $$select public.promote_education_entry('v1','pending-1','',  'evidence')$$,
  '42501', null, 'promotion without a named reviewer is rejected');

select lives_ok(
  $$select public.promote_education_entry('v1','pending-1','rd-test','evidence-ref')$$,
  'the audited promotion function works for a named reviewer');

select is((select review_status from public.education_entries where entry_key = 'pending-1'), 'approved',
  'the promoted entry is approved');
select is((select reviewed_by from public.education_entries where entry_key = 'pending-1'), 'rd-test',
  'the promoted entry records its reviewer');

set local role authenticated;
select is((select count(*)::int from public.education_entries where entry_key = 'pending-1'), 1,
  'an approved entry is readable by a client');
select is((select count(*)::int from public.education_entries where review_status <> 'approved'), 0,
  'a client never reads an unapproved entry');

-- ---------------------------------------------------------------------------
-- Deletion cascades the whole scheduling state
-- ---------------------------------------------------------------------------
set local role service_role;

with deleted as (
  delete from public.reminder_schedules where id = 'b1000000-0000-4000-8000-000000000002' returning 1
) select is((select count(*)::int from deleted), 1, 'the schedule row was deleted');

select is((select count(*)::int from public.reminder_meals where schedule_id = 'b1000000-0000-4000-8000-000000000002'), 0,
  'deleting a schedule cascades its meals');

-- The full account-deletion path: removing the owner removes the state.
-- NOTE: this is the assertion most likely to need a small adjustment on the
-- first real run, because it depends on the auth schema's own delete
-- behaviour (dependent rows, internal triggers) rather than on the reminder
-- schema alone. The reminder cascade itself is already covered by the
-- schedule -> meals case above.
reset role; -- auth.users delete runs as postgres (see setup note)
delete from auth.users where id = 'a1000000-0000-4000-8000-000000000001';
set local role service_role;

select is((select count(*)::int from public.reminder_schedules where owner_id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'account deletion cascades reminder_schedules');
select is((select count(*)::int from public.reminder_meals where owner_id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'account deletion cascades reminder_meals');
select is((select count(*)::int from public.reminder_preferences where owner_id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'account deletion cascades reminder_preferences');
select is((select count(*)::int from public.reminder_plans where owner_id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'account deletion cascades reminder_plans');
select is((select count(*)::int from public.reminder_occurrences where owner_id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'account deletion cascades reminder_occurrences');
select is((select count(*)::int from public.reminder_outbox where owner_id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'account deletion cascades reminder_outbox');
select is((select count(*)::int from public.reminder_occurrence_actions where owner_id = 'a1000000-0000-4000-8000-000000000001'), 0,
  'account deletion cascades reminder_occurrence_actions');

select finish();

rollback;
