-- Shared cache for USDA FoodData Central barcode lookups.
--
-- Written only by the `usda-barcode` Edge Function, which uses the service role (that role bypasses
-- RLS, so no insert/update/delete policy exists for anyone else). The app reads answers through the
-- function; the public SELECT policy below lets anon and signed-in clients read fresh rows directly too.
--
-- Contents are public product reference data keyed by barcode (GTIN-14). There is no user id, no diary
-- entry and no health or GLP-1 data in this table, by design.

create table if not exists public.usda_barcode_cache (
  -- GTIN-14, zero padded: the GS1 uniform form of 8, 12, 13 and 14 digit spellings of one code.
  gtin text primary key,
  -- Array of slimmed FoodData Central items for this code; null when USDA has no such product.
  foods jsonb,
  source text not null default 'usda',
  not_found boolean not null default false,
  fetched_at timestamptz not null default now(),
  -- Found rows live about 30 days, not-found rows about a day (set by the function).
  expires_at timestamptz not null,
  constraint usda_barcode_cache_gtin_valid check (gtin ~ '^[0-9]{14}$'),
  constraint usda_barcode_cache_source_valid check (source in ('usda', 'usda-bulk')),
  constraint usda_barcode_cache_shape check (
    (not_found and foods is null)
    or (not not_found and jsonb_typeof(foods) = 'array' and jsonb_array_length(foods) > 0)
  )
);

-- Lets a purge of expired rows (and the SELECT policy's expires_at test) avoid a full scan.
create index if not exists usda_barcode_cache_expires_at_idx
  on public.usda_barcode_cache (expires_at);

alter table public.usda_barcode_cache enable row level security;

revoke all on public.usda_barcode_cache from anon, authenticated;
grant select on public.usda_barcode_cache to anon, authenticated;

drop policy if exists usda_barcode_cache_public_read on public.usda_barcode_cache;
create policy usda_barcode_cache_public_read
  on public.usda_barcode_cache
  for select
  to anon, authenticated
  using (expires_at > now());

comment on table public.usda_barcode_cache is
  'Cache of USDA FoodData Central branded-food answers per GTIN-14. Service role writes only (usda-barcode Edge Function). Public reference data; no user or health data.';
