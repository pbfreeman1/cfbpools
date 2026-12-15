-- SEC Bowl Eliminator — the 2026 Survivor tiebreaker.
--
-- The tiebreaker vote picked "Guaranteed payout + SEC Bowl Eliminator":
-- every alive entry is paid a guaranteed amount, then plays a mini
-- survivor pool over bowl season for the rest of the pot. Bowl games are
-- grouped into slates; each slate requires `picks_required` SEC teams
-- (2026: 1 / 1 / 2) and every one of them must win. A loss eliminates; a
-- missing pick eliminates ("no auto-picks, no excuses"). Teams may be
-- reused across slates unless app_settings.survivor_elim_no_team_reuse.
--
-- LOCK: all of a slate's picks lock together at its first kickoff (or the
-- slate's lock_at, if the admin sets an earlier time). Nobody can change a
-- pick once the slate's first game starts. An entry without its full set
-- of picks at lock is eliminated for a missed pick.
--
-- Results are DERIVED from bowl_games final scores (bowl-sync), never
-- stored — same pattern as the Bowl Pick'em. Admin escape hatches: a
-- per-pick result_override and a per-participant manual elimination.
--
-- TIEBREAKER: each entry guesses the total points of one game
-- (app_settings.survivor_elim_tiebreaker_game_id, 2026: the Liberty Bowl),
-- entered before the first slate locks. Closest guess among the finalists
-- wins; that ranking is done app-side in lib/survivorEliminator.ts.

-- ---------------------------------------------------------------- settings
alter table public.app_settings
  add column if not exists survivor_elim_guaranteed_amount integer not null default 0,
  add column if not exists survivor_elim_no_team_reuse boolean not null default false,
  add column if not exists survivor_elim_tiebreaker_game_id uuid
    references public.bowl_games(id) on delete set null;

-- ------------------------------------------------------------------ tables
create table public.survivor_elim_slates (
  id uuid primary key default gen_random_uuid(),
  season integer not null,
  slate_number smallint not null check (slate_number between 1 and 10),
  label text not null,
  picks_required smallint not null default 1 check (picks_required between 1 and 3),
  picks_open boolean not null default false,
  lock_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (season, slate_number)
);

create table public.survivor_elim_slate_games (
  slate_id uuid not null references public.survivor_elim_slates(id) on delete cascade,
  bowl_game_id uuid not null unique references public.bowl_games(id) on delete cascade,
  primary key (slate_id, bowl_game_id)
);

create table public.survivor_elim_participants (
  entry_id uuid primary key references public.survivor_entries(id) on delete cascade,
  season integer not null,
  -- Admin-forced elimination (forfeit, etc.), effective at this slate.
  eliminated_override_slate smallint,
  override_note text,
  created_at timestamptz not null default now()
);
create index survivor_elim_participants_season_idx on public.survivor_elim_participants(season);

