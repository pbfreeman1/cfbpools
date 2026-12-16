"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { getBowlEntryPicks, getBowlLeaderboard, searchBowlLeaderboard } from "@/app/actions/bowl";
import {
  isLocked,
  pickOutcome,
  rankLabel,
  spreadFor,
  type BowlGame,
  type BowlLeaderboardRow,
} from "@/lib/bowl";
import { formatMonthDay, formatTimeOnly } from "@/lib/formatDate";
import { BowlLogo, OutcomeChip, TeamLogo } from "../components/BowlBits";

const POLL_MS = 60000;

export default function BowlLeaderboard({
  season,
  initialRows,
  games,
  showTiebreakers,
}: {
  season: number;
  initialRows: BowlLeaderboardRow[];
  games: BowlGame[];
  showTiebreakers: boolean;
}) {
  const [rows, setRows] = useState(initialRows);
  const [updatedAt, setUpdatedAt] = useState(() => new Date().toISOString());
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const busy = useRef(false);

  useEffect(() => {
    const id = setInterval(async () => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      try {
        const next = await getBowlLeaderboard(season);
        if (next) {
          setRows(next);
          setUpdatedAt(new Date().toISOString());
          setRefreshFailed(false);
        } else setRefreshFailed(true);
      } catch {
        setRefreshFailed(true);
      } finally {
        busy.current = false;
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [season]);

  const rankCounts = useMemo(() => {
    const m = new Map<number, number>();
    rows.forEach((r) => m.set(r.rank, (m.get(r.rank) ?? 0) + 1));
    return m;
  }, [rows]);

  const own = rows.filter((r) => r.isOwn);
  const q = query.trim().toLowerCase();

  // A search looks across EVERY entry (server-side), not just the eCount
  // window the board shows. Clearing it falls back to the board rows.
  const [searchRows, setSearchRows] = useState<BowlLeaderboardRow[] | null>(null);
  const [searchFor, setSearchFor] = useState("");
  const [searchFailed, setSearchFailed] = useState(false);
  useEffect(() => {
    if (!q) {
      setSearchRows(null);
      setSearchFor("");
      setSearchFailed(false);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const res = await searchBowlLeaderboard(season, q);
        if (cancelled) return;
        if (res === null) setSearchFailed(true);
        else {
          setSearchRows(res);
          setSearchFor(q);
          setSearchFailed(false);
        }
      } catch {
        if (!cancelled) setSearchFailed(true);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // `rows` re-runs the search on each poll so scores stay current.
  }, [q, season, rows]);

  const localMatches = rows.filter(
    (r) => r.entryName.toLowerCase().includes(q) || (r.entrantName ?? "").toLowerCase().includes(q)
  );
  // Until the server answers for this exact text, show board matches so typing feels instant.
  const searching = Boolean(q) && searchFor !== q && !searchFailed;
  const visible = !q ? rows : searchRows && searchFor === q ? searchRows : localMatches;
  const anyLive = rows.some((r) => r.livePoints > r.points);

  const renderRow = (r: BowlLeaderboardRow, keyPrefix = "") => (
    <LeaderRow
      key={keyPrefix + r.entryId}
      row={r}
      tied={r.tied ?? (rankCounts.get(r.rank) ?? 0) > 1}
      open={expanded === keyPrefix + r.entryId}
      onToggle={() => setExpanded((cur) => (cur === keyPrefix + r.entryId ? null : keyPrefix + r.entryId))}
      games={games}
      showTiebreakers={showTiebreakers}
    />
  );

  return (
    <div>
      {own.length > 0 && (
        <section className="mb-5 rounded-xl border border-bowl-500/40 bg-bowl-500/5 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-bowl-300">
            Your {own.length === 1 ? "entry" : "entries"}
          </p>
          <div className="flex flex-col gap-2">{own.map((r) => renderRow(r, "own-"))}</div>
        </section>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find an entry or name"
          className="min-w-0 flex-1 rounded-md border border-edge bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-bowl-500 focus:outline-none"
        />
        <span className="text-xs text-muted">
          Updated {formatTimeOnly(updatedAt)}
          {refreshFailed && <span className="text-dead"> · couldn&apos;t refresh</span>}
          {q && searchFailed && <span className="text-dead"> · search failed, showing board matches</span>}
        </span>
      </div>

      {anyLive && (
        <p className="mb-3 text-[11px] text-muted">
          <span className="font-semibold text-alive">+live</span> = points you&apos;d add if every game in
          progress ended right now. Unofficial until final.
        </p>
      )}

      <div className="mb-1 grid grid-cols-[2.5rem_1fr_auto_1.25rem] items-center gap-2 px-3 text-[10px] font-semibold uppercase tracking-wide text-muted">
        <span>Rank</span>
        <span>Entry</span>
        <span className="text-right">Pts</span>
        <span />
      </div>
      {visible.length === 0 ? (
        <p className="rounded-lg border border-edge bg-surface p-6 text-center text-sm text-muted">
          {rows.length === 0 ? "No entries yet." : searching ? "Searching…" : "No entries match that search."}
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">{visible.map((r) => renderRow(r))}</div>
      )}
    </div>
  );
}

function LeaderRow({
  row,
  tied,
  open,
  onToggle,
  games,
  showTiebreakers,
}: {
  row: BowlLeaderboardRow;
  tied: boolean;
  open: boolean;
  onToggle: () => void;
  games: BowlGame[];
  showTiebreakers: boolean;
}) {
  const live = row.livePoints - row.points;
  const medal = row.rank === 1 ? "text-gold-400" : row.rank <= 3 ? "text-bowl-300" : "text-muted";
  return (
    <div
      className={`rounded-lg border ${
        row.isOwn ? "border-bowl-500/60 bg-bowl-500/10" : "border-edge bg-surface"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="grid w-full grid-cols-[2.5rem_1fr_auto_1.25rem] items-center gap-2 px-3 py-2.5 text-left"
      >
        <span className={`font-data text-base font-bold ${medal}`}>{rankLabel(row.rank, tied)}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-ink">{row.entryName}</span>
          <span className="block truncate text-[11px] text-muted">
            {row.correct}–{row.incorrect} · Max {row.maxPoints}
            {showTiebreakers && row.tiebreaker !== null ? ` · TB ${row.tiebreaker}` : ""}
          </span>
        </span>
        <span className="text-right">
          <span className="block font-data text-xl font-bold leading-none text-ink">{row.points}</span>
          {live > 0 && <span className="block font-data text-[10px] font-semibold text-alive">+{live} live</span>}
        </span>
        <span className="text-xs text-muted">{open ? "▲" : "▼"}</span>
      </button>
      {open && <EntryPicks row={row} games={games} />}
    </div>
  );
}

function EntryPicks({ row, games }: { row: BowlLeaderboardRow; games: BowlGame[] }) {
  const [picks, setPicks] = useState<Record<string, string> | null>(null);
  // When the picks were fetched — a game that kicked off after this has no
  // pick in the map yet, so it stays in the locked list until the next fetch.
  const [fetchedAt, setFetchedAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [showUpcoming, setShowUpcoming] = useState(false);

  // Refetch on every leaderboard poll (row identity changes) so games that
  // kick off while the row is open move into the started list.
  useEffect(() => {
    let cancelled = false;
    const requestedAt = Date.now();
    getBowlEntryPicks(row.entryId)
      .then((r) => {
        if (cancelled) return;
        if (r === null) setFailed((f) => f || picks === null);
        else {
          setPicks(r);
          setFetchedAt(requestedAt);
          setFailed(false);
        }
      })
      .catch(() => !cancelled && setFailed((f) => f || picks === null));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row, attempt]);

  const withMatchup = games.filter((g) => g.home && g.away);
  // Started: kicked off before our last fetch (so the pick, if any, is in the map).
  // Most recent kickoff first — live + just-finished games are what people check.
  const started = withMatchup
    .filter((g) => fetchedAt > 0 && isLocked(g, fetchedAt))
    .sort((a, b) => b.kickoffTime.localeCompare(a.kickoffTime));
  // Everything else is locked/hidden on the leaderboard — even for your own
  // entry — soonest kickoff first. Picks are never rendered for these.
  const upcoming = withMatchup
    .filter((g) => !(fetchedAt > 0 && isLocked(g, fetchedAt)))
    .sort((a, b) => a.kickoffTime.localeCompare(b.kickoffTime));
  const shown = showAll ? started : started.slice(0, 12);

  return (
    <div className="border-t border-edge px-3 pb-3 pt-2">
      {row.entrantName && (
        <p className="mb-2 text-xs text-muted">
          Entrant: <span className="font-medium text-ink">{row.entrantName}</span>
        </p>
      )}
      {failed ? (
        <p className="text-xs text-dead">
          Couldn&apos;t load picks.{" "}
          <button type="button" className="underline" onClick={() => setAttempt((a) => a + 1)}>
            Retry
          </button>
        </p>
      ) : picks === null ? (
        <p className="text-xs text-muted">Loading picks…</p>
      ) : started.length === 0 ? (
        <p className="text-xs text-muted">No games have kicked off yet — picks show up here as each game starts.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {shown.map((g) => {
            const teamId = picks[g.id];
            const team = teamId ? (g.home?.id === teamId ? g.home : g.away) : null;
            const outcome = pickOutcome(g, teamId);
            const scored = g.homeScore !== null && g.awayScore !== null && g.status !== "scheduled";
            return (
              <li key={g.id} className="flex items-center gap-2 rounded-md bg-app px-2 py-1.5">
                <BowlLogo game={g} size={26} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] text-muted">
                    {g.bowlName} · {formatMonthDay(g.kickoffTime)}
                    {scored && g.away && g.home
                      ? ` · ${g.away.name} ${g.awayScore}–${g.homeScore} ${g.home.name}`
                      : ""}
                  </p>
                  {team ? (
                    <p className="flex items-center gap-1.5 truncate text-xs font-semibold text-ink">
                      <TeamLogo team={team} size={16} />
                      {team.name}
                      {g.isAts && teamId ? (
                        <span className="font-data text-gold-300">{spreadFor(g, teamId)}</span>
                      ) : null}
                    </p>
                  ) : (
                    <p className="text-xs italic text-muted">No pick</p>
                  )}
                </div>
                <OutcomeChip outcome={outcome} points={g.points} />
              </li>
            );
          })}
        </ul>
      )}
      {started.length > 12 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 text-xs font-semibold text-bowl-300 hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${started.length} started games`}
        </button>
      )}
      {picks !== null && !failed && upcoming.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowUpcoming((v) => !v)}
            aria-expanded={showUpcoming}
            className="flex w-full items-center justify-between rounded-md border border-dashed border-edge px-2 py-1.5 text-left text-[11px] text-muted"
          >
            <span>
              🔒 {upcoming.length} upcoming game{upcoming.length === 1 ? "" : "s"} — picks hidden until kickoff
            </span>
            <span>{showUpcoming ? "▲" : "▼"}</span>
          </button>
          {showUpcoming && (
            <ul className="mt-1 flex flex-col gap-1">
              {upcoming.map((g) => (
                <li key={g.id} className="flex items-center gap-2 rounded-md bg-app/60 px-2 py-1.5 opacity-80">
                  <BowlLogo game={g} size={22} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] text-muted">
                      {g.bowlName} · {formatMonthDay(g.kickoffTime)} {formatTimeOnly(g.kickoffTime)}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {g.away?.name} @ {g.home?.name}
                    </p>
                  </div>
                  <span className="inline-flex flex-shrink-0 items-center rounded bg-edge px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted">
                    🔒 Locked
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {row.isOwn && (
        <p className="mt-2 text-[11px] text-muted">
          Your upcoming picks are on{" "}
          <Link href={`/bowl/entries/${row.entryId}`} className="text-bowl-300 hover:underline">
            your entry page
          </Link>
          .
        </p>
      )}
    </div>
  );
}
