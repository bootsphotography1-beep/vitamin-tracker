-- Bloom v5 · meal reminders, outbox and the education registry.
--
-- STATUS: WRITTEN, NEVER EXECUTED. Docker/Podman are not available in this
-- environment, so this migration, the seed and every pgTAP file in this
-- repository remain unexecuted (see docs/backend/testing.md). Nothing below is
-- a proof that the SQL runs or that the RLS behaves. The statements are
-- written to PostgreSQL 15 (supabase/config.toml) and follow the conventions
-- of the four existing migrations, which this file does NOT modify.
--
-- Design source: docs/backend/meal-reminder-system-plan.md (approved plan)
-- with the binding decisions from docs/design/v5/README.md:
--   • lead 60 min; snooze 15 min, at most once per occurrence;
--   • caps: 1 opportunity per meal, 3 per local day;
--   • consent is OFF until a schedule is saved AND the user explicitly
--     enables planning with the CURRENT consent version;
--   • a STABLE logical occurrence key survives plan revisions, so a replan
--     cannot reset the caps or create a second delivery;
--   • DST: nonexistent local times are SKIPPED, ambiguous ones use the
--     earlier instant once;
--   • no exactly-once remote delivery is claimed; an ambiguous transport
--     outcome is represented explicitly and is never auto-retried.
--
-- Ownership transitivity: owner -> schedule -> meal -> occurrence -> outbox,
-- and owner -> plan -> outbox. Every step is a composite foreign key that
-- includes owner_id, so a row can never point at another owner's row.

-- ============================================================================
-- 0 · Consent policy versions
-- ============================================================================
-- The version a client may grant consent for. Clients cannot invent a
-- version (the trigger in section 8 rejects it) and cannot promote a pending
-- version (see section 7).

create table public.reminder_consent_policies (
  version     text primary key,
  status      text not null default 'current' check (status in ('current','superseded')),
  notes       text,
  created_at  timestamptz not null default now()
);

create unique index reminder_consent_policies_single_current_idx
  on public.reminder_consent_policies (status) where status = 'current';

insert into public.reminder_consent_policies (version, status, notes)
values (
  'bloom-meal-reminders-2026-11-16-v1',
  'current',
  'Owner-approved consent policy version for meal reminder planning (v5 design handoff, 2026-11-16).'
)
on conflict (version) do nothing;

-- ============================================================================
-- 1 · Owner-scoped schedule, meals and preferences
-- ============================================================================

create table public.reminder_schedules (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references auth.users(id) on delete cascade,
  timezone           text not null,                         -- IANA id, e.g. 'Europe/Berlin'
  bedtime_local_time time,                                 -- local HH:mm
  quiet_start        time,                                 -- local HH:mm, may cross midnight
  quiet_end          time,
  revision           int not null default 1 check (revision >= 1),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  deleted_at         timestamptz,
  constraint reminder_schedules_owner_id_id_key unique (owner_id, id)
);

-- One ACTIVE schedule per owner (soft-deleted schedules do not block a new one).
create unique index reminder_schedules_one_active_per_owner_idx
  on public.reminder_schedules (owner_id) where deleted_at is null;

create index reminder_schedules_owner_idx on public.reminder_schedules (owner_id);

create table public.reminder_meals (
  id          uuid primary key default gen_random_uuid(),
  schedule_id uuid not null,
  owner_id    uuid not null,
  name        text not null check (length(btrim(name)) between 1 and 120),
  role        text check (role is null or role in ('breakfast','lunch','dinner','snacks')),
  local_time  time not null,
  -- EXPLICIT: 0 = same local day as the plan day, 1 = next local day.
  day_offset  smallint not null default 0 check (day_offset in (0,1)),
  sort_order  int not null default 0,
  enabled     boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint reminder_meals_owner_id_id_key unique (owner_id, id),
  constraint reminder_meals_schedule_id_id_key unique (schedule_id, id),
  -- ownership transitivity: the meal's schedule must belong to the same owner
  constraint reminder_meals_owner_schedule_fk
    foreign key (owner_id, schedule_id)
    references public.reminder_schedules (owner_id, id) on delete cascade
);

create index reminder_meals_schedule_idx on public.reminder_meals (schedule_id, sort_order);
create index reminder_meals_owner_idx on public.reminder_meals (owner_id);

