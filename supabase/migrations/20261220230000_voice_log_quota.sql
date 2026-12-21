-- One rolling window for both cloud parsers. NULL is the shared guest
-- bucket: a caller cannot reset it by changing forwarding headers.
create table public.voice_log_quota (
  owner_id uuid references auth.users(id) on delete cascade,
  attempts timestamptz[] not null default '{}',
  unique nulls not distinct (owner_id)
);
alter table public.voice_log_quota enable row level security;
revoke all on public.voice_log_quota from public, anon, authenticated;

-- Return zero on admission, otherwise whole seconds until the oldest slot expires.
create function public.take_voice_log_slot(p_owner uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  recent timestamptz[];
  stamp timestamptz;
begin
  -- The upsert holds the row lock until commit, including on first use.
  insert into public.voice_log_quota as q (owner_id) values (p_owner)
    on conflict (owner_id) do update set attempts = q.attempts
    returning attempts into recent;
  stamp := clock_timestamp();
  recent := array(select t from unnest(recent) t where t > stamp - interval '60 seconds' order by t);
  if cardinality(recent) >= 10 then
    return ceil(extract(epoch from recent[1] + interval '60 seconds' - stamp))::integer;
  end if;
  update public.voice_log_quota set attempts = array_append(recent, stamp)
    where owner_id = p_owner or (p_owner is null and owner_id is null);
  return 0;
end;
$$;
revoke all on function public.take_voice_log_slot(uuid) from public, anon, authenticated;
grant execute on function public.take_voice_log_slot(uuid) to service_role;
