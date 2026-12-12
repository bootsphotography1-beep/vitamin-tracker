-- Performance: RLS initplan wrappers + covering indexes for foreign keys.
--
-- LOCAL ONLY / HELD FOR APPROVAL: this migration is NOT applied to the remote Supabase project.
-- The owner applies it. It is additive and re-runnable (drop policy if exists + create, create index if not exists).
--
-- 1. RLS initplan. A bare `auth.uid()` in a policy is re-evaluated for every row the policy is checked against.
--    `(select auth.uid())` is uncorrelated, so Postgres plans it once per statement (an InitPlan). Every owner policy
--    created in 202611150003, 202611160005 and 202612040008 is dropped and recreated with the wrapper. Name,
--    command, roles (to ...) and semantics are unchanged; only `auth.uid()` -> `(select auth.uid())`.
--    Policies that never call auth.uid() / current_setting() (public catalogue reads, registry reads) and the
--    barcode policies from 202612020007 (already wrapped) are untouched. No policy uses current_setting().
--
-- 2. Foreign-key indexes. Postgres does not index the referencing side of a foreign key, so deleting a parent row
--    (an account, a diary day, a schedule) sequentially scans each child table. Composite foreign keys
--    (owner_id, x_id) get a composite index with the same column order; its leading owner_id column also covers
--    the plain owner_id foreign key where a table has both.
--
-- 3. Sync pull. src/lib/sync/client.ts `pull()` reads diary_days / diary_entries / custom_foods with
--    `owner_id=eq.<uid>&order=updated_at.asc,id.asc&limit=N` (plus a keyset `or=(updated_at.gt.X,...)`), so the
--    (owner_id, updated_at, id) indexes below serve that query without a sort.
--
-- Not CONCURRENTLY: migrations run in a transaction. The tables are small; the build locks writes briefly.

-- ================================================================ 1 · RLS initplan wrappers

-- ---------------------------------------------------------------- profiles
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using ((select auth.uid()) = id);
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert with check ((select auth.uid()) = id);
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- ---------------------------------------------------------------- preferences
drop policy if exists preferences_select_own on public.preferences;
create policy preferences_select_own on public.preferences
  for select using ((select auth.uid()) = user_id);
drop policy if exists preferences_insert_own on public.preferences;
create policy preferences_insert_own on public.preferences
  for insert with check ((select auth.uid()) = user_id);
drop policy if exists preferences_update_own on public.preferences;
create policy preferences_update_own on public.preferences
  for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------- consents
drop policy if exists consents_select_own on public.consents;
create policy consents_select_own on public.consents
  for select using ((select auth.uid()) = user_id);
drop policy if exists consents_insert_own on public.consents;
create policy consents_insert_own on public.consents
  for insert with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------- diary_days
drop policy if exists diary_days_select_own on public.diary_days;
create policy diary_days_select_own on public.diary_days
  for select using ((select auth.uid()) = owner_id);
drop policy if exists diary_days_insert_own on public.diary_days;
create policy diary_days_insert_own on public.diary_days
  for insert with check ((select auth.uid()) = owner_id);
drop policy if exists diary_days_update_own on public.diary_days;
create policy diary_days_update_own on public.diary_days
  for update using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists diary_days_delete_own on public.diary_days;
create policy diary_days_delete_own on public.diary_days
  for delete using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- diary_entries
drop policy if exists diary_entries_select_own on public.diary_entries;
create policy diary_entries_select_own on public.diary_entries
  for select using ((select auth.uid()) = owner_id);
drop policy if exists diary_entries_insert_own on public.diary_entries;
create policy diary_entries_insert_own on public.diary_entries
  for insert with check ((select auth.uid()) = owner_id);
drop policy if exists diary_entries_update_own on public.diary_entries;
create policy diary_entries_update_own on public.diary_entries
  for update using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- diary_day_totals
drop policy if exists diary_day_totals_select_own on public.diary_day_totals;
create policy diary_day_totals_select_own on public.diary_day_totals
  for select using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- custom_foods
drop policy if exists custom_foods_select_own on public.custom_foods;
create policy custom_foods_select_own on public.custom_foods
  for select using ((select auth.uid()) = owner_id);
drop policy if exists custom_foods_insert_own on public.custom_foods;
create policy custom_foods_insert_own on public.custom_foods
  for insert with check ((select auth.uid()) = owner_id);
drop policy if exists custom_foods_update_own on public.custom_foods;
create policy custom_foods_update_own on public.custom_foods
  for update using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- recommendation_responses
drop policy if exists recommendation_responses_select_own on public.recommendation_responses;
create policy recommendation_responses_select_own on public.recommendation_responses
  for select using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- guest_migrations
drop policy if exists guest_migrations_select_own on public.guest_migrations;
create policy guest_migrations_select_own on public.guest_migrations
  for select using ((select auth.uid()) = user_id);
drop policy if exists guest_migrations_insert_own on public.guest_migrations;
create policy guest_migrations_insert_own on public.guest_migrations
  for insert with check ((select auth.uid()) = user_id);
drop policy if exists guest_migrations_update_own on public.guest_migrations;
create policy guest_migrations_update_own on public.guest_migrations
  for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------- account_deletion_jobs
drop policy if exists account_deletion_jobs_select_own on public.account_deletion_jobs;
create policy account_deletion_jobs_select_own on public.account_deletion_jobs
  for select using ((select auth.uid()) = user_id);
drop policy if exists account_deletion_jobs_insert_own on public.account_deletion_jobs;
create policy account_deletion_jobs_insert_own on public.account_deletion_jobs
  for insert with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------- reminder_schedules
