// Server-side loaders for the SEC Bowl Eliminator. Every function takes the
// caller's Supabase client so RLS applies as that user (player pages pass
// createClient(), admin pages pass requireAdmin()'s client).

import type { createClient } from "@/lib/supabase/server";
import type {
  BoardCell,
  BoardEntry,
  ElimGame,
  ElimReason,
  ElimResult,
  ElimSlate,
  ElimTeam,
  TiebreakerGame,
} from "@/lib/survivorEliminator";

type Client = Awaited<ReturnType<typeof createClient>>;

type TeamRow = {
  id: string;
  school_name: string;
  short_name: string | null;
  logo_url: string | null;
  primary_color: string | null;
  conference: string | null;
};

type GameRow = {
  id: string;
  bowl_name: string;
  round: string;
  kickoff_time: string;
  status: string;
  home_score: number | null;
  away_score: number | null;
  home_team: TeamRow | null;
  away_team: TeamRow | null;
};

export const ELIM_GAME_SELECT = `id, bowl_name, round, kickoff_time, status, home_score, away_score,
  home_team:master_teams!bowl_games_home_team_id_fkey(id, school_name, short_name, logo_url, primary_color, conference),
  away_team:master_teams!bowl_games_away_team_id_fkey(id, school_name, short_name, logo_url, primary_color, conference)`;

function toTeam(t: TeamRow | null): ElimTeam | null {
  if (!t) return null;
  return {
    id: t.id,
    name: t.short_name || t.school_name,
    logoUrl: t.logo_url,
    color: t.primary_color,
    isSec: t.conference === "SEC",
  };
}

export function toElimGame(g: GameRow): ElimGame {
  return {
    id: g.id,
    bowlName: g.bowl_name,
    round: g.round,
    kickoffTime: g.kickoff_time,
    status: g.status,
    homeScore: g.home_score,
    awayScore: g.away_score,
    home: toTeam(g.home_team),
    away: toTeam(g.away_team),
  };
}

export async function loadSlates(supabase: Client, season: number): Promise<ElimSlate[]> {
  const { data: slateRows } = await supabase
    .from("survivor_elim_slates")
    .select("id, slate_number, label, picks_required, picks_open, lock_at")
    .eq("season", season)
    .order("slate_number");
  const slates = slateRows ?? [];
  if (slates.length === 0) return [];

  const { data: linkRows } = await supabase
    .from("survivor_elim_slate_games")
    .select(`slate_id, game:bowl_games!survivor_elim_slate_games_bowl_game_id_fkey(${ELIM_GAME_SELECT})`)
    .in(
      "slate_id",
      slates.map((s) => s.id)
    );

  const gamesBySlate = new Map<string, ElimGame[]>();
  for (const row of (linkRows ?? []) as unknown as { slate_id: string; game: GameRow | null }[]) {
    if (!row.game) continue;
    const list = gamesBySlate.get(row.slate_id) ?? [];
    list.push(toElimGame(row.game));
    gamesBySlate.set(row.slate_id, list);
  }

  return slates.map((s) => ({
    id: s.id,
    number: s.slate_number,
    label: s.label,
    picksRequired: s.picks_required,
    picksOpen: s.picks_open,
    lockAt: s.lock_at,
    games: (gamesBySlate.get(s.id) ?? []).sort((a, b) => a.kickoffTime.localeCompare(b.kickoffTime)),
  }));
}

type BoardRow = {
  entry_id: string;
  entry_name: string;
  owner_display: string | null;
  is_own: boolean;
  eliminated_slate: number | null;
  elim_reason: ElimReason | null;
  tiebreaker_points: number | null;
  has_tiebreaker: boolean;
  slate_id: string;
  slate_number: number;
  picks_required: number;
  pick_count: number;
  slate_locked: boolean;
  team_ids: string[] | null;
  game_ids: string[] | null;
  results: ElimResult[] | null;
};

// One BoardEntry per participant, cells keyed by slate number. Picks and
// tiebreakers are hidden by the RPC until locked (owners and admins always
// see theirs).
export async function loadBoard(supabase: Client, season: number): Promise<BoardEntry[]> {
  const { data } = await supabase.rpc("get_survivor_elim_board", { p_season: season });
  const byEntry = new Map<string, BoardEntry>();
  for (const r of (data ?? []) as BoardRow[]) {
    let e = byEntry.get(r.entry_id);
    if (!e) {
      e = {
        entryId: r.entry_id,
        entryName: r.entry_name,
        owner: r.owner_display ?? "",
        isOwn: r.is_own,
        eliminatedSlate: r.eliminated_slate,
        reason: r.elim_reason,
        tiebreaker: r.tiebreaker_points,
        hasTiebreaker: r.has_tiebreaker,
        cells: new Map(),
      };
      byEntry.set(r.entry_id, e);
    }
    const cell: BoardCell = {
      slateId: r.slate_id,
      slateNumber: r.slate_number,
      picksRequired: r.picks_required,
      pickCount: r.pick_count,
      locked: r.slate_locked,
      teamIds: r.team_ids ?? [],
      gameIds: r.game_ids ?? [],
      results: r.results ?? [],
    };
    e.cells.set(r.slate_number, cell);
  }
  return [...byEntry.values()].sort((a, b) => a.entryName.localeCompare(b.entryName));
}

export async function loadElimSettings(supabase: Client) {
  const { data } = await supabase
    .from("app_settings")
    .select(
      "current_season, survivor_elim_guaranteed_amount, survivor_elim_no_team_reuse, survivor_elim_tiebreaker_game_id"
    )
    .single();
  return {
    season: (data?.current_season as number | undefined) ?? new Date().getFullYear(),
    guaranteedAmount: (data?.survivor_elim_guaranteed_amount as number | undefined) ?? 0,
    noTeamReuse: !!data?.survivor_elim_no_team_reuse,
    tiebreakerGameId: (data?.survivor_elim_tiebreaker_game_id as string | null | undefined) ?? null,
  };
}

// The tiebreaker game as "LSU vs. Iowa State (Liberty Bowl)" plus its final
// total once known.
export async function loadTiebreakerGame(supabase: Client, gameId: string | null): Promise<TiebreakerGame | null> {
  if (!gameId) return null;
  const { data } = await supabase.from("bowl_games").select(ELIM_GAME_SELECT).eq("id", gameId).maybeSingle();
  if (!data) return null;
  const g = toElimGame(data as unknown as GameRow);
  const final = g.status === "final" && g.homeScore !== null && g.awayScore !== null;
  return {
    id: g.id,
    label: `${g.home?.name ?? "TBD"} vs. ${g.away?.name ?? "TBD"} (${g.bowlName})`,
    final,
    total: final ? (g.homeScore as number) + (g.awayScore as number) : null,
  };
}

export function teamIndex(slates: ElimSlate[]): Map<string, ElimTeam> {
  const m = new Map<string, ElimTeam>();
  for (const s of slates)
    for (const g of s.games) {
      if (g.home) m.set(g.home.id, g.home);
      if (g.away) m.set(g.away.id, g.away);
    }
  return m;
}
