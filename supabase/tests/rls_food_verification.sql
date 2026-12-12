begin;
select plan(13);

-- Fixture users go in as the test session role (postgres): service_role has no
-- INSERT/DELETE on auth.users in current Supabase Postgres images.
reset role;
insert into auth.users (id, email) values
  ('c1000000-0000-4000-8000-000000000001', 'verify-a@example.test'),
  ('c2000000-0000-4000-8000-000000000002', 'verify-b@example.test')
on conflict (id) do nothing;
insert into public.shared_foods (source, source_id, name, serving_grams, serving_label, per_100g, source_license, status)
values ('usda', 'rls-active', 'Active row', 100, '100 g', '{}', 'public-domain', 'active'),
       ('usda', 'rls-revoked', 'Revoked row', 100, '100 g', '{}', 'public-domain', 'revoked');
insert into public.custom_food_verifications (owner_id, client_entry_id, submitted, status)
values ('c2000000-0000-4000-8000-000000000002', 'entry-b', '{}', 'pending');
insert into public.verified_barcode_foods (gtin_upc, name, serving_grams, serving_label, per_100g, servings)
values ('012345678905', 'Human reviewed', 30, '1 bar', '{"protein":8}', '[]');

set local role anon;
select is((select count(*)::int from public.shared_foods where source_id like 'rls-%'), 1, 'anon sees active foods only');
select throws_ok($$insert into public.shared_foods(source, source_id, name, serving_grams, serving_label, per_100g, source_license) values ('usda','anon-write','x',100,'100 g','{}','public-domain')$$, '42501', null, 'anon cannot insert shared foods');

set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.shared_foods where source_id like 'rls-%'), 1, 'authenticated sees active foods only');
select is((select count(*)::int from public.custom_food_verifications), 0, 'user A cannot see user B verification');
select throws_ok($$update public.shared_foods set name='tampered' where source_id='rls-active'$$, '42501', null, 'authenticated cannot update shared foods');
select throws_ok($$select public.publish_verified_food('usda','no','012345678905','x',null,100,'100 g','{}','[]','public-domain')$$, '42501', null, 'authenticated cannot execute publish');
select throws_ok($$select public.check_verification_quota('c1000000-0000-4000-8000-000000000001')$$, '42501', null, 'authenticated cannot execute quota check');

set local role service_role;
select lives_ok($$select public.publish_verified_food('usda','rls-published','012345678905','Source title',null,100,'100 g','{"protein":20}','[]','public-domain')$$, 'service role publishes source row');
select is((select name from public.verified_barcode_foods where gtin_upc='012345678905'), 'Human reviewed', 'publish does not overwrite existing human-reviewed barcode row');
select is((select count(*)::int from information_schema.columns where table_schema='public' and table_name='shared_foods' and column_name ~* '(owner|user|client)'), 0, 'shared_foods has no owner, user, or client columns');

select is(
  public.publish_verified_food('usda','rls-revoked',null,'Attempted overwrite',null,100,'100 g','{"protein":99}','[]','public-domain'),
  (select id from public.shared_foods where source='usda' and source_id='rls-revoked'),
  're-publishing a revoked row returns its id'
);
select is(
  (select status || ':' || name from public.shared_foods where source='usda' and source_id='rls-revoked'),
  'revoked:Revoked row',
  're-publishing a revoked row keeps it revoked and does not update content'
);
select is(
  public.publish_verified_food('off','off-same-gtin','012345678905','OFF duplicate',null,100,'100 g','{"protein":20}','[]','ODbL-1.0'),
  (select id from public.shared_foods where source='usda' and source_id='rls-published'),
  'publishing a new source with an existing gtin returns the existing shared_foods id without inserting'
);

select * from finish();
rollback;
