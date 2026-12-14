// SEC Bowl Eliminator — the Survivor tiebreaker played over bowl season
// (/survivor/eliminator, /admin/survivor/eliminator). Pure types + standings
// logic; loaders live in lib/survivorEliminatorData.ts.
//
// Server-side truth: validate_survivor_elim_pick() (open, alive, kickoff
// lock, SEC team in a slate game) and survivor_elim_statuses() (where each
// entry's run ended). This file only adds the "who won" rule on top:
//   - everyone alive after the last slate splits the prize;
//   - if every entry that made a pick in a slate loses, those entries split
//     it (missed-pick and admin-eliminated entries don't share).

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
};

export type ElimSlate = {
  id: string;
  number: number;
  label: string;
  picksOpen: boolean;
  lockAt: string | null;
  games: ElimGame[];
};

export type ElimReason = "loss" | "missed" | "admin";
export type ElimResult = "win" | "loss" | "pending";

export type BoardCell = {
  slateId: string;
  slateNumber: number;
  hasPick: boolean;
  locked: boolean;
  teamId: string | null; // null when hidden (not locked yet and not yours)
  gameId: string | null;
  result: ElimResult | null;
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

// A game locks at its own kickoff, or at the slate's lock_at if that comes
// first. Mirrors survivor_elim_game_locked().
export function gameLocked(slate: Pick<ElimSlate, "lockAt">, game: Pick<ElimGame, "kickoffTime">, now: number): boolean {
  if (now >= new Date(game.kickoffTime).getTime()) return true;
  return !!slate.lockAt && now >= new Date(slate.lockAt).getTime();
}

// Mirrors survivor_elim_slate_closed(): lock_at passed, or every game in the
// slate has kicked off.
export function slateClosed(slate: ElimSlate, now: number): boolean {
  if (slate.lockAt && now >= new Date(slate.lockAt).getTime()) return true;
  return slate.games.length > 0 && slate.games.every((g) => now >= new Date(g.kickoffTime).getTime());
}

export function slateFirstKickoff(slate: ElimSlate): string | null {
  const times = slate.games.map((g) => g.kickoffTime).sort();
  return times[0] ?? null;
}

// When a slate stops taking new picks entirely (for "picks due by" copy).
export function slateDeadline(slate: ElimSlate): string | null {
  const times = slate.games.map((g) => g.kickoffTime).sort();
  const last = times[times.length - 1] ?? null;
  if (slate.lockAt && (!last || slate.lockAt < last)) return slate.lockAt;
  return last;
}

export type SlateState = "upcoming" | "open" | "in_progress" | "final";

export function slateState(slate: ElimSlate, now: number): SlateState {
  const closed = slateClosed(slate, now);
  const allFinal = slate.games.length > 0 && slate.games.every((g) => g.status === "final");
  if (allFinal && closed) return "final";
  if (closed) return "in_progress";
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

export function computeOutcome(slates: ElimSlate[], entries: BoardEntry[]): ElimOutcome {
  const ordered = [...slates].sort((a, b) => a.number - b.number);
  const none: ElimOutcome = { finished: false, winnerIds: new Set(), endedSlate: null };
  if (entries.length === 0 || ordered.length === 0) return none;

  for (let i = 0; i < ordered.length; i++) {
    const n = ordered[i].number;
    const entering = entries.filter((e) => e.eliminatedSlate === null || e.eliminatedSlate >= n);
    if (entering.length === 0) return none;

    const decided = entering.every(
      (e) => e.eliminatedSlate === n || e.cells.get(n)?.result === "win"
    );
    if (!decided) return none;

    const survivors = entering.filter((e) => e.eliminatedSlate === null || e.eliminatedSlate > n);
    if (survivors.length === 0) {
      const losers = entering.filter((e) => e.reason === "loss");
      const winners = losers.length > 0 ? losers : entering;
      return { finished: true, winnerIds: new Set(winners.map((e) => e.entryId)), endedSlate: n };
    }
    if (i === ordered.length - 1) {
      return { finished: true, winnerIds: new Set(survivors.map((e) => e.entryId)), endedSlate: n };
    }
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
export const DEFAULT_SLATES: { number: number; label: string; from: string; to: string }[] = [
  { number: 1, label: "Slate 1 (Dec 18–19)", from: "2026-12-18", to: "2026-12-19" },
  { number: 2, label: "Slate 2 (Dec 29–31)", from: "2026-12-29", to: "2026-12-31" },
  { number: 3, label: "Slate 3 (Jan 1–2)", from: "2027-01-01", to: "2027-01-02" },
];

export const ELIMINATOR_RULES: string[] = [
  "Bowl season is split into slates. Before each slate, pick ONE SEC team to win its bowl or CFP game.",
  "Win and you move on to the next slate. Lose and you're eliminated.",
  "Miss a pick and you're eliminated. No auto-picks, no excuses.",
  "You can change your pick until that team's game kicks off. Your pick stays hidden from everyone else until then.",
  "Everyone still alive after the last slate splits the prize. If every remaining entry loses in the same slate, those entries split it.",
];