create table public.survivor_elim_picks (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.survivor_elim_participants(entry_id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  slate_id uuid not null references public.survivor_elim_slates(id) on delete cascade,
  pick_slot smallint not null default 1 check (pick_slot between 1 and 3),
  bowl_game_id uuid not null references public.bowl_games(id) on delete cascade,
  team_id uuid not null references public.master_teams(id),
  result_override text check (result_override in ('win', 'loss')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (entry_id, slate_id, pick_slot),
  unique (entry_id, slate_id, team_id)
);
create index survivor_elim_picks_user_idx on public.survivor_elim_picks(user_id);
create index survivor_elim_picks_slate_idx on public.survivor_elim_picks(slate_id);
create index survivor_elim_picks_game_idx on public.survivor_elim_picks(bowl_game_id);
create index survivor_elim_picks_team_idx on public.survivor_elim_picks(team_id);

create table public.survivor_elim_picks_log (
  id bigint generated always as identity primary key,
  pick_id uuid not null,
  entry_id uuid not null,
  slate_id uuid not null,
  pick_slot smallint,
  op text not null,
  team_id uuid,
  bowl_game_id uuid,
  result_override text,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index survivor_elim_picks_log_entry_idx on public.survivor_elim_picks_log(entry_id, changed_at);

create table public.survivor_elim_tiebreakers (
  entry_id uuid primary key references public.survivor_elim_participants(entry_id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  total_points integer not null check (total_points between 0 and 250),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index survivor_elim_tiebreakers_user_idx on public.survivor_elim_tiebreakers(user_id);

-- ------------------------------------------------------------- derivation
-- When a slate locks: the earlier of its first kickoff and lock_at. NULL
-- (never locks) only for a slate with no games and no lock_at.
create or replace function public.survivor_elim_slate_lock_time(p_slate_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path to 'public'
as $function$
  select least(
    (select s.lock_at from public.survivor_elim_slates s where s.id = p_slate_id),
    (select min(g.kickoff_time)
       from public.survivor_elim_slate_games sg
       join public.bowl_games g on g.id = sg.bowl_game_id
      where sg.slate_id = p_slate_id)
  );
$function$;

create or replace function public.survivor_elim_slate_locked(p_slate_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(now() >= public.survivor_elim_slate_lock_time(p_slate_id), false);
$function$;

-- The tiebreaker guess locks with the season's first slate.
create or replace function public.survivor_elim_tiebreaker_locked(p_season integer)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(
    (select public.survivor_elim_slate_locked(s.id)
       from public.survivor_elim_slates s
      where s.season = p_season
      order by s.slate_number
      limit 1),
    false);
$function$;

-- 'win' / 'loss' / 'pending' for one pick.
create or replace function public.survivor_elim_pick_result(p_pick public.survivor_elim_picks)
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when p_pick.result_override is not null then p_pick.result_override
    when g.status <> 'final' or g.home_score is null or g.away_score is null then 'pending'
    when g.home_score = g.away_score then 'pending'
    when (p_pick.team_id = g.home_team_id) = (g.home_score > g.away_score) then 'win'
    else 'loss'
  end
  from public.bowl_games g
  where g.id = p_pick.bowl_game_id;
$function$;

-- Where each participant's run ended: the first slate with a missing pick
-- at lock, a loss, or an admin elimination. NULL = still alive.
create or replace function public.survivor_elim_statuses(p_season integer)
returns table (entry_id uuid, eliminated_slate smallint, reason text)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  p record;
  s record;
  v_count integer;
  v_lost boolean;
begin
  for p in
    select sp.entry_id, sp.eliminated_override_slate
    from public.survivor_elim_participants sp
    where sp.season = p_season
  loop
    entry_id := p.entry_id;
    eliminated_slate := null;
    reason := null;
    for s in
      select sl.id, sl.slate_number, sl.picks_required
      from public.survivor_elim_slates sl
      where sl.season = p_season
      order by sl.slate_number
    loop
      if p.eliminated_override_slate is not null and p.eliminated_override_slate <= s.slate_number then
        eliminated_slate := s.slate_number;
        reason := 'admin';
        exit;
      end if;
      select count(*), coalesce(bool_or(public.survivor_elim_pick_result(pk) = 'loss'), false)
        into v_count, v_lost
        from public.survivor_elim_picks pk
       where pk.entry_id = p.entry_id and pk.slate_id = s.id;
      if v_count < s.picks_required and public.survivor_elim_slate_locked(s.id) then
        eliminated_slate := s.slate_number;
        reason := 'missed';
        exit;
      end if;
      if v_lost then
        eliminated_slate := s.slate_number;
        reason := 'loss';
        exit;
      end if;
    end loop;
    -- Admin elimination set past the last slate still counts.
    if eliminated_slate is null and p.eliminated_override_slate is not null then
      eliminated_slate := p.eliminated_override_slate;
      reason := 'admin';
    end if;
    return next;
  end loop;
end;
$function$;

-- --------------------------------------------------------------- triggers
create or replace function public.validate_survivor_elim_pick()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_is_admin boolean := public.is_admin();
  v_entry record;
  v_slate record;
  v_game record;
  v_team_conf text;
  v_elim smallint;
  v_no_reuse boolean;
begin
  if TG_OP = 'DELETE' then
    if not v_is_admin then
      select * into v_slate from public.survivor_elim_slates where id = OLD.slate_id;
      if not v_slate.picks_open then
        raise exception 'Picks for % are closed', v_slate.label;
      end if;
      if public.survivor_elim_slate_locked(OLD.slate_id) then
        raise exception '% is locked: its first game has kicked off', v_slate.label;
      end if;
    end if;
    return OLD;
  end if;

  if TG_OP = 'UPDATE' and (NEW.entry_id <> OLD.entry_id or NEW.slate_id <> OLD.slate_id) then
    raise exception 'A pick cannot be moved to another entry or slate';
  end if;

  select e.user_id, e.id into v_entry
  from public.survivor_entries e
  join public.survivor_elim_participants sp on sp.entry_id = e.id
  where e.id = NEW.entry_id;
  if not found then
    raise exception 'That entry is not in the Bowl Eliminator';
  end if;
  if v_entry.user_id <> NEW.user_id then
    raise exception 'That entry does not belong to this user';
  end if;

  select * into v_slate from public.survivor_elim_slates where id = NEW.slate_id;
  if NEW.pick_slot > v_slate.picks_required then
    raise exception '% only takes % pick(s)', v_slate.label, v_slate.picks_required;
  end if;
  if not exists (
    select 1 from public.survivor_elim_slate_games
    where slate_id = NEW.slate_id and bowl_game_id = NEW.bowl_game_id
  ) then
    raise exception 'That game is not part of %', v_slate.label;
  end if;

  select * into v_game from public.bowl_games where id = NEW.bowl_game_id;
  if NEW.team_id is distinct from v_game.home_team_id and NEW.team_id is distinct from v_game.away_team_id then
    raise exception 'That team is not playing in that game';
  end if;
  select conference into v_team_conf from public.master_teams where id = NEW.team_id;
  if v_team_conf is distinct from 'SEC' then
    raise exception 'You must pick an SEC team';
  end if;

  select survivor_elim_no_team_reuse into v_no_reuse from public.app_settings limit 1;
  if coalesce(v_no_reuse, false) and exists (
    select 1 from public.survivor_elim_picks
    where entry_id = NEW.entry_id and team_id = NEW.team_id and slate_id <> NEW.slate_id
  ) then
    raise exception 'You already used that team in another slate';
  end if;

  if not v_is_admin then
    if NEW.result_override is distinct from (case when TG_OP = 'UPDATE' then OLD.result_override end) then
      raise exception 'Only an admin can override a result';
    end if;
    if not v_slate.picks_open then
      raise exception 'Picks for % are not open', v_slate.label;
    end if;
    if public.survivor_elim_slate_locked(NEW.slate_id) then
      raise exception '% is locked: its first game has kicked off', v_slate.label;
    end if;
    select st.eliminated_slate into v_elim
    from public.survivor_elim_statuses(v_slate.season) st
    where st.entry_id = NEW.entry_id;
    if v_elim is not null and v_elim < v_slate.slate_number then
      raise exception 'This entry has been eliminated';
    end if;
  end if;

  NEW.updated_at := now();
  if TG_OP = 'INSERT' then
    NEW.created_at := now();
  end if;
  return NEW;
end;
$function$;

create trigger trg_validate_survivor_elim_pick
  before insert or update or delete on public.survivor_elim_picks
  for each row execute function public.validate_survivor_elim_pick();

-- History: one row per real change (insert, delete, or a change to the
-- team/game/override — not a no-op re-save).
create or replace function public.log_survivor_elim_pick()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if TG_OP = 'DELETE' then
    insert into public.survivor_elim_picks_log (pick_id, entry_id, slate_id, pick_slot, op, team_id, bowl_game_id, result_override, changed_by)
    values (OLD.id, OLD.entry_id, OLD.slate_id, OLD.pick_slot, 'delete', OLD.team_id, OLD.bowl_game_id, OLD.result_override, auth.uid());
    return OLD;
  end if;
  if TG_OP = 'UPDATE'
     and NEW.team_id = OLD.team_id
     and NEW.bowl_game_id = OLD.bowl_game_id
     and NEW.pick_slot = OLD.pick_slot
     and NEW.result_override is not distinct from OLD.result_override then
    return NEW;
  end if;
  insert into public.survivor_elim_picks_log (pick_id, entry_id, slate_id, pick_slot, op, team_id, bowl_game_id, result_override, changed_by)
  values (NEW.id, NEW.entry_id, NEW.slate_id, NEW.pick_slot, lower(TG_OP), NEW.team_id, NEW.bowl_game_id, NEW.result_override, auth.uid());
  return NEW;
end;
$function$;

create trigger trg_log_survivor_elim_pick
  after insert or update or delete on public.survivor_elim_picks
  for each row execute function public.log_survivor_elim_pick();

create or replace function public.validate_survivor_elim_tiebreaker()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_owner uuid;
  v_season integer;
begin
  if TG_OP = 'UPDATE' and NEW.entry_id <> OLD.entry_id then
    raise exception 'A tiebreaker cannot be moved to another entry';
  end if;
  select e.user_id, sp.season into v_owner, v_season
  from public.survivor_elim_participants sp
  join public.survivor_entries e on e.id = sp.entry_id
  where sp.entry_id = NEW.entry_id;
  if not found then
    raise exception 'That entry is not in the Bowl Eliminator';
  end if;
  if v_owner <> NEW.user_id then
    raise exception 'That entry does not belong to this user';
  end if;
  if not public.is_admin() and public.survivor_elim_tiebreaker_locked(v_season) then
    raise exception 'The tiebreaker locked when the first slate kicked off';
  end if;
  NEW.updated_at := now();
  if TG_OP = 'INSERT' then
    NEW.created_at := now();
  end if;
  return NEW;
end;
$function$;

create trigger trg_validate_survivor_elim_tiebreaker
  before insert or update on public.survivor_elim_tiebreakers
  for each row execute function public.validate_survivor_elim_tiebreaker();

create or replace function public.touch_survivor_elim_slate()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
begin
  NEW.updated_at := now();
  return NEW;
end;
$function$;

create trigger trg_touch_survivor_elim_slate
  before update on public.survivor_elim_slates
  for each row execute function public.touch_survivor_elim_slate();

-- ------------------------------------------------------------------ writes
-- Replace an entry's picks for one slate in one transaction. p_choices is
-- a JSON array of {"game_id": uuid, "team_id": uuid}; it must hold exactly
-- picks_required choices. Unchanged picks keep their row (no log noise);
-- removed ones are deleted, new ones fill the free slots. SECURITY INVOKER:
-- RLS + validate_survivor_elim_pick() apply to every row, so admins can use
-- it too (they bypass the timing checks there).
create or replace function public.save_survivor_elim_picks(p_entry_id uuid, p_slate_id uuid, p_choices jsonb)
returns void
language plpgsql
security invoker
set search_path to 'public'
as $function$
declare
  v_required smallint;
  v_owner uuid;
  v_choice jsonb;
  v_slot smallint;
begin
  select picks_required into v_required from public.survivor_elim_slates where id = p_slate_id;
  if not found then
    raise exception 'Slate not found';
  end if;
  if jsonb_typeof(p_choices) <> 'array' or jsonb_array_length(p_choices) <> v_required then
    raise exception 'Pick exactly % team(s) for this slate', v_required;
  end if;
  if (select count(distinct c->>'team_id') from jsonb_array_elements(p_choices) c) <> v_required then
    raise exception 'Pick % different teams', v_required;
  end if;

  select user_id into v_owner from public.survivor_entries where id = p_entry_id;
  if not found then
    raise exception 'Entry not found';
  end if;

  delete from public.survivor_elim_picks pk
  where pk.entry_id = p_entry_id and pk.slate_id = p_slate_id
    and not exists (
      select 1 from jsonb_array_elements(p_choices) c
      where (c->>'team_id')::uuid = pk.team_id and (c->>'game_id')::uuid = pk.bowl_game_id
    );

  for v_choice in select * from jsonb_array_elements(p_choices) loop
    if exists (
      select 1 from public.survivor_elim_picks pk
      where pk.entry_id = p_entry_id and pk.slate_id = p_slate_id
        and pk.team_id = (v_choice->>'team_id')::uuid
    ) then
      continue;
    end if;
    select min(s) into v_slot
    from generate_series(1, v_required) s
    where not exists (
      select 1 from public.survivor_elim_picks pk
      where pk.entry_id = p_entry_id and pk.slate_id = p_slate_id and pk.pick_slot = s
    );
    insert into public.survivor_elim_picks (entry_id, user_id, slate_id, pick_slot, bowl_game_id, team_id)
    values (p_entry_id, v_owner, p_slate_id, v_slot,
            (v_choice->>'game_id')::uuid, (v_choice->>'team_id')::uuid);
  end loop;
end;
$function$;

-- ----------------------------------------------------------- public board
-- One row per (participant, slate). Picks and the tiebreaker are revealed
-- to other players only once locked; owners and admins always see theirs.
create or replace function public.get_survivor_elim_board(p_season integer)
returns table (
  entry_id uuid,
  entry_name text,
  owner_display text,
  is_own boolean,
  eliminated_slate smallint,
  elim_reason text,
  tiebreaker_points integer,
  has_tiebreaker boolean,
  slate_id uuid,
  slate_number smallint,
  picks_required smallint,
  pick_count integer,
  slate_locked boolean,
  team_ids uuid[],
  game_ids uuid[],
  results text[]
)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with st as (select * from public.survivor_elim_statuses(p_season)),
  me as (
    select (select auth.uid()) as uid,
           public.is_admin() as admin,
           public.survivor_elim_tiebreaker_locked(p_season) as tb_locked
  ),
  sl as (
    select s.*, public.survivor_elim_slate_locked(s.id) as locked
    from public.survivor_elim_slates s
    where s.season = p_season
  )
  select
    sp.entry_id,
    coalesce(nullif(e.entry_name, ''), 'Entry ' || e.entry_number),
    trim(coalesce(pr.first_name, '') || ' ' || coalesce(left(pr.last_name, 1) || '.', '')),
    e.user_id = me.uid,
    st.eliminated_slate,
    st.reason,
    case when me.admin or e.user_id = me.uid or me.tb_locked then tb.total_points end,
    tb.entry_id is not null,
    sl.id,
    sl.slate_number,
    sl.picks_required,
    coalesce(pk.n, 0),
    sl.locked,
    case when me.admin or e.user_id = me.uid or sl.locked then pk.team_ids end,
    case when me.admin or e.user_id = me.uid or sl.locked then pk.game_ids end,
    case when me.admin or e.user_id = me.uid or sl.locked then pk.results end
  from public.survivor_elim_participants sp
  cross join me
  join public.survivor_entries e on e.id = sp.entry_id
  left join public.profiles pr on pr.id = e.user_id
  left join st on st.entry_id = sp.entry_id
  left join public.survivor_elim_tiebreakers tb on tb.entry_id = sp.entry_id
  join sl on sl.season = sp.season
  left join lateral (
    select count(*)::integer as n,
           array_agg(p.team_id order by p.pick_slot) as team_ids,
           array_agg(p.bowl_game_id order by p.pick_slot) as game_ids,
           array_agg(public.survivor_elim_pick_result(p) order by p.pick_slot) as results
    from public.survivor_elim_picks p
    where p.entry_id = sp.entry_id and p.slate_id = sl.id
  ) pk on true
  where sp.season = p_season
  order by sl.slate_number, 2;
$function$;

-- Internal helpers: only definer-rights triggers/board call these.
revoke execute on function public.survivor_elim_statuses(integer) from public, anon, authenticated;
revoke execute on function public.survivor_elim_pick_result(public.survivor_elim_picks) from public, anon, authenticated;
revoke execute on function public.survivor_elim_slate_lock_time(uuid) from public, anon, authenticated;
revoke execute on function public.survivor_elim_slate_locked(uuid) from public, anon, authenticated;
revoke execute on function public.survivor_elim_tiebreaker_locked(integer) from public, anon, authenticated;
revoke execute on function public.validate_survivor_elim_pick() from public, anon, authenticated;
revoke execute on function public.log_survivor_elim_pick() from public, anon, authenticated;
revoke execute on function public.validate_survivor_elim_tiebreaker() from public, anon, authenticated;
revoke execute on function public.get_survivor_elim_board(integer) from public, anon;
grant execute on function public.get_survivor_elim_board(integer) to authenticated;
revoke execute on function public.save_survivor_elim_picks(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_survivor_elim_picks(uuid, uuid, jsonb) to authenticated;

-- -------------------------------------------------------------------- RLS
alter table public.survivor_elim_slates enable row level security;
alter table public.survivor_elim_slate_games enable row level security;
alter table public.survivor_elim_participants enable row level security;
alter table public.survivor_elim_picks enable row level security;
alter table public.survivor_elim_picks_log enable row level security;
alter table public.survivor_elim_tiebreakers enable row level security;

-- Slates, slate games and the participant list are public to signed-in
-- users (no personal data); admin-only writes.
create policy survivor_elim_slates_select on public.survivor_elim_slates
  for select to authenticated using (true);
create policy survivor_elim_slates_insert on public.survivor_elim_slates
  for insert to authenticated with check (public.is_admin());
create policy survivor_elim_slates_update on public.survivor_elim_slates
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy survivor_elim_slates_delete on public.survivor_elim_slates
  for delete to authenticated using (public.is_admin());

create policy survivor_elim_slate_games_select on public.survivor_elim_slate_games
  for select to authenticated using (true);
create policy survivor_elim_slate_games_insert on public.survivor_elim_slate_games
  for insert to authenticated with check (public.is_admin());
create policy survivor_elim_slate_games_delete on public.survivor_elim_slate_games
  for delete to authenticated using (public.is_admin());

create policy survivor_elim_participants_select on public.survivor_elim_participants
  for select to authenticated using (true);
create policy survivor_elim_participants_insert on public.survivor_elim_participants
  for insert to authenticated with check (public.is_admin());
create policy survivor_elim_participants_update on public.survivor_elim_participants
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy survivor_elim_participants_delete on public.survivor_elim_participants
  for delete to authenticated using (public.is_admin());

-- Picks and tiebreakers are private until locked (others see them through
-- the board RPC).
create policy survivor_elim_picks_select on public.survivor_elim_picks
  for select to authenticated
  using (public.is_admin() or user_id = (select auth.uid()));
create policy survivor_elim_picks_insert on public.survivor_elim_picks
  for insert to authenticated
  with check (public.is_admin() or user_id = (select auth.uid()));
create policy survivor_elim_picks_update on public.survivor_elim_picks
  for update to authenticated
  using (public.is_admin() or user_id = (select auth.uid()))
  with check (public.is_admin() or user_id = (select auth.uid()));
create policy survivor_elim_picks_delete on public.survivor_elim_picks
  for delete to authenticated
  using (public.is_admin() or user_id = (select auth.uid()));

create policy survivor_elim_picks_log_select on public.survivor_elim_picks_log
  for select to authenticated using (public.is_admin());

create policy survivor_elim_tiebreakers_select on public.survivor_elim_tiebreakers
  for select to authenticated
  using (public.is_admin() or user_id = (select auth.uid()));
create policy survivor_elim_tiebreakers_insert on public.survivor_elim_tiebreakers
  for insert to authenticated
  with check (public.is_admin() or user_id = (select auth.uid()));
create policy survivor_elim_tiebreakers_update on public.survivor_elim_tiebreakers
  for update to authenticated
  using (public.is_admin() or user_id = (select auth.uid()))
  with check (public.is_admin() or user_id = (select auth.uid()));
