-- Bowl Pick'em: late entries allowed until the entry deadline (set via
-- bowl_settings.entry_deadline_override). Games that kicked off before an
-- entry existed can't be picked (validate_bowl_pick) and count as a loss.
-- Points were already 0 for a missed game; this makes `incorrect` (the W–L
-- record) count a final game with no pick as a loss too.
create or replace function public.bowl_entry_scores(p_season integer)
 returns table(entry_id uuid, points integer, correct integer, incorrect integer, live_points integer, max_points integer, picks_made integer, open_unpicked integer)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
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
    count(*) filter (where eg.status = 'final'
                     and ((eg.pick_team_id is not null and eg.pick_team_id is distinct from eg.cover_team_id)
                          or (eg.pick_team_id is null and eg.has_score)))::integer,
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
$function$;

-- Keep this internal (same as the original migration).
revoke execute on function public.bowl_entry_scores(integer) from public, anon, authenticated;
