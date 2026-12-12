-- pgTAP RLS / tenant-isolation tests for Bloom local Supabase backend.
-- NOT EXECUTED in this environment (Docker/Podman unavailable). See docs/backend/testing.md.
-- Run via: supabase start && supabase db reset && supabase test db

begin;
select no_plan();

-- ---------------------------------------------------------------------------
-- Setup (service_role, bypasses RLS)
-- ---------------------------------------------------------------------------
-- Fixture users go in as the test session role (postgres): service_role has no
-- INSERT/DELETE on auth.users in current Supabase Postgres images.
reset role;

do $$
declare
  a uuid := '11111111-1111-1111-1111-111111111111';
  b uuid := '22222222-2222-2222-2222-222222222222';
begin
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values
    (a, 'a@example.com', crypt('password123', gen_salt('bf')), now(), now(), now()),
    (b, 'b@example.com', crypt('password123', gen_salt('bf')), now(), now(), now())
  on conflict (id) do nothing;

  insert into public.profiles (id, display_name) values (a,'A'),(b,'B') on conflict (id) do nothing;

  -- published catalogue version + food
  insert into public.food_catalogue_versions (id, version, source, status, published_at)
  values ('cccccccc-cccc-cccc-cccc-cccccccccccc','v1','usda-sr-legacy-csv','published',now())
  on conflict (id) do nothing;

  insert into public.nutrients (id, label, unit, category) values ('energy','Energy','kcal','highlighted') on conflict (id) do nothing;

  insert into public.foods (id, external_id, name, catalogue_version_id, source)
  values ('ffffffff-ffff-ffff-ffff-ffffffffffff','ext-1','Apple','cccccccc-cccc-cccc-cccc-cccccccccccc','usda')
  on conflict (id) do nothing;

  insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g)
  values ('ffffffff-ffff-ffff-ffff-ffffffffffff','energy',null)
  on conflict (food_id, nutrient_id) do nothing;

  insert into public.food_servings (food_id, label, grams)
  values ('ffffffff-ffff-ffff-ffff-ffffffffffff','1 medium',150);

  -- diary data for A and B
  insert into public.diary_days (id, owner_id, local_date, timezone)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', a, '2026-11-15', 'UTC'),
         ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', b, '2026-11-15', 'UTC');

  insert into public.diary_entries (id, owner_id, diary_day_id, client_entry_id, food_ref_type, food_ref_id, food_name, food_source, per_100g_snapshot, grams, meal, edit_version)
  values ('90000000-0000-0000-0000-000000000001', a, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'ca', 'catalogue', 'ffffffff-ffff-ffff-ffff-ffffffffffff', 'Apple', 'usda', '{"energy":null}'::jsonb, 100, 'lunch', 1),
         ('90000000-0000-0000-0000-000000000002', b, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'cb', 'catalogue', 'ffffffff-ffff-ffff-ffff-ffffffffffff', 'Apple', 'usda', '{"energy":null}'::jsonb, 100, 'lunch', 1);

  insert into public.diary_day_totals (diary_day_id, owner_id, totals)
  values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', a, '{"energy":100}'::jsonb),
         ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', b, '{"energy":100}'::jsonb);

  insert into public.custom_foods (id, owner_id, name, serving_grams, serving_label, edit_version)
  values ('70000000-0000-0000-0000-000000000001', a, 'MyFood', 100, '1 serving', 1),
         ('70000000-0000-0000-0000-000000000002', b, 'TheirFood', 100, '1 serving', 1);

  insert into public.recommendation_responses (id, owner_id, diary_day_id, algorithm_version, input_revision, source_version, payload)
  values ('60000000-0000-0000-0000-000000000001', a, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'v1','ir','sv','{"rationale":"r"}'::jsonb),
         ('60000000-0000-0000-0000-000000000002', b, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'v1','ir','sv','{"rationale":"r"}'::jsonb);

  insert into public.guest_migrations (id, user_id, client_migration_id, status)
  values ('50000000-0000-0000-0000-000000000001', a, 'm-a', 'completed'),
         ('50000000-0000-0000-0000-000000000002', b, 'm-b', 'completed');

  insert into public.account_deletion_jobs (id, user_id, status)
  values ('40000000-0000-0000-0000-000000000001', a, 'queued'),
         ('40000000-0000-0000-0000-000000000002', b, 'queued');

  insert into public.consents (id, user_id, consent_type, version)
  values ('30000000-0000-0000-0000-000000000001', a, 'terms', 'v1'),
         ('30000000-0000-0000-0000-000000000002', b, 'terms', 'v1');

  insert into public.audit_log (id, actor_id, action)
  values ('20000000-0000-0000-0000-000000000001', a, 'test.action');
