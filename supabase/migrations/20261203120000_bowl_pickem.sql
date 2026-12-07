-- Bowl Pick'em pool (2026-27 bowl season onward).
--
-- A self-contained third pool, deliberately NOT built on the shared `games`
-- table: bowl games need fields `games` doesn't have (bowl name/logo, CFP
-- round + points, seeds, TV), CFP quarterfinal+ matchups are TBD until the
-- prior round ends (games.home_team_id is NOT NULL), and nothing here should
-- ever show up in Survivor/Pick'em week queries.
--
-- Scoring is DERIVED at query time from bowl_games final scores (no stored
-- per-pick result, so no grading job to fall behind): non-CFP games score
-- the straight-up winner, CFP games score against the spread, worth the
-- round's points from bowl_rounds. A CFP push scores 0 (the admin shifts
-- whole-number lines by a half point, so this is a fallback only).
--
-- Privacy: bowl_entries / bowl_picks are owner-or-admin readable. Everything
-- public (leaderboard, other entries' started picks, pick splits, entry-name
-- availability) goes through SECURITY DEFINER RPCs that only expose safe
-- columns — unlike pickem_entries, entrant emails are never publicly
-- selectable.

-- ---------------------------------------------------------------------------
-- Rounds + settings
-- ---------------------------------------------------------------------------

create table public.bowl_rounds (
  round text primary key
    check (round in ('bowl', 'cfp_r1', 'cfp_qf', 'cfp_sf', 'cfp_final')),
  label text not null,
  short_label text not null,
  points integer not null check (points between 0 and 100),
  is_ats boolean not null,
  sort_order integer not null
);

insert into public.bowl_rounds (round, label, short_label, points, is_ats, sort_order) values
  ('bowl',      'Bowl Game',                  'Bowl',  1, false, 1),
  ('cfp_r1',    'CFP First Round',            'CFP R1', 2, true,  2),
  ('cfp_qf',    'CFP Quarterfinal',           'CFP QF', 3, true,  3),
  ('cfp_sf',    'CFP Semifinal',              'CFP SF', 4, true,  4),
  ('cfp_final', 'CFP National Championship',  'Title',  5, true,  5);

alter table public.bowl_rounds enable row level security;
create policy bowl_rounds_select on public.bowl_rounds for select using (true);
create policy bowl_rounds_update_admin on public.bowl_rounds for update
  using ((select public.is_admin())) with check ((select public.is_admin()));

create table public.bowl_settings (
  id boolean primary key default true check (id),
  season integer not null default 2026,
  signups_open boolean not null default false,
  -- null = the first included game's kickoff (see bowl_entry_deadline()).
  entry_deadline_override timestamptz,
  max_entries_per_user integer not null default 3 check (max_entries_per_user between 1 and 50),
  entry_fee numeric(10, 2) not null default 25,
  venmo_handle text not null default '@brentfreeman1',
  payout_note text default 'Payout structure will be determined once the total number of entries is set. In past years we have typically paid out the top 3–5 places.',
  cfp_lines_note text,
  announcement text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.bowl_settings (id) values (true);

create trigger trg_bowl_settings_meta
  before update on public.bowl_settings
  for each row execute function public.set_app_settings_meta();

alter table public.bowl_settings enable row level security;
create policy bowl_settings_select on public.bowl_settings for select using (true);
create policy bowl_settings_update_admin on public.bowl_settings for update
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Games
-- ---------------------------------------------------------------------------

create table public.bowl_games (
  id uuid primary key default gen_random_uuid(),
  season integer not null,
  -- Short display name ("Fiesta Bowl"); full_name carries the sponsor
  -- ("Vrbo Fiesta Bowl") for the detail line.
  bowl_name text not null check (char_length(btrim(bowl_name)) > 0),
  full_name text,
  logo_url text,
  round text not null default 'bowl' references public.bowl_rounds (round),
  kickoff_time timestamptz not null,
  venue text,
  city text,
  tv_network text,
  home_team_id uuid references public.master_teams (id),
  away_team_id uuid references public.master_teams (id),
  home_seed integer check (home_seed between 1 and 16),
  away_seed integer check (away_seed between 1 and 16),
  -- Home-team perspective, negative = home favored (same as games.home_spread).
  -- Scored for CFP games; informational only for straight-up bowl games.
  home_spread numeric(5, 1),
  -- When true the CFBD import never overwrites home_spread (CFP lines are
  -- frozen as of a set date per the rules).
  spread_locked boolean not null default false,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'in_progress', 'final', 'cancelled', 'postponed')),
  home_score integer,
  away_score integer,
  cfbd_game_id bigint unique,
  -- included = part of the pool at all (e.g. the FCS Celebration Bowl is
  -- seeded but excluded). picks_open = entrants may pick it right now (CFP
  -- rounds open one at a time once the matchups are set).
  included boolean not null default true,
  picks_open boolean not null default true,
  source text not null default 'manual' check (source in ('manual', 'seed', 'cfbd')),
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (home_team_id is null or away_team_id is null or home_team_id <> away_team_id)
);

