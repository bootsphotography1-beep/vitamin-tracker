-- pgTAP RLS, constraint and trigger tests for public.food_suggestions (Blood Buddy -> Mike shadow foods).
--
-- STATUS: NOT EXECUTED in this environment (no Docker/Postgres running locally). Every assertion here is
-- UNVERIFIED until somebody runs:
--     supabase start && supabase db reset && supabase test db
--
-- Covered:
--   * columns exist; no serving / gram / portion / quantity / blood column; RLS enabled; anon has no privileges
--   * owner A: insert (owner_id defaults to auth.uid()), select, update status, delete own rows
--   * owner B: cannot select, update or delete A's rows; cannot insert with owner_id = A
--   * anon: cannot select or insert (42501, no grant and no policy)
--   * check constraints: source, meal, status, blank food_name, reason length (23514)
--   * NULLS NOT DISTINCT unique key: duplicate with meal NULL rejected (23505)
--   * owner_id immutable after insert (42501 from the trigger; run as service_role so RLS is not the guard)
--   * updated_at moves forward on update
--   * deleting the auth user cascades to the owner's suggestions

begin;
select plan(46);

-- ---------------------------------------------------------------------------
-- 1. Schema, RLS and grants (catalogue checks, no role switch)
-- ---------------------------------------------------------------------------
select has_table('public', 'food_suggestions', 'table public.food_suggestions exists');
select has_column('public', 'food_suggestions', 'id', 'column id exists');
select has_column('public', 'food_suggestions', 'owner_id', 'column owner_id exists');
select has_column('public', 'food_suggestions', 'source', 'column source exists');
select has_column('public', 'food_suggestions', 'for_date', 'column for_date exists');
select has_column('public', 'food_suggestions', 'meal', 'column meal exists');
select has_column('public', 'food_suggestions', 'food_name', 'column food_name exists');
select has_column('public', 'food_suggestions', 'search_term', 'column search_term exists');
select has_column('public', 'food_suggestions', 'fdc_id', 'column fdc_id exists');
select has_column('public', 'food_suggestions', 'replaces_food_name', 'column replaces_food_name exists');
select has_column('public', 'food_suggestions', 'reason', 'column reason exists');
select has_column('public', 'food_suggestions', 'status', 'column status exists');
select has_column('public', 'food_suggestions', 'created_at', 'column created_at exists');
select has_column('public', 'food_suggestions', 'updated_at', 'column updated_at exists');

select is(
  (select count(*)::int from information_schema.columns
    where table_schema = 'public' and table_name = 'food_suggestions'
      and column_name ~* '(serving|gram|portion|quantity|blood)'),
  0,
  'no serving, gram, portion, quantity or blood column exists'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'public.food_suggestions'::regclass),
  'row level security is enabled on food_suggestions'
);

select ok(
  (select coalesce(bool_and(indnullsnotdistinct), false) from pg_index
    where indrelid = 'public.food_suggestions'::regclass and indisunique and indnkeyatts = 5),
  'owner/source/date/name/meal unique key is NULLS NOT DISTINCT'
);

select ok(
  exists (select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'food_suggestions'
      and indexdef like '%(owner_id, for_date)%'),
  'index on (owner_id, for_date) exists'
);

select ok(not has_table_privilege('anon', 'public.food_suggestions', 'SELECT'), 'anon has no SELECT privilege');
select ok(not has_table_privilege('anon', 'public.food_suggestions', 'INSERT'), 'anon has no INSERT privilege');

select ok(
  obj_description('public.food_suggestions'::regclass, 'pg_class') is not null,
  'table comment documents the names-only rule'
);

-- ---------------------------------------------------------------------------
-- Setup (service_role bypasses RLS)
-- ---------------------------------------------------------------------------
set local role service_role;

do $$
declare
  ua uuid := 'f1000000-0000-4000-8000-000000000001';
  ub uuid := 'f2000000-0000-4000-8000-000000000002';
begin
  insert into auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  values
    (ua, 'suggest-a@example.com', crypt('password123', gen_salt('bf')), now(), now(), now()),
    (ub, 'suggest-b@example.com', crypt('password123', gen_salt('bf')), now(), now(), now())
  on conflict (id) do nothing;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Owner A: insert, select, update status, delete own rows
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}';

select lives_ok(
  $$insert into public.food_suggestions (source, for_date, meal, food_name, search_term, reason)
    values ('blood-buddy', '2026-12-05', 'breakfast', 'Greek yogurt', 'greek yogurt plain', 'Often logged at breakfast')$$,
  'owner A can insert a suggestion (owner_id defaults to auth.uid())'
);

select lives_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term)
    values ('blood-buddy', '2026-12-05', 'Lentil soup', 'lentil soup')$$,
  'owner A can insert a suggestion with meal NULL'
);

select is(
  (select count(*)::int from public.food_suggestions),
  2,
  'owner A can select own suggestions'
);

select is(
  (select owner_id from public.food_suggestions where food_name = 'Greek yogurt'),
  'f1000000-0000-4000-8000-000000000001'::uuid,
  'owner_id was filled from auth.uid()'
);

with upd as (
  update public.food_suggestions set status = 'added' where food_name = 'Greek yogurt' returning 1
)
select is((select count(*)::int from upd), 1, 'owner A can update status on own suggestion');

select is(
  (select status from public.food_suggestions where food_name = 'Greek yogurt'),
  'added',
  'owner A sees the updated status'
);

