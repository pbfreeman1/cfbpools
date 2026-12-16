-- Leaderboard search across EVERY entry in the season, not just the eCount
-- window that get_bowl_leaderboard returns. Same safe columns and the same
-- tiebreaker masking; rank is over the full field (identical to the board's
-- rank for any entry inside the window). Matches entry name or entrant name,
-- case-insensitive substring. Clearing the search falls back to
-- get_bowl_leaderboard, which is unchanged.
create or replace function public.search_bowl_leaderboard(p_season integer, p_query text)
returns table (
  entry_id uuid, entry_name text, entrant_name text, points integer, correct integer,
  incorrect integer, live_points integer, max_points integer, tiebreaker integer,
  tiebreaker_diff integer, is_own boolean, rank integer, tied boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with q as (
    select lower(btrim(coalesce(p_query, ''))) as s
  ),
  champ as (
    select g.kickoff_time, g.status, g.home_score, g.away_score
    from public.bowl_games g
    where g.season = p_season and g.included and g.round = 'cfp_final'
    order by g.kickoff_time
    limit 1
  ),
  base as (
    select
      e.id, e.entry_name, e.created_at, e.tiebreaker,
      coalesce(s.points, 0) as points, coalesce(s.correct, 0) as correct,
      coalesce(s.incorrect, 0) as incorrect, coalesce(s.live_points, 0) as live_points,
      coalesce(s.max_points, 0) as max_points,
      case when (select status from champ) = 'final' and e.tiebreaker is not null
        then abs(e.tiebreaker - ((select home_score from champ) + (select away_score from champ)))
      end as tb_diff,
      ((select auth.uid()) is not null and e.user_id = (select auth.uid())) as is_own,
      nullif(concat_ws(' ', nullif(btrim(p.first_name), ''), nullif(btrim(p.last_name), '')), '')
        as entrant_name
    from public.bowl_entries e
    left join public.bowl_entry_scores(p_season) s on s.entry_id = e.id
    left join public.profiles p on p.id = e.user_id
    where e.season = p_season
  ),
  ranked as (
    select b.*,
      rank() over (order by b.points desc, b.tb_diff asc nulls last)::integer as rnk,
      count(*) over (partition by b.points, b.tb_diff) > 1 as is_tied
    from base b
  )
  select
    r.id, r.entry_name, r.entrant_name, r.points, r.correct, r.incorrect, r.live_points,
    r.max_points,
    case when r.is_own or (select kickoff_time from champ) <= now() then r.tiebreaker end,
    r.tb_diff, r.is_own, r.rnk, r.is_tied
  from ranked r, q
  where q.s <> ''
    and (
      position(q.s in lower(r.entry_name)) > 0
      or position(q.s in lower(coalesce(r.entrant_name, ''))) > 0
    )
  order by r.points desc, r.tb_diff asc nulls last, r.live_points desc, r.created_at asc, r.id asc
  limit 200;
$$;

grant execute on function public.search_bowl_leaderboard(integer, text) to anon, authenticated;
