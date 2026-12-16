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
    placeholderLabel: null,
    placeholderTeams: [],
  };
}

const TEAM_SELECT = "id, school_name, short_name, logo_url, primary_color, conference";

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
    .select(
      `slate_id, placeholder_label, placeholder_team_ids,
       game:bowl_games!survivor_elim_slate_games_bowl_game_id_fkey(${ELIM_GAME_SELECT})`
    )
    .in(
      "slate_id",
      slates.map((s) => s.id)
    );
  const links = (linkRows ?? []) as unknown as {
    slate_id: string;
    placeholder_label: string | null;
    placeholder_team_ids: string[] | null;
    game: GameRow | null;
  }[];

  // Logos for placeholder teams (e.g. Georgia before its QF opponent is set).
  const placeholderIds = [...new Set(links.flatMap((l) => l.placeholder_team_ids ?? []))];
  const placeholderTeams = new Map<string, ElimTeam>();
  if (placeholderIds.length) {
    const { data: teamRows } = await supabase.from("master_teams").select(TEAM_SELECT).in("id", placeholderIds);
    for (const t of (teamRows ?? []) as TeamRow[]) {
      const team = toTeam(t);
      if (team) placeholderTeams.set(team.id, team);
    }
  }

  const gamesBySlate = new Map<string, ElimGame[]>();
  for (const row of links) {
    if (!row.game) continue;
    const list = gamesBySlate.get(row.slate_id) ?? [];
    list.push({
      ...toElimGame(row.game),
      placeholderLabel: row.placeholder_label,
      placeholderTeams: (row.placeholder_team_ids ?? [])
        .map((id) => placeholderTeams.get(id))
        .filter((t): t is ElimTeam => !!t),
    });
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
  slate_id: string;
  slate_number: number;
  picks_required: number;
  pick_count: number;
  slate_locked: boolean;
  team_ids: string[] | null;
  game_ids: string[] | null;
  results: ElimResult[] | null;
};

// One BoardEntry per participant, cells keyed by slate number. The RPC hides
// other entries' picks until the slate's first kickoff — for admins too,
// unless `reveal` is set (admin page only; ignored for non-admins). You
// always see your own. The RPC's tiebreaker columns are unused.
export async function loadBoard(
  supabase: Client,
  season: number,
  opts: { reveal?: boolean } = {}
): Promise<BoardEntry[]> {
  const { data } = await supabase.rpc("get_survivor_elim_board", {
    p_season: season,
    p_reveal: !!opts.reveal,
  });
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
    .select("current_season, survivor_elim_guaranteed_amount, survivor_elim_no_team_reuse")
    .single();
  return {
    season: (data?.current_season as number | undefined) ?? new Date().getFullYear(),
    guaranteedAmount: (data?.survivor_elim_guaranteed_amount as number | undefined) ?? 0,
    noTeamReuse: !!data?.survivor_elim_no_team_reuse,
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
