-- The public leaderboard RPC must never return another entry's pick before
-- that game kicks off — not even to admins. Admins previously bypassed the
-- kickoff filter here, so the leaderboard expand row exposed unlocked picks
-- to anyone viewing as an admin (screen shares, screenshots). Admin tooling
-- reads bowl_picks directly through owner-or-admin RLS, not this RPC.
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
    );
$$;
