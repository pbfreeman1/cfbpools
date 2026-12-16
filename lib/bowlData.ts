// Server-side Bowl Pick'em loaders. Every function takes the caller's
// Supabase client so RLS applies as that user (pages pass createClient(),
// admin pages pass requireAdmin()'s client).

import type { createClient } from "@/lib/supabase/server";
import type {
  BowlGame,
  BowlGameStatus,
  BowlLeaderboardRow,
  BowlPoolSummary,
  BowlRound,
  BowlRoundInfo,
  BowlSettings,
  BowlTeam,
} from "@/lib/bowl";

type Client = Awaited<ReturnType<typeof createClient>>;

type TeamRow = {
  id: string;
  school_name: string;
  short_name: string | null;
  mascot: string | null;
  logo_url: string | null;
  primary_color: string | null;
};

type GameRow = {
  id: string;
  season: number;
  bowl_name: string;
  full_name: string | null;
  logo_url: string | null;
  round: BowlRound;
  kickoff_time: string;
  venue: string | null;
  city: string | null;
  tv_network: string | null;
  home_seed: number | null;
  away_seed: number | null;
  home_spread: number | string | null;
  spread_locked: boolean;
  status: BowlGameStatus;
  home_score: number | null;
  away_score: number | null;
  included: boolean;
  picks_open: boolean;
  home_team: TeamRow | null;
  away_team: TeamRow | null;
};

export const BOWL_GAME_SELECT = `id, season, bowl_name, full_name, logo_url, round, kickoff_time, venue, city,
  tv_network, home_seed, away_seed, home_spread, spread_locked, status, home_score, away_score,
  included, picks_open,
  home_team:master_teams!bowl_games_home_team_id_fkey(id, school_name, short_name, mascot, logo_url, primary_color),
  away_team:master_teams!bowl_games_away_team_id_fkey(id, school_name, short_name, mascot, logo_url, primary_color)`;

function toTeam(t: TeamRow | null): BowlTeam | null {
  if (!t) return null;
  return {
    id: t.id,
    name: t.short_name || t.school_name,
    school: t.school_name,
    fullName: t.mascot ? `${t.school_name} ${t.mascot}` : t.school_name,
    logoUrl: t.logo_url,
    color: t.primary_color,
  };
}

export function toBowlGame(g: GameRow, rounds: Map<BowlRound, BowlRoundInfo>): BowlGame {
  const r = rounds.get(g.round);
  return {
    id: g.id,
    season: g.season,
    bowlName: g.bowl_name,
    fullName: g.full_name,
    logoUrl: g.logo_url,
    round: g.round,
    roundLabel: r?.label ?? g.round,
    roundShort: r?.shortLabel ?? g.round,
    points: r?.points ?? 1,
    isAts: r?.isAts ?? g.round !== "bowl",
    kickoffTime: g.kickoff_time,
    venue: g.venue,
    city: g.city,
    tv: g.tv_network,
    home: toTeam(g.home_team),
    away: toTeam(g.away_team),
    homeSeed: g.home_seed,
    awaySeed: g.away_seed,
    homeSpread: g.home_spread === null ? null : Number(g.home_spread),
    spreadLocked: g.spread_locked,
    status: g.status,
    homeScore: g.home_score,
    awayScore: g.away_score,
    included: g.included,
    picksOpen: g.picks_open,
  };
}

export async function getBowlRounds(supabase: Client): Promise<BowlRoundInfo[]> {
  const { data } = await supabase
    .from("bowl_rounds")
    .select("round, label, short_label, points, is_ats, sort_order")
    .order("sort_order");
  return (data ?? []).map((r) => ({
    round: r.round as BowlRound,
    label: r.label as string,
    shortLabel: r.short_label as string,
    points: r.points as number,
    isAts: r.is_ats as boolean,
    sortOrder: r.sort_order as number,
  }));
}

