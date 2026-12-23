-- PROPOSED ONLY. Not a migration: it is not in supabase/migrations and nothing has run it anywhere.
-- City strength leaderboards for Mike.
--
-- Privacy model
--   * Opt-in. No row in strength_leaderboard_members means you are on no board and can read no board.
--   * City level only. There is no latitude, longitude, postcode or IP column anywhere.
--   * Bodyweight and sex stay in the owner's own row. No other person can select them, and the board function
--     never returns them (nor any weight lifted: weight beside score would give bodyweight away).
--   * Nothing is shown until a board has 10 people.
--   * Scores are written by the server only (service role), never by the client.
--   * Leaving deletes the member row; scores cascade with it.
--
-- RLS ideas / open points
--   * Board reads go through ONE security definer function, so there is no select policy that lets a person
--     list other members. That also means no filtering tricks ("who in my city is exactly 80 kg?").
--   * Scores should be recomputed by an Edge Function that imports src/lib/train/strength (pure TypeScript),
--     reading the person's own synced workouts (workout_items, kind = 'session') and ignoring imported ones
--     (item_id like 'csv-%'). So the leaderboard needs "Save workouts to your account" switched on. Sets are
--     still self-reported; the plausibility cap in the engine only stops typos.
--   * City changes should be limited (e.g. once per 30 days) to stop board hopping.
--   * Small cities: 10 is a floor. A person could still learn a neighbour's tier by joining with friends;
--     raising the floor to 20 for the overall board is cheap if that matters.
--   * Display names need the same report and block path as any user content before launch (App Store 1.2).
--   * Minors: require the in-app age to be 18+ before the switch is offered (age is not stored here).

create table if not exists public.strength_leaderboard_members (
  owner_id      uuid primary key references auth.users(id) on delete cascade,
  display_name  text not null check (char_length(btrim(display_name)) between 1 and 24),
  city_id       text not null check (
                  char_length(city_id) <= 80
                  and city_id ~ '^[a-z]{2}(-[a-z0-9]+)+$'
                  and city_id !~ '-[0-9]+-[0-9]+(-|$)'   -- two numbers in a row looks like a coordinate
                ),
  sex           text not null default 'unspecified' check (sex in ('male', 'female', 'unspecified')),
  bodyweight_kg numeric(5,1) not null check (bodyweight_kg between 15 and 450),
  opted_in_at   timestamptz not null default now(),
  city_set_at   timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.strength_leaderboard_scores (
  owner_id    uuid not null references public.strength_leaderboard_members(owner_id) on delete cascade,
  -- 'overall' or a ranked exercise id from the engine's standards table.
  board       text not null check (char_length(board) between 1 and 64),
  score       int  not null check (score between 0 and 1000),
  -- Newest lift behind the score; boards only show the last 90 days.
  achieved_on date not null,
  updated_at  timestamptz not null default now(),
  primary key (owner_id, board)
);

create index if not exists strength_members_city_idx on public.strength_leaderboard_members (city_id);
create index if not exists strength_scores_board_idx on public.strength_leaderboard_scores (board, score desc);

alter table public.strength_leaderboard_members enable row level security;
alter table public.strength_leaderboard_scores  enable row level security;
revoke all on public.strength_leaderboard_members, public.strength_leaderboard_scores from anon, authenticated;

grant select, insert, update, delete on public.strength_leaderboard_members to authenticated;
grant select on public.strength_leaderboard_scores to authenticated;

create policy strength_members_own on public.strength_leaderboard_members
  for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy strength_scores_read_own on public.strength_leaderboard_scores
  for select to authenticated
  using ((select auth.uid()) = owner_id);
-- No insert, update or delete policy for scores: only the service role writes them.

-- The only way to see other people. Returns the top rows plus the caller's neighbourhood.
create or replace function public.get_city_strength_board(p_board text)
returns table (
  display_name text,
  "position"   int,
  score        int,
  is_you       boolean,
  cohort_size  int
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select city_id from public.strength_leaderboard_members where owner_id = (select auth.uid())
  ),
  board as (
    select
      m.owner_id,
      m.display_name,
      s.score,
      rank() over (order by s.score desc)::int as position,
      row_number() over (order by s.score desc, m.display_name, m.owner_id)::int as line,
      count(*) over ()::int as cohort_size
    from public.strength_leaderboard_members m
    join me on me.city_id = m.city_id
    join public.strength_leaderboard_scores s on s.owner_id = m.owner_id and s.board = p_board
    where s.achieved_on >= current_date - 90
  ),
  mine as (select line from board where owner_id = (select auth.uid()))
  select b.display_name, b.position, b.score, b.owner_id = (select auth.uid()), b.cohort_size
  from board b
  left join mine on true
  where b.cohort_size >= 10
    and (b.line <= 25 or abs(b.line - mine.line) <= 2)
  order by b.line;
$$;

revoke all on function public.get_city_strength_board(text) from public, anon;
grant execute on function public.get_city_strength_board(text) to authenticated;

-- Still to design: the "6 of 10 lifters" count below the floor (a second tiny function returning only the number),
-- a rate limit on score recomputation, and the report / block tables for display names.
