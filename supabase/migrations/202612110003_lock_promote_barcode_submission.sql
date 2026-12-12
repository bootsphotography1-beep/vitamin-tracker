-- Security fix: promote_barcode_submission could be called by any signed-in
-- (or anonymous) user.
--
-- 1. Its guard checked current_user, which inside a SECURITY DEFINER function
--    is always the function owner, so the check never fired.
-- 2. Supabase's default privileges grant EXECUTE on new public functions to
--    anon and authenticated. 202612020007 only revoked from PUBLIC, which does
--    not remove those explicit grants.
-- A signed-in user could submit a label, read back its id, and promote it into
-- the public verified_barcode_foods catalogue.
--
-- This migration replaces the guard (same body otherwise) and revokes EXECUTE
-- from PUBLIC, anon and authenticated. Only service_role keeps EXECUTE.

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
  v_caller text;
begin
  -- Inside a SECURITY DEFINER function current_user is always the owner, so
  -- the caller is read from the role setting (set by PostgREST from the JWT, or
  -- by SET ROLE); a direct admin session with no SET ROLE falls back to the
  -- login role. Only the service role and admin sessions may promote.
  v_caller := coalesce(nullif(current_setting('role', true), 'none'), session_user::text);
  if v_caller not in ('service_role', 'postgres', 'supabase_admin') then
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

revoke all on function public.promote_barcode_submission(uuid, text, text) from public, anon, authenticated;
grant execute on function public.promote_barcode_submission(uuid, text, text) to service_role;