export async function getBowlSettings(supabase: Client): Promise<BowlSettings> {
  const { data } = await supabase.from("bowl_settings").select("*").single();
  return {
    season: (data?.season as number) ?? new Date().getFullYear(),
    signupsOpen: Boolean(data?.signups_open),
    entryDeadlineOverride: (data?.entry_deadline_override as string | null) ?? null,
    maxEntriesPerUser: (data?.max_entries_per_user as number) ?? 3,
    entryFee: Number(data?.entry_fee ?? 25),
    venmoHandle: (data?.venmo_handle as string) ?? "@brentfreeman1",
    payoutNote: (data?.payout_note as string | null) ?? null,
    cfpLinesNote: (data?.cfp_lines_note as string | null) ?? null,
    announcement: (data?.announcement as string | null) ?? null,
  };
}

/** Games for a season, kickoff order. includeExcluded = admin views only. */
export async function getBowlGames(
  supabase: Client,
  season: number,
  opts: { includeExcluded?: boolean } = {}
): Promise<BowlGame[]> {
  const rounds = new Map((await getBowlRounds(supabase)).map((r) => [r.round, r]));
  let q = supabase
    .from("bowl_games")
    .select(BOWL_GAME_SELECT)
    .eq("season", season)
    .order("kickoff_time")
    .order("bowl_name");
  if (!opts.includeExcluded) q = q.eq("included", true);
  const { data } = await q;
  return ((data ?? []) as unknown as GameRow[]).map((g) => toBowlGame(g, rounds));
}

export async function getBowlPoolSummary(
  supabase: Client,
  season: number
): Promise<BowlPoolSummary> {
  const { data } = await supabase.rpc("get_bowl_pool_summary", { p_season: season });
  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        ecount: number;
        entry_deadline: string | null;
        games_included: number;
        games_final: number;
        games_open: number;
      }
    | undefined;
  return {
    ecount: row?.ecount ?? 0,
    entryDeadline: row?.entry_deadline ?? null,
    gamesIncluded: row?.games_included ?? 0,
    gamesFinal: row?.games_final ?? 0,
    gamesOpen: row?.games_open ?? 0,
  };
}

type LeaderboardRpcRow = {
  entry_id: string;
  entry_name: string;
  entrant_name: string | null;
  points: number;
  correct: number;
  incorrect: number;
  live_points: number;
  max_points: number;
  tiebreaker: number | null;
  tiebreaker_diff: number | null;
  is_own: boolean;
  rank: number;
  tied?: boolean;
};

function mapLeaderboardRow(r: LeaderboardRpcRow): BowlLeaderboardRow {
  return {
    entryId: r.entry_id,
    entryName: r.entry_name,
    entrantName: r.entrant_name,
    points: r.points,
    correct: r.correct,
    incorrect: r.incorrect,
    livePoints: r.live_points,
    maxPoints: r.max_points,
    tiebreaker: r.tiebreaker,
    tiebreakerDiff: r.tiebreaker_diff,
    isOwn: r.is_own,
    rank: r.rank,
    ...(r.tied === undefined ? {} : { tied: r.tied }),
  };
}

export async function fetchBowlLeaderboard(
  supabase: Client,
  season: number
): Promise<BowlLeaderboardRow[] | null> {
  const { data, error } = await supabase.rpc("get_bowl_leaderboard", { p_season: season });
  if (error || !data) return null;
  return (data as LeaderboardRpcRow[]).map(mapLeaderboardRow);
}

/** Search every entry in the season (not just the eCount window). Rank is over the full field. */
export async function searchBowlLeaderboardRows(
  supabase: Client,
  season: number,
  query: string
): Promise<BowlLeaderboardRow[] | null> {
  const { data, error } = await supabase.rpc("search_bowl_leaderboard", {
    p_season: season,
    p_query: query,
  });
  if (error || !data) return null;
  return (data as LeaderboardRpcRow[]).map(mapLeaderboardRow);
}

/** gameId -> teamId -> pick count (games that have kicked off only). */
export async function getBowlPickDistribution(
  supabase: Client,
  season: number
): Promise<Record<string, Record<string, number>>> {
  const { data } = await supabase.rpc("get_bowl_pick_distribution", { p_season: season });
  const out: Record<string, Record<string, number>> = {};
  for (const r of (data ?? []) as { game_id: string; team_id: string; picks: number }[]) {
    (out[r.game_id] ??= {})[r.team_id] = r.picks;
  }
  return out;
}
