-- Mike, 2026-12-22. Manual maintenance only. Both switches below default to false.
-- For a pure SELECT dry run, run just the marked query (WITH ... ORDER BY).
-- For an approved repair, run the whole file as the table owner in one session,
-- changing only the approved switch(es). No trigger changes for a cache-only run.
-- Per-product data from Open Food Facts, https://world.openfoodfacts.org (ODbL 1.0).
-- The allowlist pins the reviewed per-100 g inputs. Any changed inputs are skipped.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
create temporary table mike_kcal_review on commit drop as
-- BEGIN READ-ONLY QUERY
with reviewed(gtin, protein, carbs, fat, fiber, kj) as (
  -- GTIN-14, Mike total carbohydrate basis (EU/AU fibre already added), trusted OFF kJ.
  -- NULL macro means unreported. Only kJ from the exact same product is included.
  values
    ('00000005529001', 6.67, 10, 6.67, null, null),
    ('00000010609255', null, null, 60, 53.333333, null),
    ('00000059898542', 60, null, 4, 100, null),
    ('00033332022488', 30, null, 3.5, 5, null),
    ('00041220524990', 10, 24, 6, null, null),
    ('00048107204013', 50, null, 3.5, 2, null),
    ('00050054743125', 84.848485, null, 6.0606061, 0, null),
    ('00096619053988', 0, 3.94, 0, 0, 66.98),
    ('00099482453794', 75, 10, 0, null, 1445),
    ('00195515033381', 0, 80, 0, null, 1360),
    ('00613302880104', null, 0.42, null, null, null),
    ('00628176357409', null, 6, null, null, null),
    ('00643843801443', null, 34.3, 22.9, 11.4, null),
    ('00647865962991', 6.25, 62.5, 0, 0, null),
    ('00659525897888', null, 7, 6.7, null, null),
    ('00682471001801', null, 33.870176, 16.935088, 16.935088, null),
    ('00688267556623', 66.666667, 10, 6.6666667, null, 1550),
    ('00793573238474', 35, 36.7, 11.7, 28.3, null),
    ('00810089955906', 2.5, null, null, null, null),
    ('00810126660886', 0, null, 100, 0, null),
    ('00810126662057', 0, null, 100, 0, null),
    ('00817598001766', 0, 61.538462, 0, 0, 1046.15384615385),
    ('00842379149566', 0, 100, 0, 0, null),
    ('00847644006094', 73.5, 11.8, 2.94, 5.88, null),
    ('00847644007190', 25, 2, 1, 1, null),
    ('00850019568769', 25, 0, 0, 0, 425),
    ('00850023615206', 0, 6, 0, 7.6, null),
    ('00850066774472', 0, 68, 0, null, 1156),
    ('00850502008208', 11, 3, null, null, null),
    ('00858158005015', 0, 60, 0, null, 1020),
    ('00858180007414', 14, 21, 8, 2, null),
    ('00860001355901', 100, 0, 0, 40, null),
    ('00860012453931', 87, null, 1, 0, null),
    ('00894603002062', null, null, 10, null, null),
    ('01080633321320', 1, null, 2, null, null),
    ('02645045737337', null, 43.47826, 26.086956, 26.086956, null),
    ('03608418939317', 55, 38.6, 0, null, null),
    ('03662072141264', 78, 4.3, 0.6, 0, 1419),
    ('03760222090711', 3.5, 37, 1.5, 28, 492),
    ('03760315160147', 83.333333, 5.5, 2.3333333, 1.5, null),
    ('03830081426072', 76.666667, 7.6666666, 5.6666667, 1.3333333, null),
    ('04069484005037', null, null, 100, null, null),
    ('04250382200543', null, null, 73, null, null),
    ('04251347244091', 50.4, 20.7, 3.3, null, 1330.8),
    ('04260426838939', 7.27, 0.212, 2.94, null, null),
    ('04260698151682', null, null, 100, null, null),
    ('04260718290643', null, null, 73.33, 93.33, null),
    ('04796012054013', 1.25, 11.32, 3.07, 0.07, null),
    ('05056379536768', null, 5.7692308, 1.9230769, 0, null),
    ('05060221206501', 24, 43, 13, 12, 958),
    ('05060469986142', 75, 10.2, 4.4, 2, 1593.2),
    ('05060495112287', 23.076923, 48, 14.153846, 11.538462, null),
    ('05061062523406', 73, 16.8, 1.6, 0.8, 1578.6),
    ('05099811016244', 0, 3.6363636, 0, null, null),
    ('05391517781151', null, 13, 24, 1.6666667, null),
    ('05600240359002', null, 6.6666667, null, null, null),
    ('05700002259141', 19, null, null, null, null),
    ('05905454131940', 96, null, null, null, null),
    ('05998038320267', 31, 46, 11, 29, null),
    ('05999076216161', 84, 5, 2.8, null, null),
    ('05999860701101', 8, 13, null, 8, null),
    ('06430067846305', 32.8, 38.9, 13.6, 24.6, null),
    ('06430067846329', 32.8, 40.3, 11, 24.6, null),
    ('07071963000089', null, null, 88, null, null),
    ('07340135201952', 47, null, null, null, null),
    ('07350014911063', null, 2.6, null, null, null),
    ('07350047521086', 77.5, null, null, null, null),
    ('07610313413775', null, null, 92, null, null),
    ('07610313426973', 8, null, null, null, null),
    ('07702622624093', null, null, 27.548209, 0, null),
    ('07898919865529', 92, 1.6, 0, 0, 1571),
    ('08055774503051', 78.6, null, null, null, null),
    ('08595717704041', null, 25, 20.666667, null, null),
    ('08710522728505', 25, 45, 23.9, 11.1, null),
    ('08713713082387', null, null, 2.4, null, null),
    ('08717403190161', null, null, 1, null, null),
    ('08906045141505', null, 11.7, 4.88, null, null),
    ('09007776001836', 83, 4.4, 2, 0, null),
    ('09324294001941', 2.3, 5.13, 1.21, 1.81, null),
    ('09421907725659', 10, 7, 10, 7, 715)
), current_rows as (
  select r.*, c.product, c.product->'per100g' as n
  from reviewed r join public.off_barcode_cache c using (gtin)
  where c.product #>> '{per100g,energy}' is null
), estimates as (
  select gtin, product, n,
    case
      when jsonb_build_array(n->'protein',n->'carbohydrates',n->'totalFat',n->'fiber')
           <> jsonb_build_array(protein,carbs,fat,fiber)
        or n ?| array['energyKj','energyKJ','energy-kj','polyols','sugarAlcohol','sugarAlcohols']
        then 'review changed inputs'
      when kj is not null then 'OFF kJ'
      when coalesce(protein,0) + coalesce(fat,0) + greatest(carbs,fiber,0) > 110 then 'review inconsistent mass'
      when coalesce(protein,0) = 0 and coalesce(fat,0) = 0 and coalesce(carbs,0) <= coalesce(fiber,0)
        then 'review fibre only'
      when concat_ws(' ', product->>'name',product->>'ingredients') ~* '\m(erythritol|xylitol|maltitol|sorbitol|mannitol|isomalt|lactitol|allulose|polyols?|sugar[- ]alcohols?)\M'
        then 'review sweetener'
      when protein is null or carbs is null or fat is null then 'partial macros'
      else 'complete macros'
    end as basis,
    case when kj is not null then round(kj / 4.184, 6)
      else 4 * (coalesce(protein,0) + greatest(0, carbs - coalesce(fiber,0))) + 9 * coalesce(fat,0)
    end as kcal
  from current_rows
)
select gtin, product->>'name' as product_name, n as before_nutrients, basis,
       case when basis not like 'review%' and kcal between 0 and 1000 then kcal end as after_kcal,
       count(*) over (partition by basis) as basis_count