end $$;

-- ---------------------------------------------------------------------------
-- Anon: 0 rows on private tables; can read published foods
-- ---------------------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.diary_entries), 0, 'anon sees 0 diary_entries');
select is((select count(*)::int from public.custom_foods), 0, 'anon sees 0 custom_foods');
select is((select count(*)::int from public.diary_days), 0, 'anon sees 0 diary_days');
select is((select count(*)::int from public.diary_day_totals), 0, 'anon sees 0 diary_day_totals');
select is((select count(*)::int from public.recommendation_responses), 0, 'anon sees 0 recommendation_responses');
select is((select count(*)::int from public.guest_migrations), 0, 'anon sees 0 guest_migrations');
select is((select count(*)::int from public.account_deletion_jobs), 0, 'anon sees 0 account_deletion_jobs');
select is((select count(*)::int from public.consents), 0, 'anon sees 0 consents');
select is((select count(*)::int from public.profiles), 0, 'anon sees 0 profiles');
select ok((select count(*) > 0 from public.foods), 'anon can read published foods');
select throws_ok($$select count(*)::int from public.audit_log$$, '42501', null, 'anon cannot read audit_log (permission denied)');

-- anon cannot write audit_log
select throws_ok(
  $$insert into public.audit_log (actor_id, action) values (null, 'x')$$,
  '42501', null, 'anon cannot insert audit_log'
);

