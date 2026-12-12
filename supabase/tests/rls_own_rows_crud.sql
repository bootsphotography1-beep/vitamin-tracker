-- pgTAP: an authenticated user can select/insert/update/delete (soft delete where
-- the sync model tombstones) their own profile, custom foods, custom meals and
-- diary rows, cannot read another user's rows, and the verification RPCs run
-- for service_role. Added for the mike-151 release check.
begin;
select plan(24);
insert into auth.users (id, email) values
  ('aa000000-0000-4000-8000-0000000000a1','crud-a@example.test'),
  ('bb000000-0000-4000-8000-0000000000b2','crud-b@example.test') on conflict do nothing;
-- B's rows (setup as postgres)
insert into public.profiles (id, display_name) values ('bb000000-0000-4000-8000-0000000000b2','B') on conflict (id) do nothing;
insert into public.custom_foods (id, owner_id, name, serving_grams, serving_label, energy) values ('bbf00000-0000-4000-8000-000000000001','bb000000-0000-4000-8000-0000000000b2','B food',100,'1 serving',100);

set local role authenticated;
set local request.jwt.claims to '{"sub":"aa000000-0000-4000-8000-0000000000a1","role":"authenticated"}';

-- profile
select lives_ok($$insert into public.profiles (id, display_name) values ('aa000000-0000-4000-8000-0000000000a1','A') on conflict (id) do update set display_name='A'$$, 'A inserts own profile');
select is((select display_name from public.profiles where id='aa000000-0000-4000-8000-0000000000a1'), 'A', 'A selects own profile');
select lives_ok($$update public.profiles set display_name='A2' where id='aa000000-0000-4000-8000-0000000000a1'$$, 'A updates own profile');
select is((select display_name from public.profiles where id='aa000000-0000-4000-8000-0000000000a1'), 'A2', 'profile update visible');
select is((select count(*)::int from public.profiles where id='bb000000-0000-4000-8000-0000000000b2'), 0, 'A cannot read B profile');

-- custom food and custom meal (a custom meal syncs as a custom_foods row)
select lives_ok($$insert into public.custom_foods (id, owner_id, client_entry_id, name, serving_grams, serving_label, energy, protein) values
  ('aaf00000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-0000000000a1','cf-1','Overnight oats',240,'1 serving',240,8),
  ('aaf00000-0000-4000-8000-000000000002','aa000000-0000-4000-8000-0000000000a1','quick-1','Custom lunch',100,'1 serving',520,32)$$, 'A inserts own custom food and custom meal');
select is((select count(*)::int from public.custom_foods where owner_id='aa000000-0000-4000-8000-0000000000a1'), 2, 'A selects own custom foods/meals');
select lives_ok($$update public.custom_foods set energy=250 where id='aaf00000-0000-4000-8000-000000000001'$$, 'A updates own custom food');
select is((select energy from public.custom_foods where id='aaf00000-0000-4000-8000-000000000001'), 250::numeric, 'custom food update visible');
select lives_ok($$update public.custom_foods set deleted_at=now() where id='aaf00000-0000-4000-8000-000000000002'$$, 'A deletes own custom meal (soft delete, the sync model)');
select isnt((select deleted_at from public.custom_foods where id='aaf00000-0000-4000-8000-000000000002'), null, 'custom meal tombstoned');
select is((select count(*)::int from public.custom_foods where owner_id='bb000000-0000-4000-8000-0000000000b2'), 0, 'A cannot read B custom foods');

-- diary
select lives_ok($$insert into public.diary_days (id, owner_id, local_date, timezone) values ('aad00000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-0000000000a1','2026-12-11','America/Chicago')$$, 'A inserts own diary day');
select lives_ok($$insert into public.diary_entries (id, owner_id, diary_day_id, client_entry_id, food_ref_type, food_ref_id, food_name, food_source, per_100g_snapshot, grams, meal) values
  ('aae00000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-0000000000a1','aad00000-0000-4000-8000-000000000001','e-1','custom','aaf00000-0000-4000-8000-000000000001','Overnight oats','label','{"energy":104}',240,'breakfast')$$, 'A inserts own diary entry');
select is((select count(*)::int from public.diary_entries where owner_id='aa000000-0000-4000-8000-0000000000a1'), 1, 'A selects own diary entry');
select lives_ok($$update public.diary_entries set grams=200, meal='lunch' where id='aae00000-0000-4000-8000-000000000001'$$, 'A updates own diary entry');
select is((select grams from public.diary_entries where id='aae00000-0000-4000-8000-000000000001'), 200::numeric, 'diary entry update visible');
select lives_ok($$update public.diary_entries set deleted_at=now() where id='aae00000-0000-4000-8000-000000000001'$$, 'A deletes own diary entry (soft delete)');
select lives_ok($$delete from public.diary_days where id='aad00000-0000-4000-8000-000000000001'$$, 'A hard-deletes own diary day');

-- barcode + verification surfaces as the client sees them
select lives_ok($$select count(*) from public.verified_barcode_foods$$, 'A reads verified barcode foods');
select lives_ok($$select count(*) from public.shared_foods$$, 'A reads shared (verified) foods');
select lives_ok($$select count(*) from public.custom_food_verifications where owner_id='aa000000-0000-4000-8000-0000000000a1'$$, 'A reads own verification rows');

-- server-side verification RPCs (service role only)
reset role;
set local role service_role;
select lives_ok($$select public.check_verification_quota('aa000000-0000-4000-8000-0000000000a1')$$, 'service_role: check_verification_quota runs');
select lives_ok($$select public.publish_verified_food('usda','crud-check',null,'Rolled oats',null,40,'1/2 cup','{"energy":379}'::jsonb,'[]'::jsonb,'public-domain')$$, 'service_role: publish_verified_food runs');
select * from finish();
rollback;