create table public.reminder_preferences (
  owner_id            uuid primary key references auth.users(id) on delete cascade,
  lead_minutes        int not null default 60 check (lead_minutes between 1 and 720),
  per_meal_cap        int not null default 1 check (per_meal_cap between 1 and 5),
  daily_cap           int not null default 3 check (daily_cap between 1 and 12),
  max_snoozes         int not null default 1 check (max_snoozes between 0 and 3),
  snooze_minutes      int not null default 15 check (snooze_minutes between 1 and 120),
  min_spacing_minutes int not null default 60 check (min_spacing_minutes between 0 and 720),
  allowed_transports  text[] not null default '{}',
  updated_at          timestamptz not null default now(),
  constraint reminder_preferences_owner_id_id_key unique (owner_id, id)
);

-- ============================================================================
-- 2 · Versioned plans (server written, snapshot immutable)
-- ============================================================================

create table public.reminder_plans (
  id                         uuid primary key default gen_random_uuid(),
  owner_id                   uuid not null references auth.users(id) on delete cascade,
  local_date                 date not null,
  plan_version               text not null,
  algorithm_version          text not null,
  input_revision             text not null,
  schedule_revision          int not null,
  catalogue_version          text not null,
  education_registry_version text not null,
  timing_registry_version    text not null,
  payload                    jsonb not null,
  payload_hash               text not null,
  status                     text not null default 'active'
                             check (status in ('active','superseded','expired')),
  created_at                 timestamptz not null default now(),
  expires_at                 timestamptz,
  constraint reminder_plans_owner_id_id_key unique (owner_id, id),
  constraint reminder_plans_owner_local_version_key unique (owner_id, local_date, plan_version)
);

create index reminder_plans_owner_date_idx on public.reminder_plans (owner_id, local_date);

-- The snapshot columns of a plan never change once written. A newer plan is a
-- NEW row; an old row is marked superseded, never rewritten.
create or replace function public.reminder_plans_immutable_snapshot()
returns trigger
language plpgsql
as $$
begin
  if new.owner_id is distinct from old.owner_id
     or new.local_date is distinct from old.local_date
     or new.plan_version is distinct from old.plan_version
     or new.algorithm_version is distinct from old.algorithm_version
     or new.input_revision is distinct from old.input_revision
     or new.schedule_revision is distinct from old.schedule_revision
     or new.catalogue_version is distinct from old.catalogue_version
     or new.education_registry_version is distinct from old.education_registry_version
     or new.timing_registry_version is distinct from old.timing_registry_version
     or new.payload is distinct from old.payload
     or new.payload_hash is distinct from old.payload_hash then
    raise exception 'reminder plan snapshot columns are immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger reminder_plans_immutable_snapshot_trg
  before update on public.reminder_plans
  for each row execute function public.reminder_plans_immutable_snapshot();

-- ============================================================================
-- 3 · The stable logical occurrence registry
-- ============================================================================
-- One row per (owner, meal, local date). The row SURVIVES plan revisions, so
-- a replan cannot reset the caps and a handled occurrence cannot produce a
-- second delivery.

create table public.reminder_occurrences (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null,
  occurrence_key    text not null,
  meal_id           uuid not null,
  local_date        date not null,
  local_time        time not null,
  day_offset        smallint not null default 0 check (day_offset in (0,1)),
  planned_for_utc   timestamptz not null,
  reminder_for_utc  timestamptz not null,
  dst_resolution    text not null default 'exact'
                    check (dst_resolution in ('exact','ambiguous_first_occurrence','nonexistent_skipped')),
  status            text not null default 'open'
                    check (status in ('open','snoozed','handled','skipped','suppressed')),
  handled_reason    text check (handled_reason is null or handled_reason in ('logged','done','skipped')),
  snooze_count      int not null default 0 check (snooze_count between 0 and 3),
  snoozed_until     timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint reminder_occurrences_owner_id_id_key unique (owner_id, id),
  -- the STABLE key, and the structural backstop behind it
  constraint reminder_occurrences_owner_key_key unique (owner_id, occurrence_key),
  constraint reminder_occurrences_owner_meal_date_key unique (owner_id, meal_id, local_date),
  -- ownership transitivity: the meal must belong to the same owner
  constraint reminder_occurrences_owner_meal_fk
    foreign key (owner_id, meal_id)
    references public.reminder_meals (owner_id, id) on delete cascade
);

