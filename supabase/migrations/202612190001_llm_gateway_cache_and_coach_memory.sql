-- Mike LLM gateway (services/llm-gateway): shared food lookup cache and Coach memory.
--
-- LOCAL MIGRATION FILE ONLY. Not applied to any remote project from this branch.
-- Apply after review with `supabase db push` (or the usual release process).

-- ---------------------------------------------------------------------------
-- 1. food_lookup_cache
--
-- Caches USDA FoodData Central and Open Food Facts answers per normalized
-- query ("usda-whole:chicken breast roasted", "barcode:0012345678905") so a
-- repeated lookup never spends USDA's 1,000 requests per hour per IP.
-- Written and read only by the gateway Worker with the service role (which
-- bypasses RLS). Public reference data: no user id, no diary rows, no health
-- or GLP-1 data, by design. Keys are normalized food phrases only.
-- ---------------------------------------------------------------------------

create table if not exists public.food_lookup_cache (
  cache_key text primary key,
  source text not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  -- Found rows live about 30 days, misses about a day (set by the Worker).
  expires_at timestamptz not null,
  constraint food_lookup_cache_key_shape check (cache_key ~ '^[a-z-]+:[a-z0-9 ]{1,100}$'),
  constraint food_lookup_cache_source_valid check (source in ('usda', 'openfoodfacts')),
  constraint food_lookup_cache_payload_shape check (
    jsonb_typeof(payload) = 'object' and (payload ? 'food' or payload ? 'miss')
  )
);

create index if not exists food_lookup_cache_expires_at_idx on public.food_lookup_cache (expires_at);

alter table public.food_lookup_cache enable row level security;
-- No policies: anon and signed-in clients can neither read nor write. The Worker uses the service role.
revoke all on public.food_lookup_cache from anon, authenticated;

comment on table public.food_lookup_cache is
  'USDA FoodData Central and Open Food Facts lookups cached by normalized query. Service role only (llm-gateway Worker). No user or health data.';

-- ---------------------------------------------------------------------------
-- 2. coach_memory
--
-- Coach (Mike chat) memory: a rolling summary, the last 8 turns and a compact
-- profile (diet, units). One row per person. The Worker reads and writes it
-- with the person's own access token, so these policies are the only access.
-- Deleted with the account (cascade) and never shared with analytics.
-- ---------------------------------------------------------------------------

create table if not exists public.coach_memory (
  user_id uuid primary key references auth.users(id) on delete cascade,
  summary text not null default '',
  turns jsonb not null default '[]',
  profile jsonb not null default '{}',
  updated_at timestamptz not null default now(),
  constraint coach_memory_summary_len check (char_length(summary) <= 1200),
  constraint coach_memory_turns_shape check (jsonb_typeof(turns) = 'array' and jsonb_array_length(turns) <= 8),
  constraint coach_memory_profile_shape check (jsonb_typeof(profile) = 'object')
);

alter table public.coach_memory enable row level security;

revoke all on public.coach_memory from anon;
grant select, insert, update, delete on public.coach_memory to authenticated;

drop policy if exists coach_memory_own_select on public.coach_memory;
create policy coach_memory_own_select on public.coach_memory
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists coach_memory_own_insert on public.coach_memory;
create policy coach_memory_own_insert on public.coach_memory
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists coach_memory_own_update on public.coach_memory;
create policy coach_memory_own_update on public.coach_memory
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists coach_memory_own_delete on public.coach_memory;
create policy coach_memory_own_delete on public.coach_memory
  for delete to authenticated using ((select auth.uid()) = user_id);

comment on table public.coach_memory is
  'Coach chat memory per person: rolling summary, last 8 turns, compact profile. Own-row RLS; read and written by the llm-gateway Worker with the person''s token.';
