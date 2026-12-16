-- SEC Bowl Eliminator follow-ups (Dec 16, 2026):
--
-- 1. Picks stay hidden until the slate has actually kicked off.
--    get_survivor_elim_board() used to reveal picks once the slate *locked*
--    (which can be an earlier admin lock_at) and always showed every pick to
--    admins — so an admin browsing the player page saw the whole field's
--    picks early. Now other entries' picks appear only once the slate's first
--    game has kicked off. You always see your own. Admins get the full board
--    only by asking for it explicitly (p_reveal => true), which only the admin
--    page does; p_reveal is ignored for non-admins.
--
-- 2. CFP quarterfinal placeholders. A CFP QF bowl_games row has NULL teams
--    until the first round is played, so it can't offer a pick yet. It can
--    still sit in a slate, with an Eliminator-only label describing the
--    expected matchup ("No. 1 Georgia vs. Indiana/BYU winner") and the SEC
--    team(s) that could play in it. The label shows on the player pages while
--    either team is still unset; once bowl-sync fills the teams in, the game
--    becomes pickable like any other. bowl_games itself is untouched (it is
--    shared with the Bowl Pick'em).

-- ------------------------------------------------------ 1. reveal at kickoff
create or replace function public.survivor_elim_slate_kicked_off(p_slate_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(
    (select min(g.kickoff_time) <= now()
       from public.survivor_elim_slate_games sg
       join public.bowl_games g on g.id = sg.bowl_game_id
      where sg.slate_id = p_slate_id),
    false);
$function$;

revoke execute on function public.survivor_elim_slate_kicked_off(uuid) from public, anon, authenticated;

drop function if exists public.get_survivor_elim_board(integer);

create function public.get_survivor_elim_board(p_season integer, p_reveal boolean default false)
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
           (coalesce(p_reveal, false) and public.is_admin()) as reveal_all,
           public.survivor_elim_tiebreaker_locked(p_season) as tb_locked
  ),
  sl as (
    select s.*,
           public.survivor_elim_slate_locked(s.id) as locked,
           public.survivor_elim_slate_kicked_off(s.id) as kicked_off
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
    case when me.reveal_all or e.user_id = me.uid or sl.kicked_off then pk.team_ids end,
    case when me.reveal_all or e.user_id = me.uid or sl.kicked_off then pk.game_ids end,
    case when me.reveal_all or e.user_id = me.uid or sl.kicked_off then pk.results end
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

revoke execute on function public.get_survivor_elim_board(integer, boolean) from public, anon;
grant execute on function public.get_survivor_elim_board(integer, boolean) to authenticated;

-- ----------------------------------------------- 2. CFP QF placeholder labels
alter table public.survivor_elim_slate_games
  add column if not exists placeholder_label text
    check (placeholder_label is null or char_length(btrim(placeholder_label)) between 1 and 200),
  add column if not exists placeholder_team_ids uuid[] not null default '{}';

-- Admins edit the label in place (insert/delete policies already exist).
create policy survivor_elim_slate_games_update on public.survivor_elim_slate_games
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
