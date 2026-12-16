// SEC Bowl Eliminator — the Survivor tiebreaker played over bowl season
// (/survivor/eliminator, /admin/survivor/eliminator). Pure types + standings
// logic; loaders live in lib/survivorEliminatorData.ts.
//
// Server-side truth: validate_survivor_elim_pick() (open, alive, slate lock
// at first kickoff, SEC team in a slate game, picks_required slots) and
// survivor_elim_statuses() (where each entry's run ended). This file only
// adds the "who won" rule on top:
//   - everyone alive after the last slate splits the prize (no tiebreaker);
//   - if every entry that made its picks in a slate loses, those entries
//     split it (missed-pick and admin-eliminated entries don't count).

import { payoutPot } from "@/lib/survivorTiebreaker";

export type ElimTeam = {
  id: string;
  name: string;
  logoUrl: string | null;
  color: string | null;
  isSec: boolean;
};

export type ElimGame = {
  id: string;
  bowlName: string;
  round: string;
  kickoffTime: string;
  status: string;
  homeScore: number | null;
  awayScore: number | null;
  home: ElimTeam | null;
  away: ElimTeam | null;
  // Eliminator-only placeholder for a CFP game whose teams aren't set yet
  // (from survivor_elim_slate_games). Shown only while a team is missing.
  placeholderLabel: string | null;
  placeholderTeams: ElimTeam[];
};

export type ElimSlate = {
  id: string;
  number: number;
  label: string;
  picksRequired: number;
  picksOpen: boolean;
  lockAt: string | null;
  games: ElimGame[];
};

export type ElimReason = "loss" | "missed" | "admin";
export type ElimResult = "win" | "loss" | "pending";

export type BoardCell = {
  slateId: string;
  slateNumber: number;
  picksRequired: number;
  pickCount: number;
  locked: boolean;
  // Empty when hidden (slate not locked yet and not yours).
  teamIds: string[];
  gameIds: string[];
  results: ElimResult[];
};

export type BoardEntry = {
  entryId: string;
  entryName: string;
  owner: string;
  isOwn: boolean;
  eliminatedSlate: number | null;
  reason: ElimReason | null;
  cells: Map<number, BoardCell>; // by slate number
};

export type ElimStatus = "alive" | "eliminated" | "winner";

export type ElimOutcome = {
  finished: boolean;
  // Everyone who splits the prize.
  winnerIds: Set<string>;
  // Slate in which the pool ended (all remaining lost / last slate done).
  endedSlate: number | null;
};

export type ElimPotFigures = {
  pot: number;
  guaranteed: number;
  participants: number;
  prize: number;
};

export function elimPot(
  totalEntries: number,
  participants: number,
  guaranteedAmount: number
): ElimPotFigures {
  const pot = payoutPot(totalEntries);
  return {
    pot,
    guaranteed: guaranteedAmount,
    participants,
    prize: Math.max(0, pot - guaranteedAmount * participants),
  };
}

export function slateFirstKickoff(slate: ElimSlate): string | null {
  const times = slate.games.map((g) => g.kickoffTime).sort();
  return times[0] ?? null;
}

// Every pick in a slate locks together: the earlier of its first kickoff and
// lock_at. Mirrors survivor_elim_slate_lock_time().
export function slateLockTime(slate: ElimSlate): string | null {
  const first = slateFirstKickoff(slate);
  if (slate.lockAt && (!first || new Date(slate.lockAt) < new Date(first))) return slate.lockAt;
  return first;
}

export function slateLocked(slate: ElimSlate, now: number): boolean {
  const t = slateLockTime(slate);
  return !!t && now >= new Date(t).getTime();
}

export type SlateState = "upcoming" | "open" | "in_progress" | "final";

export function slateState(slate: ElimSlate, now: number): SlateState {
  const locked = slateLocked(slate, now);
  const allFinal = slate.games.length > 0 && slate.games.every((g) => g.status === "final");
  if (allFinal && locked) return "final";
  if (locked) return "in_progress";
  if (slate.picksOpen) return "open";
  return "upcoming";
}

// Every SEC team playing in a slate, as pickable options.
export type ElimOption = { team: ElimTeam; opponent: ElimTeam | null; game: ElimGame; isHome: boolean };

export function slateOptions(slate: ElimSlate): ElimOption[] {
  const out: ElimOption[] = [];
  for (const g of slate.games) {
    if (g.home?.isSec) out.push({ team: g.home, opponent: g.away, game: g, isHome: true });
    if (g.away?.isSec) out.push({ team: g.away, opponent: g.home, game: g, isHome: false });
  }
  return out.sort((a, b) => a.game.kickoffTime.localeCompare(b.game.kickoffTime) || a.team.name.localeCompare(b.team.name));
}

// The time every other entry's picks become visible: the slate's first
// kickoff (an earlier admin lock_at locks picks but doesn't reveal them).
// Mirrors survivor_elim_slate_kicked_off().
export function slateKickedOff(slate: ElimSlate, now: number): boolean {
  const first = slateFirstKickoff(slate);
  return !!first && now >= new Date(first).getTime();
}

// CFP games in a slate still waiting on their teams, with a placeholder label.
export function slatePlaceholders(slate: ElimSlate): ElimGame[] {
  return slate.games.filter((g) => (!g.home || !g.away) && !!g.placeholderLabel);
}

// "Alabama — 9" style counts of every visible pick in a slate.
export function pickDistribution(
  board: BoardEntry[],
  slateNumber: number
): { teamId: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of board) {
    for (const t of e.cells.get(slateNumber)?.teamIds ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([teamId, count]) => ({ teamId, count }))
    .sort((a, b) => b.count - a.count);
}

