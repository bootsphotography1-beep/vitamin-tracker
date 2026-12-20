-- pgTAP RLS tests for public.food_lookup_cache and public.coach_memory (llm-gateway).
--
-- STATUS: NOT EXECUTED in this environment (no Docker/Postgres running locally).
-- Run with: supabase start && supabase db reset && supabase test db

begin;
select no_plan();

select has_table('public', 'food_lookup_cache', 'food_lookup_cache exists');
select has_table('public', 'coach_memory', 'coach_memory exists');

select ok(
  (select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'food_lookup_cache'),
  'RLS is enabled on food_lookup_cache'
);
select is(
  (select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'food_lookup_cache'),
  0,
  'food_lookup_cache has no policies (service role only)'
);

select ok(
  (select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'coach_memory'),
  'RLS is enabled on coach_memory'
);

-- Two people; each sees only their own memory row.
insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'a@example.invalid'),
  ('22222222-2222-4222-8222-222222222222', 'b@example.invalid')
on conflict do nothing;

insert into public.coach_memory (user_id, summary) values
  ('11111111-1111-4111-8111-111111111111', 'a'),
  ('22222222-2222-4222-8222-222222222222', 'b');

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}';

select is((select count(*)::int from public.coach_memory), 1, 'A person sees only their own coach memory');
select is((select summary from public.coach_memory), 'a', 'The visible row is their own');
select throws_ok(
  $$ insert into public.coach_memory (user_id) values ('22222222-2222-4222-8222-222222222222') $$,
  '42501', null, 'A person cannot write someone else''s memory'
);
select throws_ok($$ select * from public.food_lookup_cache $$, '42501', null, 'Signed-in clients cannot read the lookup cache');

select * from finish();
rollback;
