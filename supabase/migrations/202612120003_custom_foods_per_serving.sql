-- Mike v9.1 · custom foods carry their FULL per-serving nutrient map.
--
-- custom_foods only had 10 nutrient columns (energy, protein, fiber, calcium, iron, magnesium, vitamin C, vitamin D,
-- vitamin B12, folate), so a synced custom food lost total fat, carbs, potassium, sodium and vitamin A, and would lose every
-- nutrient the v9.1 custom food form adds (saturated, mono, poly and trans fat, sugar, net carbs, cholesterol, ...).
--
-- per_serving is one jsonb object keyed by the app's nutrient ids, amounts PER SERVING as entered, finite numbers only
-- (a blank amount is simply absent). The 10 columns stay and are still written, so older app versions keep working; the
-- app reads the 10 columns first and the jsonb for everything else.
--
-- A client that sends per_serving to a database without this column gets PostgREST PGRST204 and falls back to the 10 columns,
-- so this migration is safe to apply after the new build is out.
--
-- APPROVAL: approved by Fin on Dec 12, 2026, 4:39 PM CT FOR SHIP TIME ONLY. Do NOT apply it now (not to the remote project and
-- not to any shared local stack). Grokius Aralius must be told before it runs. It has not been applied anywhere.
--
-- NUMBERING: this file was first written as 202612120001; the remote project already has 202612120001 (usda_barcode_cache), so it
-- was renumbered to 202612120003 (git mv, SQL unchanged). 202612120002 is the diary_entries.meal check (extra meals).
--
-- Additive and re-runnable. Owner-only RLS (202611150003, 202612110002) already covers every column of the row.

alter table public.custom_foods
  add column if not exists per_serving jsonb;

alter table public.custom_foods
  drop constraint if exists custom_foods_per_serving_shape;
alter table public.custom_foods
  add constraint custom_foods_per_serving_shape
  check (per_serving is null or (jsonb_typeof(per_serving) = 'object' and pg_column_size(per_serving) <= 16384));

comment on column public.custom_foods.per_serving is
  'Full per-serving nutrient map { nutrientId: amount } (finite numbers only). The 10 legacy columns remain authoritative for the nutrients they cover.';