create index reminder_occurrences_owner_date_idx on public.reminder_occurrences (owner_id, local_date);
create index reminder_occurrences_owner_status_idx on public.reminder_occurrences (owner_id, status);

-- ============================================================================
-- 4 · The outbox (transactional claim queue)
-- ============================================================================

create table public.reminder_outbox (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null,
  plan_id           uuid not null,
  occurrence_id     uuid not null,
  -- STABLE delivery idempotency key. Unique across owners AND across plan
  -- revisions, so a replan can never create a second delivery.
  opportunity_key   text not null,
  scheduled_for_utc timestamptz not null,
  state             text not null default 'pending'
                    check (state in ('pending','claimed','delivered','suppressed','expired','ambiguous')),
  attempts          int not null default 0 check (attempts between 0 and 3),
  claim_token       uuid,
  claimed_at        timestamptz,
  claim_expires_at  timestamptz,
  delivered_at      timestamptz,
  outcome           text,
  reason_code       text,
  snooze_index      int not null default 0 check (snooze_index between 0 and 3),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint reminder_outbox_owner_id_id_key unique (owner_id, id),
  constraint reminder_outbox_opportunity_key_key unique (opportunity_key),
  -- ownership transitivity: the plan and the occurrence belong to the owner
  constraint reminder_outbox_owner_plan_fk
    foreign key (owner_id, plan_id)
    references public.reminder_plans (owner_id, id) on delete cascade,
  constraint reminder_outbox_owner_occurrence_fk
    foreign key (owner_id, occurrence_id)
    references public.reminder_occurrences (owner_id, id) on delete cascade
);

create index reminder_outbox_due_idx on public.reminder_outbox (state, scheduled_for_utc);
create index reminder_outbox_owner_date_idx on public.reminder_outbox (owner_id, scheduled_for_utc);
create index reminder_outbox_occurrence_idx on public.reminder_outbox (occurrence_id);

-- The delivery attempt log. SERVER ONLY: it is a push/health log and is never
-- exposed through an API (see docs/backend/threat-model.md).
create table public.reminder_outbox_attempts (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null,
  outbox_id       uuid not null,
  attempt_no      int not null check (attempt_no between 1 and 3),
  transport       text not null,
  outcome         text not null
                  check (outcome in ('delivered','failed_retryable','failed_terminal','ambiguous_unknown')),
  reason_code     text,
  idempotency_key text not null,
  occurred_at     timestamptz not null default now(),
  constraint reminder_outbox_attempts_owner_outbox_fk
    foreign key (owner_id, outbox_id)
    references public.reminder_outbox (owner_id, id) on delete cascade
);

create index reminder_outbox_attempts_outbox_idx on public.reminder_outbox_attempts (outbox_id);

-- ============================================================================
-- 5 · Occurrence actions (skip, snooze, mark done)
-- ============================================================================

create table public.reminder_occurrence_actions (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null,
  occurrence_id uuid not null,
  action        text not null check (action in ('skip','snooze','mark_done','dismiss')),
  -- client supplied idempotency key
  action_key    text not null,
  detail        jsonb not null default '{}',
  created_at    timestamptz not null default now(),
  constraint reminder_occurrence_actions_owner_id_id_key unique (owner_id, id),
  constraint reminder_occurrence_actions_owner_key_key unique (owner_id, action_key),
  constraint reminder_occurrence_actions_owner_occurrence_fk
    foreign key (owner_id, occurrence_id)
    references public.reminder_occurrences (owner_id, id) on delete cascade
);

create index reminder_occurrence_actions_occurrence_idx
  on public.reminder_occurrence_actions (occurrence_id);

-- AT MOST ONE SNOOZE PER OCCURRENCE, enforced atomically by the database.
-- The owner-approved value is one snooze of 15 minutes per occurrence; a
-- snooze must never become a drip. Raising max_snoozes above 1 would require
-- changing this index deliberately.
create unique index reminder_occurrence_actions_one_snooze_per_occurrence_idx
  on public.reminder_occurrence_actions (occurrence_id) where action = 'snooze';

-- ============================================================================
-- 6 · The education and timing registries (read-only, server published)
-- ============================================================================
-- NOTHING is seeded into these tables. The five reviewed prototype entries
-- live in backend/reminders/education-registry.ts with review_status
-- 'clinical_pending' and are NOT published, so no clinically-unapproved claim
-- is exposed as approved.