create index bowl_games_season_kickoff_idx on public.bowl_games (season, kickoff_time);

create trigger trg_bowl_games_updated_at
  before update on public.bowl_games
  for each row execute function public.set_updated_at();

alter table public.bowl_games enable row level security;
create policy bowl_games_select on public.bowl_games for select using (true);
create policy bowl_games_insert_admin on public.bowl_games for insert
  with check ((select public.is_admin()));
create policy bowl_games_update_admin on public.bowl_games for update
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy bowl_games_delete_admin on public.bowl_games for delete
  using ((select public.is_admin()));

-- Which team a pick must be on to score. SU for non-CFP, ATS for CFP.
-- null = tie / push (or scores unknown).
create or replace function public.bowl_cover_team(
  p_is_ats boolean,
  p_home_spread numeric,
  p_home_score integer,
  p_away_score integer,
  p_home_team_id uuid,
  p_away_team_id uuid
) returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_home_score is null or p_away_score is null then null
    when (p_home_score - p_away_score
          + case when p_is_ats then coalesce(p_home_spread, 0) else 0 end) > 0 then p_home_team_id
    when (p_home_score - p_away_score
          + case when p_is_ats then coalesce(p_home_spread, 0) else 0 end) < 0 then p_away_team_id
    else null
  end;
$$;

-- Effective entry deadline: admin override, else first included kickoff.
create or replace function public.bowl_entry_deadline(p_season integer)
returns timestamptz
language sql
stable
set search_path = public
as $$
  select coalesce(
    (select s.entry_deadline_override from public.bowl_settings s where s.season = p_season),
    (select min(g.kickoff_time) from public.bowl_games g where g.season = p_season and g.included)
  );
$$;

-- ---------------------------------------------------------------------------
-- Exclusions (mirror pickem_rownum_exclusions / pickem_admin_emails)
-- ---------------------------------------------------------------------------

create table public.bowl_rownum_exclusions (
  rownum integer primary key check (rownum >= 0),
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);
create table public.bowl_admin_emails (
  email text primary key,
  active boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);

alter table public.bowl_rownum_exclusions enable row level security;
alter table public.bowl_admin_emails enable row level security;

create policy bowl_rownum_exclusions_select_admin on public.bowl_rownum_exclusions for select using ((select public.is_admin()));
create policy bowl_rownum_exclusions_insert_admin on public.bowl_rownum_exclusions for insert with check ((select public.is_admin()));
create policy bowl_rownum_exclusions_update_admin on public.bowl_rownum_exclusions for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy bowl_rownum_exclusions_delete_admin on public.bowl_rownum_exclusions for delete using ((select public.is_admin()));