with del as (
  delete from public.food_suggestions where food_name = 'Lentil soup' returning 1
)
select is((select count(*)::int from del), 1, 'owner A can delete own suggestion');

-- ---------------------------------------------------------------------------
-- 3. Owner B: no access to A's rows, no spoofed owner on insert
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"f2000000-0000-4000-8000-000000000002","role":"authenticated"}';

select is(
  (select count(*)::int from public.food_suggestions where owner_id = 'f1000000-0000-4000-8000-000000000001'::uuid),
  0,
  'owner B cannot select owner A suggestions'
);

with upd as (
  update public.food_suggestions set status = 'dismissed' where food_name = 'Greek yogurt' returning 1
)
select is((select count(*)::int from upd), 0, 'owner B update on A suggestion affects 0 rows');

with del as (
  delete from public.food_suggestions where food_name = 'Greek yogurt' returning 1
)
select is((select count(*)::int from del), 0, 'owner B delete on A suggestion affects 0 rows');

select throws_ok(
  $$insert into public.food_suggestions (owner_id, source, for_date, food_name, search_term)
    values ('f1000000-0000-4000-8000-000000000001', 'blood-buddy', '2026-12-05', 'Spoofed', 'spoofed')$$,
  '42501',
  null,
  'owner B cannot insert a suggestion with owner_id = A'
);

-- ---------------------------------------------------------------------------
-- 4. anon: no grant, no policy
-- ---------------------------------------------------------------------------
set local role anon;
set local request.jwt.claims to '{}';

select throws_ok(
  $$select count(*) from public.food_suggestions$$,
  '42501',
  null,
  'anon cannot read food_suggestions (no grant, no policy)'
);

select throws_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term)
    values ('blood-buddy', '2026-12-05', 'Anon food', 'anon food')$$,
  '42501',
  null,
  'anon cannot insert food_suggestions'
);

-- ---------------------------------------------------------------------------
-- 5. Check constraints and the NULLS NOT DISTINCT unique key (as owner A)
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims to '{"sub":"f1000000-0000-4000-8000-000000000001","role":"authenticated"}';

select throws_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term)
    values ('other-app', '2026-12-05', 'Bad source', 'bad source')$$,
  '23514',
  null,
  'source other than blood-buddy is rejected'
);

select throws_ok(
  $$insert into public.food_suggestions (source, for_date, meal, food_name, search_term)
    values ('blood-buddy', '2026-12-05', 'brunch', 'Bad meal', 'bad meal')$$,
  '23514',
  null,
  'meal brunch is rejected'
);

select throws_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term, status)
    values ('blood-buddy', '2026-12-05', 'Bad status', 'bad status', 'bogus')$$,
  '23514',
  null,
  'status bogus is rejected'
);

select throws_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term)
    values ('blood-buddy', '2026-12-05', '   ', 'blank name')$$,
  '23514',
  null,
  'blank food_name is rejected'
);

select throws_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term, reason)
    values ('blood-buddy', '2026-12-05', 'Long reason', 'long reason', repeat('x', 281))$$,
  '23514',
  null,
  'reason longer than 280 characters is rejected'
);

select lives_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term)
    values ('blood-buddy', '2026-12-05', 'Oats', 'oats')$$,
  'first Oats suggestion with meal NULL is accepted'
);

select throws_ok(
  $$insert into public.food_suggestions (source, for_date, food_name, search_term)
    values ('blood-buddy', '2026-12-05', 'Oats', 'oats again')$$,
  '23505',
  null,
  'duplicate (owner, source, date, name, meal NULL) is rejected (NULLS NOT DISTINCT)'
);

-- ---------------------------------------------------------------------------
-- 6. owner_id is immutable (trigger). service_role bypasses RLS, so only the trigger can raise here.
-- ---------------------------------------------------------------------------
set local role service_role;

-- Matches public.food_suggestions_guard() in 202612060001_food_suggestions.sql: errcode 42501, message exactly
-- 'food_suggestions owner_id cannot be modified'. An unrelated 42501 (a grant or RLS denial) must not pass this.
select throws_ok(
  $$update public.food_suggestions set owner_id = 'f2000000-0000-4000-8000-000000000002' where food_name = 'Greek yogurt'$$,
  '42501',
  'food_suggestions owner_id cannot be modified',
  'owner_id cannot be changed after insert'
);

-- ---------------------------------------------------------------------------
-- 7. updated_at moves forward on update
-- ---------------------------------------------------------------------------
with before as (
  select updated_at as t0 from public.food_suggestions where food_name = 'Greek yogurt'
), upd as (
  update public.food_suggestions set reason = 'Often logged at breakfast on weekdays'
   where food_name = 'Greek yogurt' returning updated_at
)
select ok(
  (select updated_at from upd) > (select t0 from before),
  'updated_at moves forward when a suggestion is updated'
);

-- ---------------------------------------------------------------------------
-- 8. Deleting the auth user cascades to food_suggestions
-- ---------------------------------------------------------------------------
reset role;

select is(
  (select count(*)::int from public.food_suggestions where owner_id = 'f1000000-0000-4000-8000-000000000001'::uuid),
  2,
  'owner A has 2 suggestions before the auth user is deleted'
);

select lives_ok(
  $$delete from auth.users where id = 'f1000000-0000-4000-8000-000000000001'$$,
  'auth user A can be deleted'
);

select is(
  (select count(*)::int from public.food_suggestions where owner_id = 'f1000000-0000-4000-8000-000000000001'::uuid),
  0,
  'deleting the auth user cascades to food_suggestions'
);

select * from finish();
rollback;
