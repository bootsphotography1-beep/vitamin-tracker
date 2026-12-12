-- pgTAP RLS & promotion-security tests for barcode_label_submissions and verified_barcode_foods.
--
-- Run with supabase test db (first executed for the mike-151 release, 2026-12-11).
-- Run with: supabase start && supabase db reset && supabase test db

begin;
select no_plan();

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
  u1 uuid := 'b1000000-0000-4000-8000-000000000001';
  u2 uuid := 'b2000000-0000-4000-8000-000000000002';
begin
  insert into auth.users (id, email) values (u1, 'ocr1@example.test') on conflict (id) do nothing;
  insert into auth.users (id, email) values (u2, 'ocr2@example.test') on conflict (id) do nothing;
end $$;

-- 1. User 1 submits a label; user 1 can see their own row, user 2 and anon cannot.
set local role authenticated;
set local request.jwt.claims to '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}';

insert into public.barcode_label_submissions (gtin_upc, submitted_by, name, brand, serving_grams, serving_label, per_serving)
values ('012345678905', 'b1000000-0000-4000-8000-000000000001', 'Oat Milk', 'Demo Brand', 240, '1 cup', '{"energy":120,"protein":3}'::jsonb);

select is(
  (select count(*)::int from public.barcode_label_submissions where gtin_upc = '012345678905'),
  1,
  'Submitter can read their own pending submission'
);

-- Spoofed submitted_by insert fails RLS
select throws_ok(
  $$insert into public.barcode_label_submissions (gtin_upc, submitted_by, name, serving_grams, serving_label, per_serving)
    values ('099999999999', 'b2000000-0000-4000-8000-000000000002', 'Spoofed', 100, '100 g', '{}'::jsonb)$$,
  '42501',
  null,
  'Cannot insert submission attributed to another user'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"b2000000-0000-4000-8000-000000000002","role":"authenticated"}';

select is(
  (select count(*)::int from public.barcode_label_submissions where gtin_upc = '012345678905'),
  0,
  'Other authenticated user cannot read unverified pending submissions'
);

set local role anon;
set local request.jwt.claims to '{}';

select is(
  pg_temp.visible_rows('public.barcode_label_submissions', $$gtin_upc = '012345678905'$$),
  0,
  'Anon cannot read unverified pending submissions'
);

-- 2. Clients cannot write directly to verified_barcode_foods or invoke promotion
set local role authenticated;
select throws_ok(
  $$insert into public.verified_barcode_foods (gtin_upc, name, serving_grams, serving_label, per_100g, servings)
    values ('012345678905', 'Tamper', 100, '100 g', '{}'::jsonb, '[]'::jsonb)$$,
  '42501',
  null,
  'Authenticated user cannot insert directly into verified_barcode_foods'
);

select throws_ok(
  $$select public.promote_barcode_submission((select id from public.barcode_label_submissions limit 1), 'attacker')$$,
  '42501',
  null,
  'Authenticated user cannot invoke promote_barcode_submission'
);

-- 202612110003: the submitter cannot promote their own submission, and the
-- catalogue stays untouched.
set local request.jwt.claims to '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.promote_barcode_submission(
      (select id from public.barcode_label_submissions where gtin_upc = '012345678905' limit 1), 'self-promote')$$,
  '42501',
  null,
  'Signed-in submitter cannot promote their own submission'
);

reset role;
select is(
  (select count(*)::int from public.verified_barcode_foods where gtin_upc = '012345678905'),
  0,
  'A refused promotion writes nothing to verified_barcode_foods'
);
select ok(
  not has_function_privilege('anon', 'public.promote_barcode_submission(uuid, text, text)', 'EXECUTE'),
  'anon has no EXECUTE on promote_barcode_submission'
);
select ok(
  not has_function_privilege('authenticated', 'public.promote_barcode_submission(uuid, text, text)', 'EXECUTE'),
  'authenticated has no EXECUTE on promote_barcode_submission'
);
select ok(
  has_function_privilege('service_role', 'public.promote_barcode_submission(uuid, text, text)', 'EXECUTE'),
  'service_role keeps EXECUTE on promote_barcode_submission'
);

set local role anon;
set local request.jwt.claims to '{}';
select throws_ok(
  $$select public.promote_barcode_submission('00000000-0000-4000-8000-000000000000'::uuid, 'anon')$$,
  '42501',
  null,
  'anon cannot invoke promote_barcode_submission'
);

-- Defence in depth: even if EXECUTE were granted again by mistake, the guard
-- (which reads the caller's role, not current_user) still refuses.
reset role;
grant execute on function public.promote_barcode_submission(uuid, text, text) to authenticated;
set local role authenticated;
set local request.jwt.claims to '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(
  $$select public.promote_barcode_submission(
      (select id from public.barcode_label_submissions where gtin_upc = '012345678905' limit 1), 'self-promote')$$,
  '42501',
  'permission denied for promote_barcode_submission',
  'With EXECUTE re-granted, the in-function guard still refuses a signed-in user'
);
reset role;
revoke execute on function public.promote_barcode_submission(uuid, text, text) from authenticated;

-- 3. Service role promotes submission -> converts perServing to per_100g and exposes read to anon/authenticated
set local role service_role;
select ok(
  public.promote_barcode_submission(
    (select id from public.barcode_label_submissions where gtin_upc = '012345678905' limit 1),
    'admin-1',
    'Verified against FDA label'
  ) is not null,
  'Service role promotes submission to verified catalog'
);

set local role anon;
select is(
  (select (per_100g->>'energy')::numeric from public.verified_barcode_foods where gtin_upc = '012345678905'),
  50.0000::numeric,
  'Anon can read promoted verified_barcode_foods with accurate per-100g conversion'
);

select * from finish();
rollback;