create policy bowl_admin_emails_select_admin on public.bowl_admin_emails for select using ((select public.is_admin()));
create policy bowl_admin_emails_insert_admin on public.bowl_admin_emails for insert with check ((select public.is_admin()));
create policy bowl_admin_emails_update_admin on public.bowl_admin_emails for update using ((select public.is_admin())) with check ((select public.is_admin()));
create policy bowl_admin_emails_delete_admin on public.bowl_admin_emails for delete using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Entries
-- ---------------------------------------------------------------------------

create table public.bowl_entries (
  id uuid primary key default gen_random_uuid(),
  season integer not null,
  user_id uuid references public.profiles (id) on delete set null,
  entrant_email text,
  entry_name text not null check (char_length(btrim(entry_name)) between 1 and 40),
  -- Total points guessed for the CFP National Championship.
  tiebreaker integer check (tiebreaker between 0 and 200),
  source text not null default 'web' check (source in ('web', 'admin')),
  rownum integer,
  is_ecount_eligible boolean not null default true,
  paid boolean not null default false,
  paid_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index bowl_entries_unique_name_per_season
  on public.bowl_entries (season, lower(btrim(entry_name)));
create index bowl_entries_user_idx on public.bowl_entries (user_id);
create index bowl_entries_season_idx on public.bowl_entries (season);

create or replace function public.prepare_bowl_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.bowl_settings%rowtype;
  v_deadline timestamptz;
  v_existing integer;
  v_excluded boolean;
  v_admin boolean := public.is_admin();
begin
  select * into v_settings from public.bowl_settings limit 1;
  if new.season is null then
    new.season := v_settings.season;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('bowl_entries:' || new.season::text, 0));

  new.entry_name := btrim(new.entry_name);

  if not v_admin then
    if new.user_id is distinct from (select auth.uid()) then
      raise exception 'You can only create entries for yourself';
    end if;
    if not v_settings.signups_open then
      raise exception 'Bowl Pick''em entries are not open yet';
    end if;
    v_deadline := public.bowl_entry_deadline(new.season);
    if v_deadline is not null and now() >= v_deadline then
      raise exception 'The entry deadline has passed — bowl season has already kicked off';
    end if;
    select count(*) into v_existing
    from public.bowl_entries e
    where e.season = new.season and e.user_id = new.user_id;
    if v_existing >= v_settings.max_entries_per_user then
      raise exception 'You already have the maximum of % entries', v_settings.max_entries_per_user;
    end if;
    -- Never trust client-supplied admin-only fields.
    new.source := 'web';
    new.paid := false;
    new.paid_at := null;
    new.admin_note := null;
    new.entrant_email := coalesce(
      (select u.email from auth.users u where u.id = new.user_id),
      new.entrant_email
    );
  end if;

  select count(*) + 1 into new.rownum
  from public.bowl_entries e
  where e.season = new.season;

  select exists (
    select 1 from public.bowl_rownum_exclusions x where x.rownum = new.rownum and x.active
  ) or exists (
    select 1 from public.bowl_admin_emails x
    where new.entrant_email is not null and lower(x.email) = lower(new.entrant_email) and x.active
  ) into v_excluded;
  new.is_ecount_eligible := not v_excluded;

  if new.paid and new.paid_at is null then
    new.paid_at := now();
  end if;

  return new;
end;
$$;

create trigger trg_bowl_entries_prepare
  before insert on public.bowl_entries
  for each row execute function public.prepare_bowl_entry();

-- Non-admins may only rename (and change the tiebreaker) before the entry
-- deadline; every admin-owned column is frozen for them.
create or replace function public.protect_bowl_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deadline timestamptz;
begin
  new.entry_name := btrim(new.entry_name);

  if new.paid and not old.paid then
    new.paid_at := now();
  elsif not new.paid then
    new.paid_at := null;
  end if;

  if public.is_admin() then
    return new;
  end if;

  if new.season is distinct from old.season
     or new.user_id is distinct from old.user_id
     or new.entrant_email is distinct from old.entrant_email
     or new.source is distinct from old.source
     or new.rownum is distinct from old.rownum
     or new.is_ecount_eligible is distinct from old.is_ecount_eligible
     or new.paid is distinct from old.paid
     or new.admin_note is distinct from old.admin_note
     or new.created_at is distinct from old.created_at then
    raise exception 'That change can only be made by the pool admin';
  end if;

  if new.entry_name is distinct from old.entry_name
     or new.tiebreaker is distinct from old.tiebreaker then
    v_deadline := public.bowl_entry_deadline(old.season);
    if v_deadline is not null and now() >= v_deadline then
      raise exception 'Entry names and tiebreakers lock at the entry deadline';
    end if;
  end if;

  new.paid_at := old.paid_at;
  return new;
