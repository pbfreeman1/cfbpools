// Shared Bowl Pick'em types + pure helpers. No "use client" / server-only
// imports, so both server pages and client components can use it.
//
// Scoring here mirrors public.bowl_cover_team() exactly (the leaderboard's
// real math lives in SQL — this copy is for per-pick display only):
//   non-CFP ("bowl") games -> straight-up winner
//   CFP games              -> against the spread (home perspective, negative = home favored)
//   tie / push             -> nobody scores

import { etDateKey, formatLongDate } from "@/lib/formatDate";

export type BowlRound = "bowl" | "cfp_r1" | "cfp_qf" | "cfp_sf" | "cfp_final";

export const ROUND_ORDER: BowlRound[] = ["bowl", "cfp_r1", "cfp_qf", "cfp_sf", "cfp_final"];

export type BowlRoundInfo = {
  round: BowlRound;
  label: string;
  shortLabel: string;
  points: number;
  isAts: boolean;
  sortOrder: number;
};

export type BowlTeam = {
  id: string;
  name: string; // short/abbrev display name
  school: string;
  fullName: string; // "Georgia Bulldogs"
  logoUrl: string | null;
  color: string | null;
};

export type BowlGameStatus = "scheduled" | "in_progress" | "final" | "cancelled" | "postponed";

export type BowlGame = {
  id: string;
  season: number;
  bowlName: string;
  fullName: string | null;
  logoUrl: string | null;
  round: BowlRound;
  roundLabel: string;
  roundShort: string;
  points: number;
  isAts: boolean;
  kickoffTime: string;
  venue: string | null;
  city: string | null;
  tv: string | null;
  home: BowlTeam | null;
  away: BowlTeam | null;
  homeSeed: number | null;
  awaySeed: number | null;
  homeSpread: number | null;
  spreadLocked: boolean;
  status: BowlGameStatus;
  homeScore: number | null;
  awayScore: number | null;
  included: boolean;
  picksOpen: boolean;
};

export type BowlSettings = {
  season: number;
  signupsOpen: boolean;
  entryDeadlineOverride: string | null;
  maxEntriesPerUser: number;
  entryFee: number;
  venmoHandle: string;
  payoutNote: string | null;
  cfpLinesNote: string | null;
  announcement: string | null;
};

export type BowlPoolSummary = {
  ecount: number;
  entryDeadline: string | null;
  gamesIncluded: number;
  gamesFinal: number;
  gamesOpen: number;
};

export type BowlLeaderboardRow = {
  entryId: string;
  entryName: string;
  entrantName: string | null;
  points: number;
  correct: number;
  incorrect: number;
  livePoints: number;
  maxPoints: number;
  tiebreaker: number | null;
  tiebreakerDiff: number | null;
  isOwn: boolean;
  rank: number;
  /** Set by search results (ranked over the full field); board rows derive it client-side. */
  tied?: boolean;
};

export type PickOutcome = "correct" | "incorrect" | "push" | "leading" | "trailing" | "tied" | null;

// ---------------------------------------------------------------------------

export function isLocked(game: Pick<BowlGame, "kickoffTime">, now: number): boolean {
  return new Date(game.kickoffTime).getTime() <= now;
}

export function hasMatchup(game: Pick<BowlGame, "home" | "away">): boolean {
  return Boolean(game.home && game.away);
}

/** Open for an entrant to pick right now. */
export function isPickable(game: BowlGame, now: number): boolean {
  return game.included && game.picksOpen && hasMatchup(game) && !isLocked(game, now);
}

export function coverTeamId(game: BowlGame): string | null {
  if (!game.home || !game.away || game.homeScore === null || game.awayScore === null) return null;
  const margin =
    game.homeScore - game.awayScore + (game.isAts ? Number(game.homeSpread ?? 0) : 0);
  if (margin > 0) return game.home.id;
  if (margin < 0) return game.away.id;
  return null;
}

export function pickOutcome(game: BowlGame, teamId: string | null | undefined): PickOutcome {
  const hasScore = game.homeScore !== null && game.awayScore !== null;
  // A game with no pick (e.g. it kicked off before a late entry was made)
  // counts as a loss once it's final — same rule as bowl_entry_scores().
  if (!teamId) return game.status === "final" && hasScore ? "incorrect" : null;
  if (game.status === "final" && hasScore) {
    const cover = coverTeamId(game);
    if (cover === null) return game.isAts ? "push" : "incorrect";
    return cover === teamId ? "correct" : "incorrect";
  }
  if (game.status === "in_progress" && hasScore) {
    const cover = coverTeamId(game);
    if (cover === null) return "tied";
    return cover === teamId ? "leading" : "trailing";
  }
  return null;
}

function fmtSpread(n: number): string {
  if (n === 0) return "PK";
  return n > 0 ? `+${n}` : `${n}`;
}

/** The spread from one team's side, e.g. "-3.5" / "+3.5" / "PK". */
export function spreadFor(game: BowlGame, teamId: string): string | null {
  if (game.homeSpread === null || !game.home) return null;
  const s = Number(game.homeSpread);
  return fmtSpread(teamId === game.home.id ? s : s === 0 ? 0 : -s);
}

/** "UGA -3.5" — the favorite and their line, or "Pick'em". */
export function favoriteLine(game: BowlGame): string | null {
  if (game.homeSpread === null || !game.home || !game.away) return null;
  const s = Number(game.homeSpread);
  if (s === 0) return "Pick'em";
  const fav = s < 0 ? game.home : game.away;
  return `${fav.name} -${Math.abs(s)}`;
}

/** Team favored by the line (for "fill with favorites"), or null. */
export function favoriteTeamId(game: BowlGame): string | null {
  if (game.homeSpread === null || !game.home || !game.away) return null;
  const s = Number(game.homeSpread);
  if (s === 0) return null;
  return s < 0 ? game.home.id : game.away.id;
}

export function seedFor(game: BowlGame, teamId: string): number | null {
  if (game.home?.id === teamId) return game.homeSeed;
  if (game.away?.id === teamId) return game.awaySeed;
  return null;
}

export type GameDay = { key: string; label: string; games: BowlGame[] };

export function groupByDay(games: BowlGame[]): GameDay[] {
  const days = new Map<string, GameDay>();
  for (const g of games) {
    const key = etDateKey(g.kickoffTime);
    if (!days.has(key)) days.set(key, { key, label: formatLongDate(g.kickoffTime), games: [] });
    days.get(key)!.games.push(g);
  }
  return [...days.values()].sort((a, b) => a.key.localeCompare(b.key));
}

// Places are only shown for entries at T20 or better (rank() gives ties the
// same number, so every entry tied for 20th still shows "T20").
export const BOWL_PLACE_SHOWN_THROUGH = 20;

export function showsPlace(rank: number): boolean {
  return rank <= BOWL_PLACE_SHOWN_THROUGH;
}

export function rankLabel(rank: number, tied: boolean): string {
  if (!showsPlace(rank)) return "";
  return tied ? `T${rank}` : `${rank}`;
}

export function money(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);
}

/** Effective entry deadline (override, else first included kickoff). */
export function effectiveDeadline(settings: BowlSettings, games: BowlGame[]): string | null {
  if (settings.entryDeadlineOverride) return settings.entryDeadlineOverride;
  const first = games
    .filter((g) => g.included)
    .map((g) => g.kickoffTime)
    .sort()[0];
  return first ?? null;
}
