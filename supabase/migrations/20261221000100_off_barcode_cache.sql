-- Additive. Retire the legacy cache separately, after older clients have drained.
create table public.off_barcode_cache (
  gtin text primary key check (gtin ~ '^[0-9]{14}$'),
  product jsonb not null check (
    jsonb_typeof(product) = 'object' and product ? 'gtinUpc'
    and product->>'gtinUpc' ~ '^([0-9]{8}|[0-9]{12,14})$'
    and lpad(product->>'gtinUpc', 14, '0') = gtin
  ),
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
alter table public.off_barcode_cache enable row level security;
revoke all on public.off_barcode_cache from public, anon, authenticated;
grant select, insert, update, delete on public.off_barcode_cache to service_role;
comment on table public.off_barcode_cache is
  'Open Food Facts (https://world.openfoodfacts.org/data), ODbL 1.0. Product reference data only.';
