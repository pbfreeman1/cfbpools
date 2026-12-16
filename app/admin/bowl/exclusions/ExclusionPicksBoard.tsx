"use client";

// Admin-only picks board for entries on the email exclusion list. One row per
// entry: name + points on the left, a horizontally scrolling strip of every
// pick on the right (live games first, then upcoming by kickoff, finished
// games last, most recent first). Any pick with a set matchup is clickable and
// editable at any time — the admin bypass in validate_bowl_pick skips the
// picks_open / kickoff lock. No email is sent for these edits.
//
// Layout follows the CLAUDE.md rule for scrolling rows: the label column is a
// separate flex sibling outside the overflow-x-auto strip (no sticky cells).

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { adminSetBowlPick } from "@/app/actions/admin-bowl";
import { pickOutcome, seedFor, spreadFor, favoriteLine, type BowlGame, type PickOutcome } from "@/lib/bowl";
import { formatScheduleRow } from "@/lib/formatDate";
import { BowlLogo, RoundBadge, StatusTag, TeamLogo } from "@/app/bowl/components/BowlBits";

export type BoardEntry = {
  id: string;
  name: string;
  rownum: number | null;
  email: string | null;
  points: number;
  pending: number;
  correct: number;
  incorrect: number;
  picks: Record<string, string>;
};

type Phase = "live" | "upcoming" | "past";

function phaseOf(g: BowlGame, now: number): Phase {
  if (g.status === "final" || g.status === "cancelled") return "past";
  if (g.status === "in_progress") return "live";
  // Kicked off but the sync hasn't flipped it to in_progress yet.
  if (new Date(g.kickoffTime).getTime() <= now && g.status === "scheduled") return "live";
  return "upcoming";
}

const PHASE_RANK: Record<Phase, number> = { live: 0, upcoming: 1, past: 2 };

function etMonthDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" });
}

const OUTCOME_CELL: Record<NonNullable<PickOutcome>, string> = {
  correct: "border-alive bg-alive/15",
  incorrect: "border-dead bg-dead/15",
  push: "border-muted/60 bg-edge/60",
  leading: "border-alive/50 bg-alive/5",
  trailing: "border-dead/50 bg-dead/5",
  tied: "border-edge bg-surface-hover",
};

