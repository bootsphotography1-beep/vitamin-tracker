-- Row Level Security: owner isolation for all private tables.
-- Public read is limited to curated catalogue foods (see policies below).
-- No SECURITY DEFINER bypass is introduced in this migration.

alter table public.profiles enable row level security;
alter table public.preferences enable row level security;
alter table public.consents enable row level security;
alter table public.diary_days enable row level security;
alter table public.diary_entries enable row level security;
alter table public.diary_day_totals enable row level security;
alter table public.custom_foods enable row level security;
alter table public.recommendation_responses enable row level security;
alter table public.guest_migrations enable row level security;
alter table public.account_deletion_jobs enable row level security;

-- nutrients / foods / food_nutrients / food_servings / food_catalogue_versions / food_import_staging:
-- authenticated read for curated published catalogue only; writes restricted to service_role.
alter table public.nutrients enable row level security;
alter table public.foods enable row level security;
alter table public.food_nutrients enable row level security;
alter table public.food_servings enable row level security;
alter table public.food_catalogue_versions enable row level security;
alter table public.food_import_staging enable row level security;

-- ---------------------------------------------------------------- audit_log (service_role only)
alter table public.audit_log enable row level security;
-- No client policies: anon/authenticated cannot read or write audit_log.
revoke all on table public.audit_log from anon, authenticated;

-- ---------------------------------------------------------------- profiles
create policy profiles_select_own on public.profiles
  for select using (auth.uid() = id);
create policy profiles_insert_own on public.profiles
  for insert with check (auth.uid() = id);
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- ---------------------------------------------------------------- preferences
create policy preferences_select_own on public.preferences
  for select using (auth.uid() = user_id);
create policy preferences_insert_own on public.preferences
  for insert with check (auth.uid() = user_id);
create policy preferences_update_own on public.preferences
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- consents
create policy consents_select_own on public.consents
  for select using (auth.uid() = user_id);
create policy consents_insert_own on public.consents
  for insert with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- diary_days
create policy diary_days_select_own on public.diary_days
  for select using (auth.uid() = owner_id);
create policy diary_days_insert_own on public.diary_days
  for insert with check (auth.uid() = owner_id);
create policy diary_days_update_own on public.diary_days
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy diary_days_delete_own on public.diary_days
  for delete using (auth.uid() = owner_id);

-- ---------------------------------------------------------------- diary_entries
create policy diary_entries_select_own on public.diary_entries
  for select using (auth.uid() = owner_id);
create policy diary_entries_insert_own on public.diary_entries
  for insert with check (auth.uid() = owner_id);
create policy diary_entries_update_own on public.diary_entries
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
-- Hard deletes are service_role-only (retention jobs); soft delete is an UPDATE via deleted_at.

-- ---------------------------------------------------------------- diary_day_totals
create policy diary_day_totals_select_own on public.diary_day_totals
  for select using (auth.uid() = owner_id);
-- diary_day_totals is server-materialized (service_role only writes); no client write policy.

-- ---------------------------------------------------------------- custom_foods
create policy custom_foods_select_own on public.custom_foods
  for select using (auth.uid() = owner_id);
create policy custom_foods_insert_own on public.custom_foods
  for insert with check (auth.uid() = owner_id);
create policy custom_foods_update_own on public.custom_foods
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
-- Hard deletes are service_role-only (retention jobs); soft delete is an UPDATE via deleted_at.

-- ---------------------------------------------------------------- recommendation_responses
create policy recommendation_responses_select_own on public.recommendation_responses
  for select using (auth.uid() = owner_id);
-- recommendation_responses writes are server/service_role only (no client insert/update/delete policy);
-- clients cannot forge algorithm-audit payloads.

-- ---------------------------------------------------------------- guest_migrations
create policy guest_migrations_select_own on public.guest_migrations
  for select using (auth.uid() = user_id);
create policy guest_migrations_insert_own on public.guest_migrations
  for insert with check (auth.uid() = user_id);
create policy guest_migrations_update_own on public.guest_migrations
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- account_deletion_jobs
create policy account_deletion_jobs_select_own on public.account_deletion_jobs
  for select using (auth.uid() = user_id);
create policy account_deletion_jobs_insert_own on public.account_deletion_jobs
  for insert with check (auth.uid() = user_id);

-- ---------------------------------------------------------------- nutrients (public read of curated registry)
create policy nutrients_select_public on public.nutrients
  for select using (true);

-- ---------------------------------------------------------------- foods: public read only when catalogue version published
create policy foods_select_published on public.foods
  for select using (
    exists (
      select 1 from public.food_catalogue_versions v
      where v.id = foods.catalogue_version_id and v.status = 'published'
    )
  );

-- ---------------------------------------------------------------- food_nutrients: readable only for published foods
create policy food_nutrients_select_published on public.food_nutrients
  for select using (
    exists (
      select 1 from public.foods f
      join public.food_catalogue_versions v on v.id = f.catalogue_version_id
      where f.id = food_nutrients.food_id and v.status = 'published'
    )
  );

-- ---------------------------------------------------------------- food_servings: readable only for published foods
create policy food_servings_select_published on public.food_servings
  for select using (
    exists (
      select 1 from public.foods f
      join public.food_catalogue_versions v on v.id = f.catalogue_version_id
      where f.id = food_servings.food_id and v.status = 'published'
    )
  );

-- ---------------------------------------------------------------- food_catalogue_versions: public read published only
create policy food_catalogue_versions_select_published on public.food_catalogue_versions
  for select using (status = 'published');

-- Writes to catalogue tables: no anon/authenticated write policies => only service_role (bypasses RLS) can write.
-- food_import_staging: no client policies => service_role only.