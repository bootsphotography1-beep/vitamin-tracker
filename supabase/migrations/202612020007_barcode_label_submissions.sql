-- Crowdsourced Nutrition Facts barcode submissions & promoted verified foods catalog.
-- Submissions stay quarantined in `barcode_label_submissions` until explicitly reviewed
-- and promoted by `service_role` via `public.promote_barcode_submission(...)`.

create extension if not exists "pgcrypto";

create table if not exists public.barcode_label_submissions (
  id uuid primary key default gen_random_uuid(),
  gtin_upc text not null,
  submitted_by uuid references auth.users(id) on delete set null,
  name text not null,
  brand text,
  serving_grams numeric not null,
  serving_label text not null,
  per_serving jsonb not null default '{}'::jsonb,
  ocr_metadata jsonb,
  status text not null default 'pending',
  reviewer_notes text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint barcode_submissions_gtin_valid check (gtin_upc ~ '^[0-9]{8,14}$'),
  constraint barcode_submissions_serving_positive check (serving_grams > 0),
  constraint barcode_submissions_name_nonempty check (char_length(trim(name)) > 0),
  constraint barcode_submissions_status_valid check (status in ('pending', 'approved', 'rejected', 'duplicate'))
);

create index if not exists barcode_submissions_status_created_idx
  on public.barcode_label_submissions (status, created_at desc);

create index if not exists barcode_submissions_gtin_idx
  on public.barcode_label_submissions (gtin_upc);

alter table public.barcode_label_submissions enable row level security;

revoke all on public.barcode_label_submissions from anon, authenticated;
grant insert, select on public.barcode_label_submissions to authenticated;
grant insert on public.barcode_label_submissions to anon;

drop policy if exists barcode_submissions_insert_own on public.barcode_label_submissions;
create policy barcode_submissions_insert_own
  on public.barcode_label_submissions
  for insert
  to authenticated, anon
  with check (
    (submitted_by is null and (select auth.uid()) is null)
    or (submitted_by = (select auth.uid()))
  );

drop policy if exists barcode_submissions_select_own on public.barcode_label_submissions;
create policy barcode_submissions_select_own
  on public.barcode_label_submissions
  for select
  to authenticated
  using ((select auth.uid()) = submitted_by);

create table if not exists public.verified_barcode_foods (
  id uuid primary key default gen_random_uuid(),
  gtin_upc text not null unique,
  name text not null,
  brand text,
  serving_grams numeric not null,
  serving_label text not null,
  per_100g jsonb not null default '{}'::jsonb,
  servings jsonb not null default '[]'::jsonb,
  source_submission_id uuid references public.barcode_label_submissions(id) on delete set null,
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint verified_barcode_gtin_valid check (gtin_upc ~ '^[0-9]{8,14}$'),
  constraint verified_barcode_serving_positive check (serving_grams > 0),
  constraint verified_barcode_name_nonempty check (char_length(trim(name)) > 0)
);

alter table public.verified_barcode_foods enable row level security;

revoke all on public.verified_barcode_foods from anon, authenticated;
grant select on public.verified_barcode_foods to anon, authenticated;

drop policy if exists verified_barcode_foods_public_read on public.verified_barcode_foods;
create policy verified_barcode_foods_public_read
  on public.verified_barcode_foods
  for select
  to anon, authenticated
  using (true);

create or replace function public.promote_barcode_submission(
  p_submission_id uuid,
  p_reviewer text,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_sub public.barcode_label_submissions%rowtype;
  v_per_100g jsonb := '{}'::jsonb;
  v_key text;
  v_val numeric;
  v_food_id uuid;
begin
  if current_user not in ('postgres', 'service_role') then
    raise exception 'permission denied for promote_barcode_submission' using errcode = '42501';
  end if;
  if p_reviewer is null or char_length(trim(p_reviewer)) = 0 then
    raise exception 'reviewer is required' using errcode = '22023';
  end if;

  select * into v_sub
  from public.barcode_label_submissions
  where id = p_submission_id
  for update;

  if not found then
    raise exception 'submission % not found', p_submission_id using errcode = 'P0002';
  end if;

  for v_key, v_val in
    select kv.key, kv.value::text::numeric
    from jsonb_each(v_sub.per_serving) as kv
    where jsonb_typeof(kv.value) = 'number'
  loop
    v_per_100g := v_per_100g || jsonb_build_object(
      v_key,
      round((v_val / v_sub.serving_grams) * 100.0, 4)
    );
  end loop;

  insert into public.verified_barcode_foods (
    gtin_upc,
    name,
    brand,
    serving_grams,
    serving_label,
    per_100g,
    servings,
    source_submission_id,
    verified_at,
    updated_at
  ) values (
    v_sub.gtin_upc,
    v_sub.name,
    v_sub.brand,
    v_sub.serving_grams,
    v_sub.serving_label,
    v_per_100g,
    jsonb_build_array(
      jsonb_build_object('label', v_sub.serving_label || ' (' || v_sub.serving_grams || ' g)', 'grams', v_sub.serving_grams),
      jsonb_build_object('label', '100 g', 'grams', 100)
    ),
    v_sub.id,
    now(),
    now()
  )
  on conflict (gtin_upc) do update set
    name = excluded.name,
    brand = excluded.brand,
    serving_grams = excluded.serving_grams,
    serving_label = excluded.serving_label,
    per_100g = excluded.per_100g,
    servings = excluded.servings,
    source_submission_id = excluded.source_submission_id,
    verified_at = now(),
    updated_at = now()
  returning id into v_food_id;

  update public.barcode_label_submissions
  set
    status = 'approved',
    reviewer_notes = p_notes,
    reviewed_by = trim(p_reviewer),
    reviewed_at = now()
  where id = v_sub.id;

  update public.barcode_label_submissions
  set status = 'duplicate'
  where gtin_upc = v_sub.gtin_upc
    and id <> v_sub.id
    and status = 'pending';

  return v_food_id;
end;
$$;

revoke all on function public.promote_barcode_submission(uuid, text, text) from public;
grant execute on function public.promote_barcode_submission(uuid, text, text) to service_role;
