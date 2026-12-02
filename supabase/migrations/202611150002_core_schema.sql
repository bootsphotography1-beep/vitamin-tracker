-- Core schema for Bloom (food-first nutrition diary).
-- All private tables are owner-scoped via RLS. See 202611150004_rls.sql.

-- ---------------------------------------------------------------- nutrient registry
create table public.nutrients (
  id            text primary key,                       -- e.g. 'folateDfe'
  label         text not null,
  unit          text not null,                          -- 'kcal'|'g'|'mg'|'mcg'|'mcg DFE'
  category      text not null check (category in ('highlighted','vitamins','minerals')),
  daily_value   numeric,                                -- FDA general DV (adults/children >=4y); null for energy
  sort_order    int not null default 0,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------- profiles / preferences / consents
create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  display_name  text,
  locale        text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.preferences (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  diet          text not null default 'none' check (diet in ('none','vegetarian','vegan')),
  exclusions    text[] not null default '{}',
  updated_at    timestamptz not null default now()
);

create table public.consents (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  consent_type  text not null,                          -- 'terms','privacy','health_data','research'
  version       text not null,
  granted_at    timestamptz not null default now(),
  revoked_at    timestamptz,
  unique (user_id, consent_type, version)
);
create index consents_user_idx on public.consents(user_id);

-- ---------------------------------------------------------------- diary days
create table public.diary_days (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  local_date     date not null,
  timezone       text not null,                         -- IANA tz, e.g. 'America/New_York'
  completed_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (owner_id, local_date)
);
create index diary_days_owner_date_idx on public.diary_days(owner_id, local_date);

-- ---------------------------------------------------------------- global food catalogue (versioned)
create table public.food_catalogue_versions (
  id            uuid primary key default gen_random_uuid(),
  version       text not null unique,                   -- e.g. 'usda-sr-legacy-2018-04-v1'
  source        text not null,                          -- 'usda-sr-legacy-csv'
  source_url    text,
  status        text not null default 'draft' check (status in ('draft','curated','published','retired')),
  created_at    timestamptz not null default now(),
  published_at  timestamptz
);

create table public.foods (
  id            uuid primary key default gen_random_uuid(),
  catalogue_version_id uuid not null references public.food_catalogue_versions(id) on delete restrict,
  external_id    text not null,                         -- stable key, e.g. 'usda-173904'
  fdc_id         int,
  name           text not null,
  qualifier      text,
  source         text not null check (source in ('usda','label')),
  tags           text[] not null default '{}',         -- exclusion tags
  search_tsv     tsvector,
  created_at     timestamptz not null default now(),
  unique (catalogue_version_id, external_id)
);
create index foods_name_trgm_idx on public.foods using gin (name gin_trgm_ops);
create index foods_search_tsv_idx on public.foods using gin (search_tsv);

create table public.food_nutrients (
  food_id        uuid not null references public.foods(id) on delete cascade,
  nutrient_id    text not null references public.nutrients(id) on delete restrict,
  amount_per_100g numeric,                             -- NULL = MISSING/unknown; 0 = known zero
  primary key (food_id, nutrient_id)
);

create table public.food_servings (
  id            uuid primary key default gen_random_uuid(),
  food_id        uuid not null references public.foods(id) on delete cascade,
  label         text not null,
  grams         numeric not null check (grams > 0),
  sort_order    int not null default 0
);

-- ---------------------------------------------------------------- raw import staging
create table public.food_import_staging (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null,
  source        text not null,
  raw_payload   jsonb not null,
  validation_status text not null default 'pending' check (validation_status in ('pending','valid','invalid')),
  validation_errors text[],
  imported_at   timestamptz not null default now(),
  processed_at  timestamptz
);
create index food_import_staging_batch_idx on public.food_import_staging(batch_id);

-- ---------------------------------------------------------------- private custom foods
create table public.custom_foods (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  client_entry_id text,                                -- client-provided idempotency key (optional)
  name          text not null,
  serving_grams  numeric not null check (serving_grams > 0),
  serving_label  text not null,
  -- amounts PER SERVING as entered; null = unknown
  energy        numeric,
  protein       numeric,
  fiber         numeric,
  calcium       numeric,
  iron          numeric,
  magnesium     numeric,
  vitamin_c     numeric,
  vitamin_d     numeric,
  vitamin_b12   numeric,
  folate_dfe    numeric,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  edit_version  int not null default 1,
  deleted_at    timestamptz,                           -- soft delete retained for audit/export
  unique (owner_id, client_entry_id)
);
create index custom_foods_owner_idx on public.custom_foods(owner_id);

-- ---------------------------------------------------------------- diary entries (immutable snapshot)
create table public.diary_entries (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  diary_day_id  uuid not null references public.diary_days(id) on delete cascade,
  client_entry_id text not null,                       -- idempotency key
  food_ref_type text not null check (food_ref_type in ('catalogue','custom')),
  food_ref_id   uuid,                                 -- foods.id or custom_foods.id
  -- immutable snapshot taken at log time
  food_name     text not null,
  food_qualifier text,
  food_source   text not null check (food_source in ('usda','label')),
  fdc_id        int,
  catalogue_version text,                             -- catalogue version string when USDA
  per_100g_snapshot jsonb not null,                   -- nutrient amounts per 100g at log time
  servings_snapshot jsonb,                            -- serving labels/grams at log time
  grams         numeric not null check (grams > 0),
  meal          text not null check (meal in ('breakfast','lunch','dinner','snacks')),
  added_at      timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  edit_version  int not null default 1,
  deleted_at    timestamptz,                          -- soft delete retained for audit/export
  unique (owner_id, client_entry_id)
);
create index diary_entries_owner_day_idx on public.diary_entries(owner_id, diary_day_id);
create index diary_entries_day_idx on public.diary_entries(diary_day_id);

-- ---------------------------------------------------------------- derived totals (materialized on write by trigger or app; stored for read)
create table public.diary_day_totals (
  diary_day_id  uuid primary key references public.diary_days(id) on delete cascade,
  owner_id      uuid not null references auth.users(id) on delete cascade,
  kcal          numeric,
  totals        jsonb not null default '{}',          -- { nutrientId: { sum, complete } }
  computed_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------- recommendation responses (audit)
create table public.recommendation_responses (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  diary_day_id  uuid references public.diary_days(id) on delete set null,
  algorithm_version text not null,
  input_revision    text not null,                    -- hash of day totals + prefs
  source_version    text not null,                    -- catalogue version used
  payload       jsonb not null,                      -- rationale, contributions, coverage, reference basis
  created_at    timestamptz not null default now()
);
create index recommendation_responses_owner_idx on public.recommendation_responses(owner_id, created_at desc);

-- ---------------------------------------------------------------- guest migration tracking
create table public.guest_migrations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  client_migration_id text not null,
  status        text not null default 'pending' check (status in ('pending','completed','failed')),
  imported_counts jsonb,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz,
  unique (user_id, client_migration_id)
);

-- ---------------------------------------------------------------- audit log (minimal, no health payloads)
create table public.audit_log (
  id            uuid primary key default gen_random_uuid(),
  actor_id      uuid references auth.users(id) on delete set null,
  action        text not null,
  target_table  text,
  target_id     uuid,
  metadata      jsonb,                               -- MUST NOT contain health payloads
  created_at    timestamptz not null default now()
);
create index audit_log_actor_idx on public.audit_log(actor_id, created_at desc);

-- ---------------------------------------------------------------- account deletion jobs
create table public.account_deletion_jobs (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  status        text not null default 'queued' check (status in ('queued','running','completed','failed')),
  requested_at  timestamptz not null default now(),
  completed_at  timestamptz,
  error         text
);