create table public.education_entries (
  id                uuid primary key default gen_random_uuid(),
  registry_version  text not null,
  entry_key         text not null,
  topic             text not null,
  nutrient_id       text,
  title             text not null,
  body              text not null,
  source_url        text not null,
  source_revision   text not null,
  evidence_strength text not null
                    check (evidence_strength in ('Supported','Limited','Insufficient','No evidence located')),
  review_status     text not null default 'draft'
                    check (review_status in ('draft','clinical_pending','approved','blocked')),
  reviewed_by       text,
  reviewed_at       timestamptz,
  created_at        timestamptz not null default now(),
  constraint education_entries_registry_key unique (registry_version, entry_key),
  -- an approved entry always names who reviewed it and when
  constraint education_entries_approved_has_reviewer
    check (review_status <> 'approved' or (reviewed_by is not null and reviewed_at is not null))
);

create index education_entries_registry_idx on public.education_entries (registry_version);

-- Behavioural timing constraints only. There is deliberately NO
-- 'nutrient_timing' kind: the check constraint makes the absence structural.
create table public.timing_constraints (
  constraint_id     text primary key,
  registry_version  text not null,
  kind              text not null
                    check (kind in ('caffeine_window','large_meal_window','light_exposure','caffeine_window_shift')),
  scope             text not null check (scope in ('meal_relative','day_relative')),
  params            jsonb not null default '{}',
  source_url        text not null,
  source_revision   text not null,
  evidence_strength text not null check (evidence_strength in ('Supported','Limited')),
  review_status     text not null default 'draft'
                    check (review_status in ('draft','clinical_pending','approved','blocked')),
  reviewed_by       text,
  reviewed_at       timestamptz,
  created_at        timestamptz not null default now(),
  constraint timing_constraints_approved_has_reviewer
    check (review_status <> 'approved' or (reviewed_by is not null and reviewed_at is not null))
);

create index timing_constraints_registry_idx on public.timing_constraints (registry_version);

-- A direct UPDATE may never move an entry from a pending status to 'approved'.
-- The ONLY promotion path is the audited function below, which sets a
-- transaction-local flag that this guard honours.
create or replace function public.education_entries_guard_review()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('bloom.promotion', true), 'off') = 'on' then
    return new;
  end if;
  if new.review_status is distinct from old.review_status
     and old.review_status = 'clinical_pending'
     and new.review_status = 'approved' then
    raise exception
      'clinical_pending entries may only be approved through public.promote_education_entry(...)'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger education_entries_guard_review_trg
  before update on public.education_entries
  for each row execute function public.education_entries_guard_review();

create or replace function public.timing_constraints_guard_review()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('bloom.promotion', true), 'off') = 'on' then
    return new;
  end if;
  if new.review_status is distinct from old.review_status
     and old.review_status = 'clinical_pending'
     and new.review_status = 'approved' then
    raise exception
      'clinical_pending constraints may only be approved through public.promote_education_entry(...)'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger timing_constraints_guard_review_trg
  before update on public.timing_constraints
  for each row execute function public.timing_constraints_guard_review();

