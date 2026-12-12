create extension if not exists pgcrypto;

create table public.shared_foods (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('usda', 'off')),
  source_id text not null,
  gtin_upc text,
  name text not null,
  brand text,
  serving_grams numeric not null check (serving_grams > 0),
  serving_label text not null,
  per_100g jsonb not null,
  servings jsonb not null default '[]'::jsonb,
  source_license text not null,
  status text not null default 'active' check (status in ('active', 'revoked')),
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shared_foods_gtin_valid check (gtin_upc is null or gtin_upc ~ '^[0-9]{8,14}$'),
  constraint shared_foods_source_id_nonempty check (char_length(trim(source_id)) > 0),
  constraint shared_foods_name_nonempty check (char_length(trim(name)) > 0)
);
create unique index shared_foods_source_source_id_key on public.shared_foods(source, source_id);
create unique index shared_foods_gtin_upc_key on public.shared_foods(gtin_upc) where gtin_upc is not null;
alter table public.shared_foods enable row level security;
revoke all on public.shared_foods from anon, authenticated;
grant select on public.shared_foods to anon, authenticated;
grant all on public.shared_foods to service_role;
create policy shared_foods_active_public_read on public.shared_foods
  for select to anon, authenticated using (status = 'active');

create table public.custom_food_verifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_entry_id text not null,
  submitted jsonb not null,
  status text not null check (status in ('pending', 'verified', 'already_in_catalog', 'local_only', 'error_retry')),
  reason text,
  attempts integer not null default 0 check (attempts >= 0),
  next_check_at timestamptz,
  result jsonb,
  shared_food_id uuid references public.shared_foods(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint custom_food_verifications_owner_entry_key unique (owner_id, client_entry_id)
);
create index custom_food_verifications_owner_updated_idx on public.custom_food_verifications(owner_id, updated_at desc);
alter table public.custom_food_verifications enable row level security;
revoke all on public.custom_food_verifications from anon, authenticated;
grant select on public.custom_food_verifications to authenticated;
grant all on public.custom_food_verifications to service_role;
create policy custom_food_verifications_select_own on public.custom_food_verifications
  for select to authenticated using ((select auth.uid()) = owner_id);

create table public.food_verification_settings (
  id integer primary key check (id = 1),
  enabled boolean not null default true,
  per_user_per_minute integer not null default 5 check (per_user_per_minute > 0),
  per_user_per_day integer not null default 30 check (per_user_per_day > 0),
  providers text[] not null default '{usda,off}'
);
insert into public.food_verification_settings (id) values (1) on conflict (id) do nothing;
alter table public.food_verification_settings enable row level security;
revoke all on public.food_verification_settings from public, anon, authenticated;
grant all on public.food_verification_settings to service_role;

create table public.food_verification_blocks (
  owner_id uuid primary key,
  reason text not null,
  created_at timestamptz not null default now()
);
alter table public.food_verification_blocks enable row level security;
revoke all on public.food_verification_blocks from public, anon, authenticated;
grant all on public.food_verification_blocks to service_role;

create table public.food_verification_counters (
  day date not null,
  outcome text not null,
  count bigint not null default 0 check (count >= 0),
  primary key (day, outcome)
);
alter table public.food_verification_counters enable row level security;
revoke all on public.food_verification_counters from public, anon, authenticated;
grant all on public.food_verification_counters to service_role;

create or replace function public.check_verification_quota(p_owner uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_settings public.food_verification_settings%rowtype;
  v_minute_count integer;
  v_day_count integer;
begin
  if current_user not in ('postgres', 'service_role') then
    raise exception 'permission denied for check_verification_quota' using errcode = '42501';
  end if;
  select * into v_settings from public.food_verification_settings where id = 1;
  if not found or not v_settings.enabled then return 'disabled'; end if;
  if exists (select 1 from public.food_verification_blocks where owner_id = p_owner) then return 'blocked'; end if;
  select count(*)::integer into v_minute_count from public.custom_food_verifications
    where owner_id = p_owner and updated_at >= now() - interval '1 minute';
  if v_minute_count >= v_settings.per_user_per_minute then return 'rate_limited_minute'; end if;
  select count(*)::integer into v_day_count from public.custom_food_verifications
    where owner_id = p_owner and updated_at >= now() - interval '1 day';
  if v_day_count >= v_settings.per_user_per_day then return 'rate_limited_day'; end if;
  return 'ok';
end;
$$;
revoke all on function public.check_verification_quota(uuid) from public, anon, authenticated;
grant execute on function public.check_verification_quota(uuid) to service_role;

create or replace function public.publish_verified_food(
  p_source text,
  p_source_id text,
  p_gtin_upc text,
  p_name text,
  p_brand text,
  p_serving_grams numeric,
  p_serving_label text,
  p_per_100g jsonb,
  p_servings jsonb,
  p_source_license text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_food_id uuid;
  v_existing_status text;
begin
  if current_user not in ('postgres', 'service_role') then
    raise exception 'permission denied for publish_verified_food' using errcode = '42501';
  end if;

  select id, status into v_food_id, v_existing_status
  from public.shared_foods
  where source = p_source and source_id = p_source_id;
  if v_food_id is not null and v_existing_status = 'revoked' then
    return v_food_id;
  end if;

  if p_gtin_upc is not null then
    select id into v_food_id
    from public.shared_foods
    where gtin_upc = p_gtin_upc
      and not (source = p_source and source_id = p_source_id)
    limit 1;
    if v_food_id is not null then
      return v_food_id;
    end if;
  end if;

  insert into public.shared_foods (source, source_id, gtin_upc, name, brand, serving_grams, serving_label, per_100g, servings, source_license, status, verified_at, updated_at)
  values (p_source, p_source_id, p_gtin_upc, p_name, p_brand, p_serving_grams, p_serving_label, p_per_100g, coalesce(p_servings, '[]'::jsonb), p_source_license, 'active', now(), now())
  on conflict (source, source_id) do update set
    gtin_upc = excluded.gtin_upc, name = excluded.name, brand = excluded.brand,
    serving_grams = excluded.serving_grams, serving_label = excluded.serving_label,
    per_100g = excluded.per_100g, servings = excluded.servings,
    source_license = excluded.source_license, status = public.shared_foods.status, verified_at = now(), updated_at = now()
  where public.shared_foods.status <> 'revoked'
  returning id into v_food_id;

  if v_food_id is null then
    select id into v_food_id from public.shared_foods where source = p_source and source_id = p_source_id;
    return v_food_id;
  end if;

  if p_gtin_upc is not null then
    insert into public.verified_barcode_foods (gtin_upc, name, brand, serving_grams, serving_label, per_100g, servings, verified_at, updated_at)
    values (p_gtin_upc, p_name, p_brand, p_serving_grams, p_serving_label, p_per_100g, coalesce(p_servings, '[]'::jsonb), now(), now())
    on conflict (gtin_upc) do nothing;
  end if;
  return v_food_id;
end;
$$;
revoke all on function public.publish_verified_food(text, text, text, text, text, numeric, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.publish_verified_food(text, text, text, text, text, numeric, text, jsonb, jsonb, text) to service_role;