-- ---------------------------------------------------------------------------
-- User A cannot access B rows (SELECT/UPDATE/DELETE)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select is((select count(*)::int from public.diary_entries where owner_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B diary_entries');
select is((select count(*)::int from public.custom_foods where owner_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B custom_foods');
select is((select count(*)::int from public.diary_days where owner_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B diary_days');
select is((select count(*)::int from public.diary_day_totals where owner_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B diary_day_totals');
select is((select count(*)::int from public.recommendation_responses where owner_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B recommendation_responses');
select is((select count(*)::int from public.guest_migrations where user_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B guest_migrations');
select is((select count(*)::int from public.account_deletion_jobs where user_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B account_deletion_jobs');
select is((select count(*)::int from public.consents where user_id='22222222-2222-2222-2222-222222222222'), 0, 'A cannot SELECT B consents');

-- UPDATE B row affects 0 rows
with changed as (
  update public.diary_entries set grams=999 where id='90000000-0000-0000-0000-000000000002' returning 1
) select is((select count(*)::int from changed), 0, 'A UPDATE on B diary_entry affects 0 rows');
with changed as (
  update public.custom_foods set name='x' where id='70000000-0000-0000-0000-000000000002' returning 1
) select is((select count(*)::int from changed), 0, 'A UPDATE on B custom_food affects 0 rows');
with changed as (
  update public.diary_days set timezone='X' where id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' returning 1
) select is((select count(*)::int from changed), 0, 'A UPDATE on B diary_day affects 0 rows');

-- DELETE B row affects 0 rows (no client delete policy)
with changed as (
  delete from public.diary_entries where id='90000000-0000-0000-0000-000000000002' returning 1
) select is((select count(*)::int from changed), 0, 'A DELETE on B diary_entry affects 0 rows (policy removed)');
with changed as (
  delete from public.custom_foods where id='70000000-0000-0000-0000-000000000002' returning 1
) select is((select count(*)::int from changed), 0, 'A DELETE on B custom_food affects 0 rows (policy removed)');

-- spoofed owner INSERT fails WITH CHECK
select throws_ok(
  $$insert into public.diary_entries (owner_id, diary_day_id, client_entry_id, food_ref_type, food_name, food_source, per_100g_snapshot, grams, meal, edit_version)
    values ('22222222-2222-2222-2222-222222222222','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','spoof','catalogue','Apple','usda','{}'::jsonb,10,'lunch',1)$$,
  '42501', null, 'spoofed owner INSERT fails WITH CHECK'
);

-- ---------------------------------------------------------------------------
-- authenticated INSERT into catalogue tables fails
-- ---------------------------------------------------------------------------
select throws_ok($$insert into public.foods (external_id, name, catalogue_version_id, source) values ('x','x','cccccccc-cccc-cccc-cccc-cccccccccccc','usda')$$, '42501', null, 'auth cannot insert foods');
select throws_ok($$insert into public.food_nutrients (food_id, nutrient_id, amount_per_100g) values ('ffffffff-ffff-ffff-ffff-ffffffffffff','energy',1)$$, '42501', null, 'auth cannot insert food_nutrients');
select throws_ok($$insert into public.food_servings (food_id, label, grams) values ('ffffffff-ffff-ffff-ffff-ffffffffffff','x',10)$$, '42501', null, 'auth cannot insert food_servings');
select throws_ok($$insert into public.food_catalogue_versions (version, source, status) values ('v2','usda-sr-legacy-csv','draft')$$, '42501', null, 'auth cannot insert food_catalogue_versions');

-- recommendation_responses writes are service_role only
select throws_ok(
  $$insert into public.recommendation_responses (owner_id, algorithm_version, input_revision, source_version, payload) values ('11111111-1111-1111-1111-111111111111','v1','ir','sv','{}'::jsonb)$$,
  '42501', null, 'auth cannot insert recommendation_responses'
);

-- ---------------------------------------------------------------------------
-- duplicate (owner, client_entry_id) upsert idempotency
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.diary_entries (owner_id, diary_day_id, client_entry_id, food_ref_type, food_name, food_source, per_100g_snapshot, grams, meal, edit_version)
    values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','ca','catalogue','Apple','usda','{}'::jsonb,10,'lunch',1)$$,
  '23505', null, 'duplicate (owner, client_entry_id) raises unique violation'
);

-- ---------------------------------------------------------------------------
-- stale edit_version update affects 0 rows
-- ---------------------------------------------------------------------------
with changed as (
  update public.diary_entries set grams=grams where id='90000000-0000-0000-0000-000000000001' and edit_version=999 returning 1
) select is((select count(*)::int from changed), 0, 'stale edit_version update affects 0 rows');

-- ---------------------------------------------------------------------------
-- food_nutrients null preserved end-to-end
-- ---------------------------------------------------------------------------
select ok((select amount_per_100g is null from public.food_nutrients where food_id='ffffffff-ffff-ffff-ffff-ffffffffffff'), 'food_nutrients null preserved');

-- ---------------------------------------------------------------------------
-- transitive ownership: A using A owner but B's day/custom food must FAIL
-- ---------------------------------------------------------------------------
select throws_ok(
  $$insert into public.diary_entries (owner_id, diary_day_id, client_entry_id, food_ref_type, food_name, food_source, per_100g_snapshot, grams, meal, edit_version)
    values ('11111111-1111-1111-1111-111111111111','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','xday','catalogue','Apple','usda','{}'::jsonb,10,'lunch',1)$$,
  '23503', null, 'A cannot reference B diary_day even with A owner_id'
);

select throws_ok(
  $$insert into public.diary_entries (owner_id, diary_day_id, client_entry_id, food_ref_type, food_ref_id, food_name, food_source, per_100g_snapshot, grams, meal, edit_version)
    values ('11111111-1111-1111-1111-111111111111','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','xcustom','custom','70000000-0000-0000-0000-000000000002','TheirFood','label','{}'::jsonb,10,'lunch',1)$$,
  '23503', null, 'A cannot reference B custom food even with A owner_id'
);

-- ---------------------------------------------------------------------------
-- immutable snapshot columns cannot be mutated by client UPDATE
-- ---------------------------------------------------------------------------
select throws_ok(
  $$update public.diary_entries set food_name='Tampered' where id='90000000-0000-0000-0000-000000000001'$$,
  '42501', null, 'immutable food_name update rejected'
);
select throws_ok(
  $$update public.diary_entries set per_100g_snapshot='{"energy":999}'::jsonb where id='90000000-0000-0000-0000-000000000001'$$,
  '42501', null, 'immutable per_100g_snapshot update rejected'
);

-- ---------------------------------------------------------------------------
-- audit_log readable/writable only by service_role
-- ---------------------------------------------------------------------------
-- authenticated cannot read or write
select throws_ok($$select count(*)::int from public.audit_log$$, '42501', null, 'auth cannot read audit_log');
select throws_ok($$insert into public.audit_log (actor_id, action) values (null,'x')$$, '42501', null, 'auth cannot insert audit_log');

-- service_role can read and write
set local role service_role;
select ok((select count(*) >= 1 from public.audit_log), 'service_role can read audit_log');
insert into public.audit_log (actor_id, action) values (null,'svc.write');
select ok((select count(*) >= 2 from public.audit_log), 'service_role can write audit_log');

select finish();

rollback;
