-- pgTAP RLS and constraint tests for public.usda_barcode_cache (USDA barcode edge proxy cache).
--
-- STATUS: NOT EXECUTED in this environment (no Docker/Postgres running locally).
-- Run with: supabase start && supabase db reset && supabase test db

begin;
select no_plan();

-- 1. Table exists, RLS is on, and the only policy is the public read.
select has_table('public', 'usda_barcode_cache', 'usda_barcode_cache table exists');

select ok(
  (
    select c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'usda_barcode_cache'
  ),
  'Row level security is enabled on usda_barcode_cache'
);

select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'usda_barcode_cache'),
  1,
  'Exactly one policy exists on usda_barcode_cache'
);

select is(
  (select count(*)::int from pg_policies
    where schemaname = 'public' and tablename = 'usda_barcode_cache'
      and policyname = 'usda_barcode_cache_public_read' and cmd = 'SELECT'),
  1,
  'The one policy is usda_barcode_cache_public_read for select'
);

-- 2. The service role (the function) writes the seed rows.
set local role service_role;

insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
values ('00070847811169', '[{"fdcId":1,"description":"x"}]'::jsonb, false, now() + interval '1 day');

insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
values ('00000000000017', null, true, now() + interval '1 day');

insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
values ('00000000000048', '[{"fdcId":2,"description":"old"}]'::jsonb, false, now() - interval '1 day');

select is(
  (select count(*)::int from public.usda_barcode_cache where gtin in ('00070847811169', '00000000000017', '00000000000048')),
  3,
  'Service role inserts the found, not-found and expired seed rows'
);

-- 3. Check constraints reject malformed rows (checked as the service role, so RLS is not the reason).
select throws_ok(
  $$insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
    values ('0007084781116', '[{"fdcId":3,"description":"x"}]'::jsonb, false, now() + interval '1 day')$$,
  '23514',
  null,
  'A 13 digit gtin is rejected (gtin must be 14 digits)'
);

select throws_ok(
  $$insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
    values ('000708478111699', '[{"fdcId":3,"description":"x"}]'::jsonb, false, now() + interval '1 day')$$,
  '23514',
  null,
  'A 15 digit gtin is rejected (gtin must be 14 digits)'
);

select throws_ok(
  $$insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
    values ('0007084781116A', '[{"fdcId":3,"description":"x"}]'::jsonb, false, now() + interval '1 day')$$,
  '23514',
  null,
  'A gtin with a non-digit is rejected'
);

select throws_ok(
  $$insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
    values ('00000000000055', '[{"fdcId":3,"description":"x"}]'::jsonb, true, now() + interval '1 day')$$,
  '23514',
  null,
  'not_found = true with non-null foods is rejected'
);

select throws_ok(
  $$insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
    values ('00000000000062', null, false, now() + interval '1 day')$$,
  '23514',
  null,
  'not_found = false with null foods is rejected'
);

-- 4. anon: reads the fresh found row only; no writes at all.
set local role anon;
set local request.jwt.claims to '{}';

select is(
  (select count(*)::int from public.usda_barcode_cache where gtin = '00070847811169'),
  1,
  'Anon can read a fresh found row'
);

select is(
  (select count(*)::int from public.usda_barcode_cache where gtin = '00000000000017'),
  1,
  'Anon can read a fresh not-found row'
);

select is(
  (select count(*)::int from public.usda_barcode_cache where gtin = '00000000000048'),
  0,
  'Anon cannot read an expired row'
);

select throws_ok(
  $$insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
    values ('00000000000079', null, true, now() + interval '1 day')$$,
  '42501',
  null,
  'Anon cannot insert into usda_barcode_cache'
);

select throws_ok(
  $$update public.usda_barcode_cache set not_found = not_found where gtin = '00070847811169'$$,
  '42501',
  null,
  'Anon cannot update usda_barcode_cache'
);

select throws_ok(
  $$delete from public.usda_barcode_cache where gtin = '00070847811169'$$,
  '42501',
  null,
  'Anon cannot delete from usda_barcode_cache'
);

-- 5. authenticated: the same read rules as anon, and the same denied writes.
set local role authenticated;
set local request.jwt.claims to '{"role":"authenticated"}';

select is(
  (select count(*)::int from public.usda_barcode_cache where gtin = '00070847811169'),
  1,
  'Authenticated user can read a fresh found row'
);

select is(
  (select count(*)::int from public.usda_barcode_cache where gtin = '00000000000048'),
  0,
  'Authenticated user cannot read an expired row'
);

select throws_ok(
  $$insert into public.usda_barcode_cache (gtin, foods, not_found, expires_at)
    values ('00000000000086', null, true, now() + interval '1 day')$$,
  '42501',
  null,
  'Authenticated user cannot insert into usda_barcode_cache'
);

select throws_ok(
  $$update public.usda_barcode_cache set not_found = not_found where gtin = '00070847811169'$$,
  '42501',
  null,
  'Authenticated user cannot update usda_barcode_cache'
);

select throws_ok(
  $$delete from public.usda_barcode_cache where gtin = '00070847811169'$$,
  '42501',
  null,
  'Authenticated user cannot delete from usda_barcode_cache'
);

-- 6. The denied writes changed nothing: the seed rows are still there for the service role.
set local role service_role;

select is(
  (select count(*)::int from public.usda_barcode_cache where gtin in ('00070847811169', '00000000000017', '00000000000048')),
  3,
  'Denied anon and authenticated writes left the seed rows untouched'
);

select * from finish();
rollback;
