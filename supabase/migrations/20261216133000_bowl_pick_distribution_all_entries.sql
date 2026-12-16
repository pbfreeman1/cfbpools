-- Games page pick split: count every entry's picks, not just eCount-eligible
-- entries. Still only for games that have kicked off; only aggregate counts are
-- returned (the page shows percentages, never raw counts).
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
    and g.kickoff_time <= now()
  group by bp.game_id, bp.team_id;
$$;