export default function ExclusionPicksBoard({ entries, games }: { entries: BoardEntry[]; games: BowlGame[] }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Local copy of picks so an edit shows immediately; router.refresh() then
  // brings back recomputed points from the server.
  const [picks, setPicks] = useState<Record<string, Record<string, string>>>(() =>
    Object.fromEntries(entries.map((e) => [e.id, { ...e.picks }]))
  );
  useEffect(() => {
    setPicks(Object.fromEntries(entries.map((e) => [e.id, { ...e.picks }])));
  }, [entries]);

  const ordered = useMemo(() => {
    return [...games].sort((a, b) => {
      const pa = phaseOf(a, now);
      const pb = phaseOf(b, now);
      if (pa !== pb) return PHASE_RANK[pa] - PHASE_RANK[pb];
      const ta = new Date(a.kickoffTime).getTime();
      const tb = new Date(b.kickoffTime).getTime();
      // Past games: most recently played first. Everything else: soonest first.
      return pa === "past" ? tb - ta : ta - tb;
    });
  }, [games, now]);

  const [editing, setEditing] = useState<{ entry: BoardEntry; game: BowlGame } | null>(null);

  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted">
        No entries match an active email exclusion. Add an email below and any entry with that contact or account email
        shows up here.
      </p>
    );
  }

  return (
    <>
      <p className="mb-3 text-xs text-muted">
        Tap any pick to change it — works before, during and after kickoff (admin override, no email sent). Live games
        first, then upcoming by kickoff, finished games at the end.
      </p>
      <div className="flex flex-col divide-y divide-edge rounded-lg border border-edge">
        {entries.map((e) => (
          <div key={e.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-3">
            <div className="w-full flex-shrink-0 sm:w-48">
              <Link
                href={`/admin/bowl/entries/${e.id}`}
                className="block truncate text-sm font-semibold text-ink hover:text-bowl-300"
                title={e.name}
              >
                {e.name}
              </Link>
              <p className="truncate text-[11px] text-muted" title={e.email ?? undefined}>
                Row {e.rownum ?? "—"} · {e.email ?? "no email"}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-bowl-500/15 px-1.5 py-0.5 font-data text-xs font-bold text-bowl-300">
                  {e.points} pts
                </span>
                {e.pending > 0 && (
                  <span className="rounded bg-alive/10 px-1.5 py-0.5 font-data text-xs font-semibold italic text-alive/90">
                    +{e.pending} pending
                  </span>
                )}
                <span className="font-data text-[11px] text-muted">
                  {e.correct}-{e.incorrect}
                </span>
              </div>
            </div>
            <div className="min-w-0 flex-1 overflow-x-auto pb-1">
              <div className="flex gap-1.5">
                {ordered.map((g) => (
                  <PickCell
                    key={g.id}
                    game={g}
                    teamId={picks[e.id]?.[g.id]}
                    onClick={g.home && g.away ? () => setEditing({ entry: e, game: g }) : undefined}
                  />
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {editing && (
        <EditPickModal
          entry={editing.entry}
          game={editing.game}
          currentTeamId={picks[editing.entry.id]?.[editing.game.id]}
          now={now}
          onClose={() => setEditing(null)}
          onSaved={(teamId) => {
            const { entry, game } = editing;
            setPicks((prev) => ({ ...prev, [entry.id]: { ...prev[entry.id], [game.id]: teamId } }));
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

function PickCell({ game, teamId, onClick }: { game: BowlGame; teamId: string | undefined; onClick?: () => void }) {
  const team = teamId ? (game.home?.id === teamId ? game.home : game.away?.id === teamId ? game.away : null) : null;
  const outcome = pickOutcome(game, teamId);
  const hasScore = game.homeScore !== null && game.awayScore !== null;
  const live = game.status === "in_progress";
  const tbd = !game.home || !game.away;

  let cls = "border-edge bg-app";
  if (outcome) cls = OUTCOME_CELL[outcome];
  else if (!teamId && !tbd) cls = "border-dashed border-muted/50 bg-app";

  // Score from the picked team's side ("24-17" = picked team has 24).
  const footer = hasScore
    ? team && team.id === game.home?.id
      ? `${game.homeScore}-${game.awayScore}`
      : `${game.awayScore}-${game.homeScore}`
    : game.isAts && team
      ? spreadFor(game, team.id) ?? etMonthDay(game.kickoffTime)
      : etMonthDay(game.kickoffTime);

  const title = [
    game.bowlName,
    game.away && game.home ? `${game.away.name} @ ${game.home.name}` : "Matchup TBD",
    formatScheduleRow(game.kickoffTime),
    team ? `Pick: ${team.name}${game.isAts ? ` ${spreadFor(game, team.id) ?? ""}` : ""}` : tbd ? "" : "No pick",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      title={title}
      className={`flex w-[74px] flex-shrink-0 flex-col items-center gap-1 rounded-lg border px-1 py-1.5 text-center transition ${cls} ${
        onClick ? "hover:ring-2 hover:ring-bowl-500/60 focus:outline-none focus:ring-2 focus:ring-bowl-500" : "cursor-default opacity-50"
      }`}
    >
      <div className="flex w-full items-center justify-between gap-0.5">
        <BowlLogo game={game} size={18} />
        <span
          className={`truncate text-[9px] font-bold uppercase ${
            live ? "text-dead" : game.round !== "bowl" ? "text-gold-300" : "text-muted"
          }`}
        >
          {live ? "Live" : game.status === "final" ? "Final" : game.round !== "bowl" ? game.roundShort : etMonthDay(game.kickoffTime)}
        </span>
      </div>
      {team ? (
        <TeamLogo team={team} size={28} />
      ) : (
        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-dashed border-muted/60 text-[10px] font-bold text-muted">
          {tbd ? "TBD" : "—"}
        </span>
      )}
      <span className="w-full truncate text-[10px] font-semibold leading-tight text-ink">
        {team ? team.name : tbd ? "Matchup TBD" : "No pick"}
      </span>
      <span className="w-full truncate font-data text-[9px] leading-tight text-muted">{footer}</span>
    </button>
  );
}

function EditPickModal({
  entry,
  game,
  currentTeamId,
  now,
  onClose,
  onSaved,
}: {
  entry: BoardEntry;
  game: BowlGame;
  currentTeamId: string | undefined;
  now: number;
  onClose: () => void;
  onSaved: (teamId: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [savingTeam, setSavingTeam] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const started = new Date(game.kickoffTime).getTime() <= now;
  const hasScore = game.homeScore !== null && game.awayScore !== null;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !pending) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pending]);

  const choose = (teamId: string) => {
    if (teamId === currentTeamId) {
      onClose();
      return;
    }
    setError(null);
    setSavingTeam(teamId);
    startTransition(async () => {
      const res = await adminSetBowlPick({ entryId: entry.id, gameId: game.id, teamId });
      if (res.ok) onSaved(teamId);
      else {
        setError(res.error);
        setSavingTeam(null);
      }
    });
  };

  const sides = [game.away, game.home].filter((t): t is NonNullable<typeof t> => Boolean(t));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center"
      onClick={() => !pending && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-t-2xl border border-edge bg-surface p-4 shadow-xl sm:rounded-2xl"
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="mb-3 flex items-start gap-3">
          <BowlLogo game={game} size={40} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-lg font-semibold uppercase tracking-wide text-ink">{game.bowlName}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
              <RoundBadge game={game} />
              <StatusTag game={game} />
              <span>{formatScheduleRow(game.kickoffTime)}</span>
            </div>
            {game.isAts && favoriteLine(game) && <p className="mt-0.5 font-data text-[11px] text-muted">Line: {favoriteLine(game)}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            aria-label="Close"
            className="rounded p-1 text-xl leading-none text-muted hover:text-ink"
          >
            ×
          </button>
        </div>

        <p className="mb-2 text-xs text-muted">
          Editing <span className="font-semibold text-ink">{entry.name}</span>
          {started && <span className="ml-1 text-gold-300">· game has started — admin override</span>}
        </p>

        <div className="flex flex-col gap-2">
          {sides.map((t) => {
            const isCurrent = t.id === currentTeamId;
            const outcome = isCurrent ? pickOutcome(game, t.id) : null;
            const seed = seedFor(game, t.id);
            const score = hasScore ? (t.id === game.home?.id ? game.homeScore : game.awayScore) : null;
            return (
              <button
                key={t.id}
                type="button"
                disabled={pending}
                onClick={() => choose(t.id)}
                className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition disabled:opacity-60 ${
                  isCurrent ? "border-bowl-500 bg-bowl-500/15" : "border-edge bg-app hover:bg-surface-hover"
                }`}
              >
                <TeamLogo team={t} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">
                    {seed ? <span className="mr-1 text-[11px] text-muted">#{seed}</span> : null}
                    {t.fullName || t.name}
                  </p>
                  <p className="text-[11px] text-muted">
                    {t.id === game.home?.id ? "Home" : "Away"}
                    {game.isAts && spreadFor(game, t.id) ? ` · ${spreadFor(game, t.id)}` : ""}
                  </p>
                </div>
                {score !== null && <span className="font-data text-base font-bold text-ink">{score}</span>}
                {savingTeam === t.id ? (
                  <span className="text-[11px] font-semibold text-bowl-300">Saving…</span>
                ) : isCurrent ? (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      outcome === "correct"
                        ? "bg-alive/15 text-alive"
                        : outcome === "incorrect"
                          ? "bg-dead/15 text-dead"
                          : "bg-bowl-500/20 text-bowl-300"
                    }`}
                  >
                    {outcome === "correct" ? "✓ Picked" : outcome === "incorrect" ? "✗ Picked" : "Picked"}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {error && <p className="mt-3 rounded-md bg-dead/10 px-3 py-2 text-xs text-dead">{error}</p>}
      </div>
    </div>
  );
}