-- The ONLY promotion mechanism. It refuses to run without a named reviewer
-- and an evidence reference, and it records an audit_log row. There is no
-- automatic promotion anywhere: no seed, no cron, no code path.
create or replace function public.promote_education_entry(
  p_registry_version   text,
  p_entry_key          text,
  p_reviewer           text,
  p_evidence_reference text,
  p_reviewed_at        timestamptz default now()
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  if p_reviewer is null or btrim(p_reviewer) = '' then
    raise exception 'a named reviewer is required to approve an education entry' using errcode = '42501';
  end if;
  if p_evidence_reference is null or btrim(p_evidence_reference) = '' then
    raise exception 'an evidence reference is required to approve an education entry' using errcode = '42501';
  end if;

  -- The promotion flag is transaction-local and is honoured only by the
  -- review guard trigger, so a direct UPDATE still cannot promote an entry.
  perform set_config('bloom.promotion', 'on', true);

  update public.education_entries
     set review_status = 'approved',
         reviewed_by = btrim(p_reviewer),
         reviewed_at = p_reviewed_at
   where registry_version = p_registry_version
     and entry_key = p_entry_key
  returning id into v_id;

  perform set_config('bloom.promotion', 'off', true);

  if v_id is null then
    raise exception 'education entry not found: % / %', p_registry_version, p_entry_key using errcode = 'P0002';
  end if;

  insert into public.audit_log (actor_id, action, target_table, target_id, metadata)
  values (
    auth.uid(),
    'education_entry.promoted',
    'education_entries',
    v_id,
    jsonb_build_object(
      'registry_version', p_registry_version,
      'entry_key', p_entry_key,
      'reviewer', btrim(p_reviewer),
      'evidence_reference', btrim(p_evidence_reference)
    )
  );
end;
$$;

revoke all on function public.promote_education_entry(text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.promote_education_entry(text, text, text, text, timestamptz) to service_role;

-- ============================================================================
-- 7 · Consent version enforcement
-- ============================================================================
-- The client may append a consent row for the CURRENT version only, and only
-- once a schedule is saved. A forged version, or consent for a version that
-- is not current, is rejected by the database even if the API layer is
-- bypassed.

create or replace function public.reminder_consent_version_guard()
returns trigger
language plpgsql
as $$
declare
  v_current      text;
  v_has_schedule boolean;
begin
  if new.consent_type <> 'meal_reminders' then
    return new;
  end if;

  -- The server (seed, curation, support flows) may write any row it needs.
  if current_user in ('service_role','postgres','supabase_admin') then
    return new;
  end if;

  -- A client may only write a row for itself.
  if auth.uid() is not null and new.user_id <> auth.uid() then
    raise exception 'consent may only be granted for the current user' using errcode = '42501';
  end if;

  select version into v_current
    from public.reminder_consent_policies
   where status = 'current'
   order by created_at desc
   limit 1;

  if v_current is null or new.version <> v_current then
    raise exception 'meal reminder consent version % is not the current policy version', new.version
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.reminder_schedules s
     where s.owner_id = new.user_id
       and s.deleted_at is null
  ) into v_has_schedule;

  if not v_has_schedule then
    raise exception 'a saved meal schedule is required before reminder consent can be granted'
      using errcode = '42501';
  end if;

  return new;
end;
$$;
create trigger reminder_consent_version_guard_trg
  before insert on public.consents
  for each row execute function public.reminder_consent_version_guard();

-- ============================================================================
-- 8 · Row level security and grants
-- ============================================================================

alter table public.reminder_consent_policies enable row level security;
alter table public.reminder_schedules enable row level security;
alter table public.reminder_meals enable row level security;
alter table public.reminder_preferences enable row level security;
alter table public.reminder_plans enable row level security;
alter table public.reminder_occurrences enable row level security;
alter table public.reminder_outbox enable row level security;
alter table public.reminder_outbox_attempts enable row level security;
alter table public.reminder_occurrence_actions enable row level security;
alter table public.education_entries enable row level security;
alter table public.timing_constraints enable row level security;

-- anon gets nothing anywhere.
revoke all on public.reminder_consent_policies from anon;
revoke all on public.reminder_schedules from anon;
revoke all on public.reminder_meals from anon;
revoke all on public.reminder_preferences from anon;
revoke all on public.reminder_plans from anon;
revoke all on public.reminder_occurrences from anon;
revoke all on public.reminder_outbox from anon;
revoke all on public.reminder_outbox_attempts from anon;
revoke all on public.reminder_occurrence_actions from anon;
revoke all on public.education_entries from anon;
revoke all on public.timing_constraints from anon;

-- authenticated: start from nothing, then grant exactly what a client needs.
revoke all on public.reminder_consent_policies from authenticated;
revoke all on public.reminder_schedules from authenticated;
revoke all on public.reminder_meals from authenticated;
revoke all on public.reminder_preferences from authenticated;
revoke all on public.reminder_plans from authenticated;
revoke all on public.reminder_occurrences from authenticated;
revoke all on public.reminder_outbox from authenticated;
revoke all on public.reminder_outbox_attempts from authenticated;
revoke all on public.reminder_occurrence_actions from authenticated;
revoke all on public.education_entries from authenticated;
revoke all on public.timing_constraints from authenticated;

grant select on public.reminder_consent_policies to authenticated;
grant select, insert, update, delete on public.reminder_schedules to authenticated;
grant select, insert, update, delete on public.reminder_meals to authenticated;
grant select, insert, update, delete on public.reminder_preferences to authenticated;
grant select on public.reminder_plans to authenticated;
grant select on public.reminder_occurrences to authenticated;
grant select on public.reminder_outbox to authenticated;
grant select, insert on public.reminder_occurrence_actions to authenticated;
grant select on public.education_entries to authenticated;
grant select on public.timing_constraints to authenticated;

-- reminder_outbox_attempts stays server-only: it is a delivery log.

-- ---------------------------------------------------------------- policies
create policy reminder_consent_policies_select on public.reminder_consent_policies
  for select to authenticated using (true);

create policy reminder_schedules_select_own on public.reminder_schedules
  for select to authenticated using (auth.uid() = owner_id);
create policy reminder_schedules_insert_own on public.reminder_schedules
  for insert to authenticated with check (auth.uid() = owner_id);
create policy reminder_schedules_update_own on public.reminder_schedules
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy reminder_schedules_delete_own on public.reminder_schedules
  for delete to authenticated using (auth.uid() = owner_id);

create policy reminder_meals_select_own on public.reminder_meals
  for select to authenticated using (auth.uid() = owner_id);
create policy reminder_meals_insert_own on public.reminder_meals
  for insert to authenticated with check (auth.uid() = owner_id);
create policy reminder_meals_update_own on public.reminder_meals
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy reminder_meals_delete_own on public.reminder_meals
  for delete to authenticated using (auth.uid() = owner_id);

create policy reminder_preferences_select_own on public.reminder_preferences
  for select to authenticated using (auth.uid() = owner_id);
create policy reminder_preferences_insert_own on public.reminder_preferences
  for insert to authenticated with check (auth.uid() = owner_id);
create policy reminder_preferences_update_own on public.reminder_preferences
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy reminder_preferences_delete_own on public.reminder_preferences
  for delete to authenticated using (auth.uid() = owner_id);

-- Occurrences are SERVER managed: a client may read its own, never write.
create policy reminder_occurrences_select_own on public.reminder_occurrences
  for select to authenticated using (auth.uid() = owner_id);

-- Plans are SERVER written: a client may read its own, never write.
create policy reminder_plans_select_own on public.reminder_plans
  for select to authenticated using (auth.uid() = owner_id);

-- The outbox is SERVER written: a client may read its own rows (they carry
-- opaque ids, instants and reason codes only), never write. A client can
-- therefore never mark a delivery successful and never enqueue anything.
create policy reminder_outbox_select_own on public.reminder_outbox
  for select to authenticated using (auth.uid() = owner_id);

-- Local user actions: append only, own rows only.
create policy reminder_occurrence_actions_select_own on public.reminder_occurrence_actions
  for select to authenticated using (auth.uid() = owner_id);
create policy reminder_occurrence_actions_insert_own on public.reminder_occurrence_actions
  for insert to authenticated with check (auth.uid() = owner_id);

-- Only APPROVED registry content is readable by clients. A pending entry is
-- served to the preview from code, labelled as pending, and is not published.
create policy education_entries_select_approved on public.education_entries
  for select to authenticated using (review_status = 'approved');
create policy timing_constraints_select_approved on public.timing_constraints
  for select to authenticated using (review_status = 'approved');

-- ============================================================================
-- 9 · Column notes
-- ============================================================================
comment on table public.reminder_schedules is
  'Owner-scoped meal schedule. revision increments on every edit and invalidates outstanding plans.';
comment on table public.reminder_meals is
  'User-authored named meals. day_offset is explicit (0 same day, 1 next day) and never inferred.';
comment on table public.reminder_preferences is
  'Caps and lead time. Owner-approved defaults: lead 60 min, 1 per meal, 3 per local day, 1 snooze of 15 min.';
comment on table public.reminder_plans is
  'Versioned, deterministic plan snapshots. Snapshot columns are immutable; a replan writes a new row.';
comment on table public.reminder_occurrences is
  'Stable logical occurrences (owner + meal + local date). Survives plan revisions so caps cannot be reset and a handled occurrence cannot be delivered twice.';
comment on table public.reminder_outbox is
  'Delivery queue. opportunity_key is the stable idempotency key and is unique across owners and revisions.';
comment on table public.reminder_outbox_attempts is
  'Delivery attempt log. service_role only; never exposed through an API.';
comment on table public.reminder_occurrence_actions is
  'Local user actions (skip, snooze, mark done). At most one snooze per occurrence, enforced by a unique index.';
comment on table public.education_entries is
  'Read-only, source-versioned general education. Nothing is published until a named reviewer approves it.';
comment on table public.timing_constraints is
  'Behavioural timing constraints only. There is deliberately no nutrient-timing kind.';
