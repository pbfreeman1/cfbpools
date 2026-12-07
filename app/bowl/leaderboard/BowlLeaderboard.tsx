"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getBowlEntryPicks, getBowlLeaderboard } from "@/app/actions/bowl";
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
  const visible = q
    ? rows.filter(
        (r) => r.entryName.toLowerCase().includes(q) || (r.entrantName ?? "").toLowerCase().includes(q)
      )
    : rows;
  const anyLive = rows.some((r) => r.livePoints > r.points);

  const renderRow = (r: BowlLeaderboardRow, keyPrefix = "") => (
    <LeaderRow
      key={keyPrefix + r.entryId}
      row={r}
      tied={(rankCounts.get(r.rank) ?? 0) > 1}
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
          {rows.length === 0 ? "No entries yet." : "No entries match that search."}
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
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    getBowlEntryPicks(row.entryId)
      .then((r) => {
        if (cancelled) return;
        if (r === null) setFailed(true);
        else setPicks(r);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [row.entryId, attempt]);

  const now = Date.now();
  const visibleGames = games.filter((g) => picks?.[g.id]);
  const hiddenCount = row.isOwn
    ? 0
    : games.filter((g) => !isLocked(g, now) && g.home && g.away).length;
  // Most recent first: live + just-finished games are what people check.
  const ordered = [...visibleGames].sort((a, b) =>
    row.isOwn ? a.kickoffTime.localeCompare(b.kickoffTime) : b.kickoffTime.localeCompare(a.kickoffTime)
  );
  const shown = showAll ? ordered : ordered.slice(0, 12);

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
      ) : ordered.length === 0 ? (
        <p className="text-xs text-muted">
          {row.isOwn ? "No picks yet." : "Picks show up here as each game kicks off."}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {shown.map((g) => {
            const teamId = picks[g.id];
            const team = g.home?.id === teamId ? g.home : g.away;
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
                  <p className="flex items-center gap-1.5 truncate text-xs font-semibold text-ink">
                    <TeamLogo team={team ?? null} size={16} />
                    {team?.name ?? "—"}
                    {g.isAts && teamId ? (
                      <span className="font-data text-gold-300">{spreadFor(g, teamId)}</span>
                    ) : null}
                  </p>
                </div>
                <OutcomeChip outcome={outcome} points={g.points} />
              </li>
            );
          })}
        </ul>
      )}
      {ordered.length > 12 && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 text-xs font-semibold text-bowl-300 hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${ordered.length} picks`}
        </button>
      )}
      {hiddenCount > 0 && (
        <p className="mt-2 text-[11px] text-muted">
          🔒 {hiddenCount} pick{hiddenCount === 1 ? "" : "s"} hidden until kickoff
        </p>
      )}
    </div>
  );
}