end;
$$;

create trigger trg_bowl_entries_protect
  before update on public.bowl_entries
  for each row execute function public.protect_bowl_entry();

create trigger trg_bowl_entries_updated_at
  before update on public.bowl_entries
  for each row execute function public.set_updated_at();

alter table public.bowl_entries enable row level security;
create policy bowl_entries_select on public.bowl_entries for select
  using ((select public.is_admin()) or user_id = (select auth.uid()));
create policy bowl_entries_insert on public.bowl_entries for insert
  with check ((select public.is_admin()) or user_id = (select auth.uid()));
create policy bowl_entries_update on public.bowl_entries for update
  using ((select public.is_admin()) or user_id = (select auth.uid()))
  with check ((select public.is_admin()) or user_id = (select auth.uid()));
create policy bowl_entries_delete_admin on public.bowl_entries for delete
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Picks
-- ---------------------------------------------------------------------------

create table public.bowl_picks (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.bowl_entries (id) on delete cascade,
  game_id uuid not null references public.bowl_games (id) on delete cascade,
  team_id uuid not null references public.master_teams (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entry_id, game_id)
);
create index bowl_picks_game_idx on public.bowl_picks (game_id);

create or replace function public.validate_bowl_pick()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game public.bowl_games%rowtype;
begin
  if tg_op = 'UPDATE' and (new.entry_id is distinct from old.entry_id
                           or new.game_id is distinct from old.game_id) then
    raise exception 'A pick cannot be moved to a different game or entry';
  end if;

  select * into v_game from public.bowl_games where id = new.game_id;
  if v_game.id is null then
    raise exception 'Game not found';
  end if;
  if not v_game.included then
    raise exception 'That game is not part of the Bowl Pick''em pool';
  end if;
  if v_game.home_team_id is null or v_game.away_team_id is null then
    raise exception 'The matchup for the % has not been set yet', v_game.bowl_name;
  end if;
  if new.team_id is distinct from v_game.home_team_id
     and new.team_id is distinct from v_game.away_team_id then
    raise exception 'Picked team is not playing in the %', v_game.bowl_name;
  end if;
  if exists (select 1 from public.bowl_entries e
             where e.id = new.entry_id and e.season <> v_game.season) then
    raise exception 'That game belongs to a different season';
  end if;

  if public.is_admin() then
    return new;
  end if;

  if not v_game.picks_open then
    raise exception 'Picks for the % are not open yet', v_game.bowl_name;
  end if;
  if now() >= v_game.kickoff_time then
    raise exception 'The % has already kicked off — that pick is locked', v_game.bowl_name;
  end if;

  return new;
end;
$$;

create trigger trg_bowl_picks_validate
  before insert or update on public.bowl_picks
  for each row execute function public.validate_bowl_pick();

create trigger trg_bowl_picks_updated_at
  before update on public.bowl_picks
  for each row execute function public.set_updated_at();

alter table public.bowl_picks enable row level security;
create policy bowl_picks_select on public.bowl_picks for select
  using (
    (select public.is_admin())
    or exists (select 1 from public.bowl_entries e
               where e.id = bowl_picks.entry_id and e.user_id = (select auth.uid()))
  );
create policy bowl_picks_insert on public.bowl_picks for insert
  with check (
    (select public.is_admin())
    or exists (select 1 from public.bowl_entries e
               where e.id = bowl_picks.entry_id and e.user_id = (select auth.uid()))
  );
