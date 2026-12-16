// SEC Bowl Eliminator showcase on /survivor: pot + field status, the current
// slate with a lock countdown, the viewer's own entries, and the field's
// selections (revealed at each slate's first kickoff by the board RPC).
import Link from "next/link";
import CountdownTimer from "@/app/components/CountdownTimer";
import { formatDeadline } from "@/lib/formatDate";
import { usd } from "@/lib/survivorTiebreaker";
import {
  computeOutcome,
  entryStatus,
  pickDistribution,
  reasonLabel,
  slateFirstKickoff,
  slateKickedOff,
  slateLockTime,
  slateLocked,
  slateState,
  type BoardEntry,
  type ElimSlate,
  type ElimTeam,
} from "@/lib/survivorEliminator";
import { StandingsGrid, TeamChip } from "@/app/survivor/eliminator/ElimComponents";

const STATE_LABEL = {
  upcoming: "Not open yet",
  open: "Open for picks",
  in_progress: "In progress",
  final: "Final",
} as const;

export default function EliminatorHomeSection({
  slates,
  board,
  teams,
  prize,
  guaranteed,
  now,
}: {
  slates: ElimSlate[];
  board: BoardEntry[];
  teams: Map<string, ElimTeam>;
  prize: number;
  guaranteed: number;
  now: number;
}) {
  const outcome = computeOutcome(slates, board);
  const alive = board.filter((e) => e.eliminatedSlate === null).length;
  const current = slates.find((s) => slateState(s, now) !== "final") ?? slates[slates.length - 1] ?? null;
  const currentState = current ? slateState(current, now) : null;
  const lock = current ? slateLockTime(current) : null;
  const revealed = [...slates].reverse().find((s) => slateKickedOff(s, now)) ?? null;
  const nextReveal = slates.find((s) => !slateKickedOff(s, now)) ?? null;
  const mine = board.filter((e) => e.isOwn);
  const winnerNames = board.filter((e) => outcome.winnerIds.has(e.entryId)).map((e) => e.entryName);

  // Entries still in the current slate, and how many have all their picks in.
  const entering = current
    ? board.filter((e) => e.eliminatedSlate === null || e.eliminatedSlate >= current.number)
    : [];
  const pickedIn = current
    ? entering.filter((e) => (e.cells.get(current.number)?.pickCount ?? 0) >= current.picksRequired).length
    : 0;

  const dist = revealed ? pickDistribution(board, revealed.number) : [];
  const distTotal = dist.reduce((n, d) => n + d.count, 0);

  const stat = "rounded-md border border-edge bg-app/40 px-3 py-2 text-center";

  return (
    <section className="mb-8 overflow-hidden rounded-xl border-2 border-gold-500 bg-gradient-to-br from-gold-500/20 via-surface to-surface shadow-lg shadow-gold-500/10">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gold-500/40 px-4 py-4 sm:px-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-400">
            Survivor tiebreaker &middot; bowl season
          </p>
          <h2 className="mt-0.5 font-display text-2xl font-bold uppercase tracking-wide text-ink sm:text-3xl">
            🏆 SEC Bowl Eliminator
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted">
            The {board.length} entries that survived the regular season pick SEC teams to win their bowl and CFP games,
            one slate at a time. Lose or miss a pick and you&apos;re out. Everyone left after the last slate splits the
            prize.
          </p>
        </div>
        <Link
          href="/survivor/eliminator"
          className="w-full rounded-md bg-gold-500 px-4 py-2.5 text-center text-sm font-semibold text-app transition hover:bg-gold-600 sm:w-auto"
        >
          Full board &rarr;
        </Link>
      </div>

      <div className="px-4 py-4 sm:px-5">
        {outcome.finished && (
          <div className="mb-4 rounded-md border border-gold-500 bg-gold-500/10 px-4 py-3">
            <p className="text-sm font-semibold text-gold-400">
              The Eliminator is over{outcome.endedSlate ? ` after Slate ${outcome.endedSlate}` : ""}.
            </p>
            <p className="mt-1 text-sm text-ink">
              {winnerNames.length === 1 ? "Winner" : `${winnerNames.length} winners split the prize`}:{" "}
              {winnerNames.join(", ")}
              {winnerNames.length > 0 && prize > 0 && (
                <>
                  {" "}
                  &middot; {usd(prize / winnerNames.length, true)}
                  {winnerNames.length > 1 ? " each" : ""}
                </>
              )}
            </p>
          </div>
        )}

        {/* Key numbers */}
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className={stat}>
            <p className="font-data text-xl font-bold sm:text-2xl text-alive">
              {alive}
              <span className="text-base text-muted">/{board.length}</span>
            </p>
            <p className="text-xs text-muted">Still alive</p>
          </div>
          <div className={stat}>
            <p className="font-data text-xl font-bold sm:text-2xl text-gold-400">{usd(prize)}</p>
            <p className="text-xs text-muted">Playing for</p>
          </div>
          <div className={stat}>
            <p className="font-data text-xl font-bold sm:text-2xl text-ink">{usd(guaranteed)}</p>
            <p className="text-xs text-muted">Guaranteed per entry</p>
          </div>
          <div className={stat}>
            <p className="font-data text-xl font-bold sm:text-2xl text-ink">
              {current ? `${current.number}` : "—"}
              <span className="text-base text-muted">/{slates.length}</span>
            </p>
            <p className="text-xs text-muted">Current slate</p>
            <p className="text-[11px] font-semibold text-gold-400">
              {currentState ? STATE_LABEL[currentState] : "Slates TBA"}
            </p>
          </div>
        </div>

        {/* Current slate + countdown */}
        {current && (
          <div className="mb-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
            <div className="text-sm">
              <p className="font-semibold text-ink">
                {current.label} &middot; pick {current.picksRequired}{" "}
                {current.picksRequired === 1 ? "team" : "teams (both must win)"}
              </p>
              <p className="text-xs text-muted">
                {pickedIn} of {entering.length} entries have their picks in
                {lock && !slateLocked(current, now) && <> &middot; all picks lock {formatDeadline(lock)}</>}
              </p>
            </div>
            {lock && !slateLocked(current, now) && currentState === "open" && (
              <CountdownTimer target={lock} label={`Slate ${current.number} picks lock in`} />
            )}
          </div>
        )}

        {/* The viewer's own entries */}
        {mine.length > 0 && (
          <div className="mb-4 rounded-md border border-edge bg-surface px-4 py-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Your entries</p>
            <ul className="flex flex-col gap-2">
              {mine.map((e) => {
                const st = entryStatus(e, outcome);
                const cell = current ? e.cells.get(current.number) : undefined;
                const needs =
                  st === "alive" && currentState === "open" && !!current && (cell?.pickCount ?? 0) < current.picksRequired;
                return (
                  <li key={e.entryId} className="flex flex-col gap-1 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">{e.entryName}</span>
                      <span
                        className={`text-xs font-semibold ${
                          st === "winner" ? "text-gold-400" : st === "alive" ? "text-alive" : "text-dead"
                        }`}
                      >
                        {st === "winner" ? "Winner" : st === "alive" ? "Alive" : reasonLabel(e.reason, e.eliminatedSlate)}
                      </span>
                      {st === "alive" && current && (cell?.teamIds.length ?? 0) > 0 && (
                        <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                          S{current.number}:
                          {cell!.teamIds.map((t) => (
                            <TeamChip key={t} team={teams.get(t)} />
                          ))}
                        </span>
                      )}
                    </span>
                    {needs ? (
                      <Link href="/survivor/eliminator" className="text-sm font-semibold text-gold-400 hover:underline">
                        {(cell?.pickCount ?? 0) === 0 ? "Make your pick" : "Finish your picks"} &rarr;
                      </Link>
                    ) : st === "alive" && currentState === "open" ? (
                      <Link href="/survivor/eliminator" className="text-xs text-gold-400 hover:underline">
                        Change pick
                      </Link>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Field selections */}
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            {revealed ? `${revealed.label} selections` : "Current selections"}
          </p>
          {revealed && dist.length > 0 ? (
            <ul className="mb-3 flex flex-col gap-1.5">
              {dist.map((d) => {
                const pct = distTotal ? Math.round((d.count / distTotal) * 100) : 0;
                return (
                  <li key={d.teamId} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-2 text-sm">
                    <span className="truncate text-ink">
                      <TeamChip team={teams.get(d.teamId)} />
                    </span>
                    <span className="h-2 overflow-hidden rounded-full bg-edge">
                      <span className="block h-full rounded-full bg-gold-500" style={{ width: `${pct}%` }} />
                    </span>
                    <span className="font-data text-xs text-muted">
                      {d.count} &middot; {pct}%
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-muted">
              {nextReveal && slateFirstKickoff(nextReveal)
                ? `Picks are revealed when ${nextReveal.label} kicks off (${formatDeadline(slateFirstKickoff(nextReveal)!)}). Until then, ✓ means an entry's picks are in.`
                : "Picks are revealed when each slate kicks off."}
            </p>
          )}
          {board.length > 0 && <StandingsGrid board={board} slates={slates} teams={teams} outcome={outcome} />}
        </div>
      </div>
    </section>
  );
}
