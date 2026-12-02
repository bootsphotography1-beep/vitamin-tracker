-- TestFlight beta email gate signups.
-- Writes go through the `testflight-signup` Edge Function using service_role.
-- No anon/authenticated client access is granted so the email list cannot be scraped.

create extension if not exists "pgcrypto";
create extension if not exists "citext";

create table if not exists public.testflight_signups (
  id uuid primary key default gen_random_uuid(),
  email citext not null,
  source text not null default 'landing',
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  referrer text,
  status text not null default 'unlocked',
  created_at timestamptz not null default now(),
  last_requested_at timestamptz not null default now(),
  constraint testflight_signups_email_valid
    check (char_length(email::text) <= 254 and position('@' in email::text) > 1),
  constraint testflight_signups_status_valid
    check (status in ('unlocked', 'waitlisted', 'invited', 'installed'))
);

create unique index if not exists testflight_signups_email_uidx
  on public.testflight_signups (email);

create index if not exists testflight_signups_created_at_idx
  on public.testflight_signups (created_at desc);

create index if not exists testflight_signups_status_created_idx
  on public.testflight_signups (status, created_at desc);

alter table public.testflight_signups enable row level security;

-- Strictly service_role only; prevent any client read/write scraping.
revoke all on table public.testflight_signups from anon, authenticated;

comment on table public.testflight_signups is
  'Emails captured via the Mike TestFlight beta landing page. Export for App Store Connect CSV import with: select '''' as "First Name", '''' as "Last Name", email::text as "Email" from public.testflight_signups order by created_at desc;';