create policy bowl_picks_update on public.bowl_picks for update
  using (
    (select public.is_admin())
    or exists (select 1 from public.bowl_entries e
               where e.id = bowl_picks.entry_id and e.user_id = (select auth.uid()))
  )
  with check (
    (select public.is_admin())
    or exists (select 1 from public.bowl_entries e
               where e.id = bowl_picks.entry_id and e.user_id = (select auth.uid()))
  );
create policy bowl_picks_delete_admin on public.bowl_picks for delete
  using ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- History (trigger-written, only on a real change — so unlike pickem's logs,
-- version > 1 always means an actual edit)
-- ---------------------------------------------------------------------------

create table public.bowl_entries_log (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null,
  entry_name text,
  tiebreaker integer,
  version integer not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index bowl_entries_log_entry_idx on public.bowl_entries_log (entry_id);

create table public.bowl_picks_log (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null,
  game_id uuid not null,
  team_id uuid not null,
  version integer not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index bowl_picks_log_entry_idx on public.bowl_picks_log (entry_id);

create or replace function public.log_bowl_entry()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and new.entry_name is not distinct from old.entry_name
     and new.tiebreaker is not distinct from old.tiebreaker then
    return new;
  end if;
  insert into public.bowl_entries_log (entry_id, entry_name, tiebreaker, version, changed_by)
  values (
    new.id, new.entry_name, new.tiebreaker,
    (select count(*) + 1 from public.bowl_entries_log l where l.entry_id = new.id),
    (select auth.uid())
  );
  return new;
end;
$$;

create trigger trg_bowl_entries_log
  after insert or update on public.bowl_entries
  for each row execute function public.log_bowl_entry();

create or replace function public.log_bowl_pick()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.team_id is not distinct from old.team_id then
    return new;
  end if;
  insert into public.bowl_picks_log (entry_id, game_id, team_id, version, changed_by)
  values (
    new.entry_id, new.game_id, new.team_id,
    (select count(*) + 1 from public.bowl_picks_log l
     where l.entry_id = new.entry_id and l.game_id = new.game_id),
    (select auth.uid())
  );
  return new;
end;
$$;

create trigger trg_bowl_picks_log
  after insert or update on public.bowl_picks
  for each row execute function public.log_bowl_pick();

alter table public.bowl_entries_log enable row level security;
alter table public.bowl_picks_log enable row level security;
create policy bowl_entries_log_select on public.bowl_entries_log for select
  using (
    (select public.is_admin())
    or exists (select 1 from public.bowl_entries e
               where e.id = bowl_entries_log.entry_id and e.user_id = (select auth.uid()))
  );
create policy bowl_picks_log_select on public.bowl_picks_log for select
  using (
    (select public.is_admin())
    or exists (select 1 from public.bowl_entries e
               where e.id = bowl_picks_log.entry_id and e.user_id = (select auth.uid()))
  );

-- ---------------------------------------------------------------------------
-- Write RPCs (SECURITY INVOKER — RLS + the triggers above still apply; these
-- just make "entry + all picks" one atomic transaction)
-- ---------------------------------------------------------------------------

-- p_picks: [{"game_id": uuid, "team_id": uuid}, ...]
create or replace function public.create_bowl_entry(
  p_entry_name text,
  p_tiebreaker integer,
  p_picks jsonb
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_season integer;
  v_entry_id uuid;
  v_missing integer;
begin
  if (select auth.uid()) is null then
    raise exception 'You must be logged in to create an entry';
  end if;
  if p_tiebreaker is null then
    raise exception 'Enter a tiebreaker (total points in the National Championship)';
  end if;

  select season into v_season from public.bowl_settings limit 1;

  -- Every game open for picking right now must be picked.
  select count(*) into v_missing
  from public.bowl_games g
  where g.season = v_season and g.included and g.picks_open
    and g.home_team_id is not null and g.away_team_id is not null
    and g.kickoff_time > now()
    and not exists (
      select 1 from jsonb_array_elements(coalesce(p_picks, '[]'::jsonb)) p
      where (p ->> 'game_id')::uuid = g.id and (p ->> 'team_id') is not null
    );
  if v_missing > 0 then
    raise exception 'Pick every open game before submitting (% still unpicked)', v_missing;
  end if;

  insert into public.bowl_entries (season, user_id, entry_name, tiebreaker)
  values (v_season, (select auth.uid()), p_entry_name, p_tiebreaker)
  returning id into v_entry_id;

  insert into public.bowl_picks (entry_id, game_id, team_id)
  select v_entry_id, (p ->> 'game_id')::uuid, (p ->> 'team_id')::uuid
  from jsonb_array_elements(coalesce(p_picks, '[]'::jsonb)) p
  where (p ->> 'team_id') is not null;

  return v_entry_id;
end;
$$;

-- Upserts the given picks; skips no-op rows so an unchanged locked pick in
-- the payload doesn't trip the kickoff lock. Optionally updates name /
-- tiebreaker (null = leave as is).
create or replace function public.save_bowl_picks(
  p_entry_id uuid,
  p_picks jsonb,
  p_tiebreaker integer default null,
  p_entry_name text default null
) returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_count integer;
begin
  if not exists (select 1 from public.bowl_entries e where e.id = p_entry_id) then
    raise exception 'Entry not found';
  end if;

  if p_entry_name is not null or p_tiebreaker is not null then
    update public.bowl_entries e
    set entry_name = coalesce(p_entry_name, e.entry_name),
        tiebreaker = coalesce(p_tiebreaker, e.tiebreaker)
    where e.id = p_entry_id
      and (e.entry_name is distinct from coalesce(p_entry_name, e.entry_name)
           or e.tiebreaker is distinct from coalesce(p_tiebreaker, e.tiebreaker));
  end if;

  with incoming as (
    select (p ->> 'game_id')::uuid as game_id, (p ->> 'team_id')::uuid as team_id
    from jsonb_array_elements(coalesce(p_picks, '[]'::jsonb)) p
    where (p ->> 'team_id') is not null
  ),
  changed as (
    select i.* from incoming i
    left join public.bowl_picks bp on bp.entry_id = p_entry_id and bp.game_id = i.game_id
    where bp.id is null or bp.team_id is distinct from i.team_id
  ),
  upserted as (
    insert into public.bowl_picks (entry_id, game_id, team_id)
    select p_entry_id, c.game_id, c.team_id from changed c
    on conflict (entry_id, game_id) do update set team_id = excluded.team_id
    returning 1
  )
  select count(*) into v_count from upserted;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Public read RPCs (SECURITY DEFINER, safe columns only)
-- ---------------------------------------------------------------------------

create or replace function public.bowl_entry_name_available(p_season integer, p_entry_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1 from public.bowl_entries e
    where e.season = p_season and lower(btrim(e.entry_name)) = lower(btrim(p_entry_name))
  );
$$;

create or replace function public.get_bowl_pool_summary(p_season integer)
returns table (
  ecount integer,
  entry_deadline timestamptz,
  games_included integer,
  games_final integer,
  games_open integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    (select count(*)::integer from public.bowl_entries e
     where e.season = p_season and e.is_ecount_eligible),
    public.bowl_entry_deadline(p_season),
    (select count(*)::integer from public.bowl_games g where g.season = p_season and g.included),
    (select count(*)::integer from public.bowl_games g
     where g.season = p_season and g.included and g.status = 'final'),
    (select count(*)::integer from public.bowl_games g
     where g.season = p_season and g.included and g.picks_open
       and g.home_team_id is not null and g.away_team_id is not null
       and g.kickoff_time > now());
$$;

-- Per-entry scoring for a season. Not exposed directly (internal helper for
-- the leaderboard + admin pages); see grants below.
create or replace function public.bowl_entry_scores(p_season integer)
returns table (
  entry_id uuid,
  points integer,
  correct integer,
  incorrect integer,
  live_points integer,
  max_points integer,
  picks_made integer,
  open_unpicked integer
)
language sql
stable
security definer
set search_path = public
as $$
  with g as (
    select
      bg.id, bg.status, bg.kickoff_time, bg.picks_open,
      bg.home_team_id, bg.away_team_id,
      r.points,
      public.bowl_cover_team(r.is_ats, bg.home_spread, bg.home_score, bg.away_score,
                             bg.home_team_id, bg.away_team_id) as cover_team_id,
      (bg.home_score is not null and bg.away_score is not null) as has_score
    from public.bowl_games bg
    join public.bowl_rounds r on r.round = bg.round
    where bg.season = p_season and bg.included
  ),
  e as (
    select id from public.bowl_entries where season = p_season
  ),
  eg as (
    select e.id as entry_id, g.*, bp.team_id as pick_team_id
    from e
    cross join g
    left join public.bowl_picks bp on bp.entry_id = e.id and bp.game_id = g.id
  )
  select
    eg.entry_id,
    coalesce(sum(eg.points) filter (
      where eg.status = 'final' and eg.pick_team_id = eg.cover_team_id), 0)::integer,
    count(*) filter (where eg.status = 'final' and eg.pick_team_id = eg.cover_team_id)::integer,
    count(*) filter (where eg.status = 'final' and eg.pick_team_id is not null
                     and eg.pick_team_id is distinct from eg.cover_team_id)::integer,
    coalesce(sum(eg.points) filter (
      where (eg.status = 'final' or (eg.status = 'in_progress' and eg.has_score))
        and eg.pick_team_id = eg.cover_team_id), 0)::integer,
    coalesce(sum(eg.points) filter (
      where (eg.status = 'final' and eg.pick_team_id = eg.cover_team_id)
         or (eg.status in ('scheduled', 'in_progress', 'postponed')
             and (eg.pick_team_id is not null or eg.kickoff_time > now()))), 0)::integer,
    count(eg.pick_team_id)::integer,
    count(*) filter (where eg.pick_team_id is null and eg.picks_open
                     and eg.home_team_id is not null and eg.away_team_id is not null
                     and eg.kickoff_time > now())::integer
  from eg
  group by eg.entry_id;
$$;

create or replace function public.get_bowl_leaderboard(p_season integer)
returns table (
  entry_id uuid,
  entry_name text,
  entrant_name text,
  points integer,
  correct integer,
  incorrect integer,
  live_points integer,
  max_points integer,
  tiebreaker integer,
  tiebreaker_diff integer,
  is_own boolean,
  rank integer
)
language sql
stable
security definer
set search_path = public
as $$
  with champ as (
    select g.kickoff_time, g.status, g.home_score, g.away_score
    from public.bowl_games g
    where g.season = p_season and g.included and g.round = 'cfp_final'
    order by g.kickoff_time
    limit 1
  ),
  ecount as (
    select count(*)::integer as n from public.bowl_entries
    where season = p_season and is_ecount_eligible
  ),
  base as (
    select
      e.id, e.entry_name, e.user_id, e.created_at, e.tiebreaker,
      coalesce(s.points, 0) as points, coalesce(s.correct, 0) as correct,
      coalesce(s.incorrect, 0) as incorrect, coalesce(s.live_points, 0) as live_points,
      coalesce(s.max_points, 0) as max_points,
      case when (select status from champ) = 'final' and e.tiebreaker is not null
        then abs(e.tiebreaker - ((select home_score from champ) + (select away_score from champ)))
      end as tb_diff,
      ((select auth.uid()) is not null and e.user_id = (select auth.uid())) as is_own,
      coalesce(
        nullif(concat_ws(' ', nullif(btrim(p.first_name), ''), nullif(btrim(p.last_name), '')), ''),
        null
      ) as entrant_name
    from public.bowl_entries e
    left join public.bowl_entry_scores(p_season) s on s.entry_id = e.id
    left join public.profiles p on p.id = e.user_id
    where e.season = p_season
  ),
  others as (
    select b.*, row_number() over (
      order by b.points desc, b.tb_diff asc nulls last, b.live_points desc, b.created_at asc, b.id asc
    ) as rn
    from base b where not b.is_own
  ),
  combined as (
    select b.* from base b where b.is_own
    union all
    select o.id, o.entry_name, o.user_id, o.created_at, o.tiebreaker, o.points, o.correct,
           o.incorrect, o.live_points, o.max_points, o.tb_diff, o.is_own, o.entrant_name
    from others o
    where o.rn <= greatest((select n from ecount) - (select count(*) from base where is_own), 0)
  )
  select
    c.id, c.entry_name, c.entrant_name, c.points, c.correct, c.incorrect, c.live_points,
    c.max_points,
    case when c.is_own or (select kickoff_time from champ) <= now() then c.tiebreaker end,
    c.tb_diff,
    c.is_own,
    rank() over (order by c.points desc, c.tb_diff asc nulls last)::integer
  from combined c
  order by c.points desc, c.tb_diff asc nulls last, c.live_points desc, c.created_at asc, c.id asc;
$$;

-- One entry's picks. Other people's picks only for games that have kicked
-- off; the owner (and admins) see everything.
create or replace function public.get_bowl_entry_picks(p_entry_id uuid)
returns table (game_id uuid, team_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select bp.game_id, bp.team_id
  from public.bowl_picks bp
  join public.bowl_entries e on e.id = bp.entry_id
  join public.bowl_games g on g.id = bp.game_id
  where bp.entry_id = p_entry_id
    and (
      g.kickoff_time <= now()
      or e.user_id = (select auth.uid())
      or public.is_admin()
    );
$$;

-- Field-wide pick split per team, only for games that have kicked off.
-- Counts eCount-eligible entries only (house/test entries excluded).
create or replace function public.get_bowl_pick_distribution(p_season integer)
returns table (game_id uuid, team_id uuid, picks integer)
language sql
stable
security definer
set search_path = public
as $$
  select bp.game_id, bp.team_id, count(*)::integer
  from public.bowl_picks bp
  join public.bowl_entries e on e.id = bp.entry_id
  join public.bowl_games g on g.id = bp.game_id
  where g.season = p_season and e.season = p_season
    and e.is_ecount_eligible
    and g.kickoff_time <= now()
  group by bp.game_id, bp.team_id;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.bowl_entry_scores(integer) from public, anon, authenticated;
revoke execute on function public.prepare_bowl_entry() from public, anon, authenticated;
revoke execute on function public.protect_bowl_entry() from public, anon, authenticated;
revoke execute on function public.validate_bowl_pick() from public, anon, authenticated;
revoke execute on function public.log_bowl_entry() from public, anon, authenticated;
revoke execute on function public.log_bowl_pick() from public, anon, authenticated;

revoke execute on function public.create_bowl_entry(text, integer, jsonb) from public, anon;
revoke execute on function public.save_bowl_picks(uuid, jsonb, integer, text) from public, anon;
revoke execute on function public.bowl_entry_name_available(integer, text) from public, anon;
grant execute on function public.create_bowl_entry(text, integer, jsonb) to authenticated;
grant execute on function public.save_bowl_picks(uuid, jsonb, integer, text) to authenticated;
grant execute on function public.bowl_entry_name_available(integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Logo storage (public bucket, admin-only writes)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('bowl-logos', 'bowl-logos', true)
on conflict (id) do nothing;

create policy bowl_logos_insert_admin on storage.objects for insert to authenticated
  with check (bucket_id = 'bowl-logos' and (select public.is_admin()));
create policy bowl_logos_update_admin on storage.objects for update to authenticated
  using (bucket_id = 'bowl-logos' and (select public.is_admin()))
  with check (bucket_id = 'bowl-logos' and (select public.is_admin()));
create policy bowl_logos_delete_admin on storage.objects for delete to authenticated
  using (bucket_id = 'bowl-logos' and (select public.is_admin()));