from estimates
order by basis, gtin;
-- END READ-ONLY QUERY

select basis, count(*) as matched, count(after_kcal) as proposed
from mike_kcal_review group by basis order by basis;
select gtin, product_name, before_nutrients->'energy' as before_kcal, after_kcal, basis
from mike_kcal_review order by basis, gtin;

-- Separate diary approval. Never infer weights or rewrite the older non-null snapshots.
select count(*) as missing_kirkland_330g, round(66.98 / 4.184 * 3.3, 2) as proposed_serving_kcal
from public.diary_entries
where deleted_at is null and grams = 330 and food_name ilike '%coconut water%'
  and per_100g_snapshot->>'energy' is null
  and per_100g_snapshot @> '{"carbohydrates":3.94,"protein":0,"totalFat":0,"fiber":0,"potassium":169.7,"calcium":15.15,"magnesium":10}';

do $repair$
declare
  apply_cache constant boolean := false;
  apply_diary constant boolean := false;
  changed integer;
begin
  if apply_cache then
    update public.off_barcode_cache c
       set product = jsonb_set(c.product, '{per100g,energy}', to_jsonb(r.after_kcal), true)
      from mike_kcal_review r
     where c.gtin = r.gtin and r.after_kcal is not null
       and c.product->'per100g' = r.before_nutrients
       and c.product #>> '{per100g,energy}' is null;
    get diagnostics changed = row_count;
    raise notice 'Updated % OFF products', changed;
  end if;

  if apply_diary then
    -- Exclusive against other writers from before the guard change to commit.
    -- Failure rolls back the trigger state and both updates together.
    lock table public.diary_entries in share row exclusive mode;
    if not exists (select 1 from pg_trigger where tgrelid = 'public.diary_entries'::regclass
        and tgname = 'diary_entries_immutable_snapshot' and tgenabled = 'O') then
      raise exception 'Unexpected diary immutability trigger state';
    end if;
    alter table public.diary_entries disable trigger diary_entries_immutable_snapshot;
    update public.diary_entries
       set per_100g_snapshot = jsonb_set(per_100g_snapshot, '{energy}', to_jsonb(round(66.98 / 4.184, 6)), true),
           updated_at = now(), edit_version = edit_version + 1
     where deleted_at is null and grams = 330 and food_name ilike '%coconut water%'
       and per_100g_snapshot->>'energy' is null
       and per_100g_snapshot @> '{"carbohydrates":3.94,"protein":0,"totalFat":0,"fiber":0,"potassium":169.7,"calcium":15.15,"magnesium":10}';
    get diagnostics changed = row_count;
    if changed > 1 then raise exception 'Expected at most one matching diary row'; end if;
    alter table public.diary_entries enable trigger diary_entries_immutable_snapshot;
    raise notice 'Updated % diary snapshots', changed;
  end if;
end
$repair$;
commit;