drop policy if exists reminder_schedules_select_own on public.reminder_schedules;
create policy reminder_schedules_select_own on public.reminder_schedules
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists reminder_schedules_insert_own on public.reminder_schedules;
create policy reminder_schedules_insert_own on public.reminder_schedules
  for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists reminder_schedules_update_own on public.reminder_schedules;
create policy reminder_schedules_update_own on public.reminder_schedules
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists reminder_schedules_delete_own on public.reminder_schedules;
create policy reminder_schedules_delete_own on public.reminder_schedules
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- reminder_meals
drop policy if exists reminder_meals_select_own on public.reminder_meals;
create policy reminder_meals_select_own on public.reminder_meals
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists reminder_meals_insert_own on public.reminder_meals;
create policy reminder_meals_insert_own on public.reminder_meals
  for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists reminder_meals_update_own on public.reminder_meals;
create policy reminder_meals_update_own on public.reminder_meals
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists reminder_meals_delete_own on public.reminder_meals;
create policy reminder_meals_delete_own on public.reminder_meals
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- reminder_preferences
drop policy if exists reminder_preferences_select_own on public.reminder_preferences;
create policy reminder_preferences_select_own on public.reminder_preferences
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists reminder_preferences_insert_own on public.reminder_preferences;
create policy reminder_preferences_insert_own on public.reminder_preferences
  for insert to authenticated with check ((select auth.uid()) = owner_id);
drop policy if exists reminder_preferences_update_own on public.reminder_preferences;
create policy reminder_preferences_update_own on public.reminder_preferences
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists reminder_preferences_delete_own on public.reminder_preferences;
create policy reminder_preferences_delete_own on public.reminder_preferences
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- reminder_occurrences
drop policy if exists reminder_occurrences_select_own on public.reminder_occurrences;
create policy reminder_occurrences_select_own on public.reminder_occurrences
  for select to authenticated using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- reminder_plans
drop policy if exists reminder_plans_select_own on public.reminder_plans;
create policy reminder_plans_select_own on public.reminder_plans
  for select to authenticated using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- reminder_outbox
drop policy if exists reminder_outbox_select_own on public.reminder_outbox;
create policy reminder_outbox_select_own on public.reminder_outbox
  for select to authenticated using ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- reminder_occurrence_actions
drop policy if exists reminder_occurrence_actions_select_own on public.reminder_occurrence_actions;
create policy reminder_occurrence_actions_select_own on public.reminder_occurrence_actions
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists reminder_occurrence_actions_insert_own on public.reminder_occurrence_actions;
create policy reminder_occurrence_actions_insert_own on public.reminder_occurrence_actions
  for insert to authenticated with check ((select auth.uid()) = owner_id);

-- ---------------------------------------------------------------- account_documents
drop policy if exists account_documents_select_own on public.account_documents;
create policy account_documents_select_own on public.account_documents
  for select using ((select auth.uid()) = owner_id);
drop policy if exists account_documents_insert_own on public.account_documents;
create policy account_documents_insert_own on public.account_documents
  for insert with check ((select auth.uid()) = owner_id);
drop policy if exists account_documents_update_own on public.account_documents;
create policy account_documents_update_own on public.account_documents
  for update using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

-- ================================================================ 2 · Foreign-key covering indexes
create index if not exists idx_account_deletion_jobs_user_id
  on public.account_deletion_jobs (user_id);
create index if not exists idx_diary_day_totals_owner_id_diary_day_id
  on public.diary_day_totals (owner_id, diary_day_id);             -- diary_day_totals_owner_day_fk + owner_id fkey
create index if not exists idx_food_nutrients_nutrient_id
  on public.food_nutrients (nutrient_id);
create index if not exists idx_food_servings_food_id
  on public.food_servings (food_id);
create index if not exists idx_recommendation_responses_diary_day_id
  on public.recommendation_responses (diary_day_id);
create index if not exists idx_recommendation_responses_owner_id_diary_day_id
  on public.recommendation_responses (owner_id, diary_day_id);     -- recommendation_responses_owner_day_fk
create index if not exists idx_reminder_meals_owner_id_schedule_id
  on public.reminder_meals (owner_id, schedule_id);
create index if not exists idx_reminder_occurrence_actions_owner_id_occurrence_id
  on public.reminder_occurrence_actions (owner_id, occurrence_id);
create index if not exists idx_reminder_outbox_owner_id_occurrence_id
  on public.reminder_outbox (owner_id, occurrence_id);
create index if not exists idx_reminder_outbox_owner_id_plan_id
  on public.reminder_outbox (owner_id, plan_id);
create index if not exists idx_reminder_outbox_attempts_owner_id_outbox_id
  on public.reminder_outbox_attempts (owner_id, outbox_id);
-- Two more unindexed foreign keys found on this branch (both `on delete set null`, so user / submission deletes scan them).
create index if not exists idx_barcode_label_submissions_submitted_by
  on public.barcode_label_submissions (submitted_by);
create index if not exists idx_verified_barcode_foods_source_submission_id
  on public.verified_barcode_foods (source_submission_id);

-- ================================================================ 3 · Sync pull keyset ordering
create index if not exists idx_diary_days_owner_id_updated_at_id
  on public.diary_days (owner_id, updated_at, id);
create index if not exists idx_diary_entries_owner_id_updated_at_id
  on public.diary_entries (owner_id, updated_at, id);
create index if not exists idx_custom_foods_owner_id_updated_at_id
  on public.custom_foods (owner_id, updated_at, id);