function sweptSlate(cell: BoardCell | undefined): boolean {
  return !!cell && cell.pickCount >= cell.picksRequired && cell.results.length >= cell.picksRequired &&
    cell.results.every((r) => r === "win");
}

export function computeOutcome(slates: ElimSlate[], entries: BoardEntry[]): ElimOutcome {
  const ordered = [...slates].sort((a, b) => a.number - b.number);
  const none: ElimOutcome = { finished: false, winnerIds: new Set(), endedSlate: null };
  if (entries.length === 0 || ordered.length === 0) return none;

  const finish = (winners: BoardEntry[], n: number): ElimOutcome => ({
    finished: true,
    winnerIds: new Set(winners.map((e) => e.entryId)),
    endedSlate: n,
  });

  for (let i = 0; i < ordered.length; i++) {
    const n = ordered[i].number;
    const entering = entries.filter((e) => e.eliminatedSlate === null || e.eliminatedSlate >= n);
    if (entering.length === 0) return none;

    const decided = entering.every((e) => e.eliminatedSlate === n || sweptSlate(e.cells.get(n)));
    if (!decided) return none;

    const survivors = entering.filter((e) => e.eliminatedSlate === null || e.eliminatedSlate > n);
    if (survivors.length === 0) {
      const losers = entering.filter((e) => e.reason === "loss");
      return finish(losers.length > 0 ? losers : entering, n);
    }
    if (i === ordered.length - 1) return finish(survivors, n);
  }
  return none;
}

export function entryStatus(e: BoardEntry, outcome: ElimOutcome): ElimStatus {
  if (outcome.winnerIds.has(e.entryId)) return "winner";
  return e.eliminatedSlate === null ? "alive" : "eliminated";
}

export function reasonLabel(reason: ElimReason | null, slateNumber: number | null): string {
  if (!reason || slateNumber === null) return "";
  const where = `Slate ${slateNumber}`;
  if (reason === "missed") return `Missed pick · ${where}`;
  if (reason === "admin") return `Removed · ${where}`;
  return `Lost · ${where}`;
}

// Default slate windows (Eastern calendar dates, inclusive) used by the
// admin "Create default slates" button. Season-specific: update each year.
export const DEFAULT_SLATES: {
  number: number;
  label: string;
  from: string;
  to: string;
  picksRequired: number;
}[] = [
  { number: 1, label: "Slate 1 (Dec 18–19)", from: "2026-12-18", to: "2026-12-19", picksRequired: 1 },
  { number: 2, label: "Slate 2 (Dec 29–30)", from: "2026-12-29", to: "2026-12-30", picksRequired: 1 },
  { number: 3, label: "Slate 3 (Dec 31–Jan 2)", from: "2026-12-31", to: "2027-01-02", picksRequired: 2 },
];

// CFP quarterfinals with an SEC team in the bracket path, added to slates as
// placeholders until bowl-sync fills in the teams. Matched to bowl_games by
// round 'cfp_qf' + kickoff (Eastern). Season-specific: update each year.
// 2026 bracket: No. 1 Georgia has a bye; No. 5 Texas (vs. Boise State) and
// No. 6 Tennessee (vs. Iowa) play in the first round.
export const DEFAULT_CFP_PLACEHOLDERS: {
  kickoffEastern: string; // "YYYY-MM-DDTHH:mm", as toEasternLocalInput() gives it
  bowlName: string;
  label: string;
  secTeams: string[]; // master_teams.school_name
}[] = [
  {
    kickoffEastern: "2027-01-01T12:00",
    bowlName: "Cotton Bowl",
    label: "Cotton Bowl (CFP quarterfinal): No. 3 Notre Dame vs. Tennessee/Iowa winner",
    secTeams: ["Tennessee"],
  },
  {
    kickoffEastern: "2027-01-01T16:00",
    bowlName: "Peach Bowl",
    label: "Peach Bowl (CFP quarterfinal): No. 1 Georgia vs. Indiana/BYU winner",
    secTeams: ["Georgia"],
  },
  {
    kickoffEastern: "2027-01-01T20:00",
    bowlName: "Rose Bowl",
    label: "Rose Bowl (CFP quarterfinal): No. 4 Wake Forest vs. Texas/Boise State winner",
    secTeams: ["Texas"],
  },
];

export function eliminatorRules(opts: { slates: ElimSlate[]; noTeamReuse: boolean }): string[] {
  const counts = opts.slates.map((s) => `${s.label}: ${s.picksRequired} ${s.picksRequired === 1 ? "team" : "teams"}`);
  return [
    "Bowl season is split into slates. Before each slate, pick the SEC team(s) you think will win their bowl or CFP game.",
    ...(counts.length ? [`Picks per slate — ${counts.join(" · ")}. In a 2-team slate, both must win.`] : []),
    "Win and you move on to the next slate. A loss eliminates you.",
    "Miss a pick and you're eliminated. No auto-picks, no excuses.",
    "All picks for a slate lock when its first game kicks off. You can change them until then, and nobody else can see them until that kickoff.",
    "CFP quarterfinals show as placeholders until the first round sets the matchups, then open for picks.",
    opts.noTeamReuse
      ? "Each team can only be used once across all slates."
      : "You can pick the same team again in a later slate.",
    "Everyone still alive after the last slate splits the prize.",
    "If every remaining entry loses in the same slate, the entries that lost there split it (missed picks don't count).",
  ];
}
