import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { formatDeadline, formatScheduleRow } from "@/lib/formatDate";
import { saveEliminatorPick } from "@/app/actions/survivor-eliminator";
import { usd } from "@/lib/survivorTiebreaker";
import {
  computeOutcome,
  elimPot,
  eliminatorRules,
  entryStatus,
  reasonLabel,
  slateLockTime,
  slateLocked,
  slateOptions,
  slateState,
  type BoardEntry,
  type ElimOutcome,
  type ElimSlate,
  type ElimTeam,
  type TiebreakerGame,
} from "@/lib/survivorEliminator";
import {
  loadBoard,
  loadElimSettings,
  loadSlates,
  loadTiebreakerGame,
  teamIndex,
} from "@/lib/survivorEliminatorData";

export const dynamic = "force-dynamic";

const STATE_LABEL = {
  upcoming: "Not open yet",
  open: "Open",
  in_progress: "Locked",
  final: "Final",
} as const;

function TeamChip({ team }: { team: ElimTeam | undefined }) {
  if (!team) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      {team.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.logoUrl} alt="" className="h-5 w-5 object-contain" />
      )}
      <span>{team.name}</span>
    </span>
  );
}

export default async function SurvivorEliminatorPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const settings = await loadElimSettings(supabase);
  const [slates, board, tbGame, { data: stats }] = await Promise.all([
    loadSlates(supabase, settings.season),
    loadBoard(supabase, settings.season),
    loadTiebreakerGame(supabase, settings.tiebreakerGameId),
    supabase.from("survivor_pool_stats").select("total_entries").single(),
  ]);

  const now = Date.now();
  const teams = teamIndex(slates);
  const outcome = computeOutcome(slates, board, tbGame);
  const figures = elimPot(stats?.total_entries ?? 0, board.length, settings.guaranteedAmount);
  const aliveCount = board.filter((e) => e.eliminatedSlate === null).length;
  const mine = board.filter((e) => e.isOwn);
  const firstSlate = slates[0];
  const tbOpen = !!tbGame && !!firstSlate && !slateLocked(firstSlate, now);
  const rules = eliminatorRules({ slates, noTeamReuse: settings.noTeamReuse, tiebreakerLabel: tbGame?.label ?? null });

  const card = "mb-6 rounded-lg border border-edge bg-surface p-4";

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-12 sm:max-w-xl md:max-w-3xl">
      <Link href="/survivor" className="mb-4 inline-block text-sm text-gold-400 hover:underline">
        &larr; Back to pool home
      </Link>
      <h1 className="mb-1 font-display text-3xl font-bold uppercase tracking-wide text-gold-400">
        SEC Bowl Eliminator
      </h1>
      <p className="mb-6 text-sm text-muted">
        The Survivor Pool tiebreaker. {aliveCount} of {board.length} entries still alive
        {figures.prize > 0 && (
          <>
            {" "}
            &middot; playing for <span className="font-semibold text-ink">{usd(figures.prize, true)}</span>
          </>
        )}
        .
      </p>

      {params.error && (
        <p className="mb-4 rounded-md bg-dead/10 px-3 py-2 text-sm text-dead">{params.error}</p>
      )}
      {params.saved && (
        <p className="mb-4 rounded-md bg-alive/10 px-3 py-2 text-sm text-alive">{params.saved}</p>
      )}

      <OutcomeBanner outcome={outcome} board={board} prize={figures.prize} tbGame={tbGame} />

      {/* My entries: pick forms */}
      {mine.length === 0 ? (
        <div className={card}>
          <p className="text-sm text-muted">
            Only entries still alive after the SEC Championship play the Bowl Eliminator. You can
            follow along below.
          </p>
        </div>
      ) : (
        mine.map((entry) => (
          <MyEntryCard
            key={entry.entryId}
            entry={entry}
            slates={slates}
            teams={teams}
            status={entryStatus(entry, outcome)}
            noTeamReuse={settings.noTeamReuse}
            tbGame={tbOpen ? tbGame : null}
            firstSlateId={firstSlate?.id ?? null}
            now={now}
          />
        ))
      )}

      {/* Standings */}
      <section className={card}>
        <h2 className="mb-3 font-display text-lg font-bold uppercase tracking-wide text-ink">
          Standings
        </h2>
        {board.length === 0 ? (
          <p className="text-sm text-muted">The field hasn&apos;t been set yet.</p>
        ) : (
          <StandingsGrid board={board} slates={slates} teams={teams} outcome={outcome} showTb={!!tbGame} />
        )}
        <p className="mt-3 text-xs text-muted">
          Picks and tiebreaker guesses stay hidden until the slate locks. &ldquo;✓&rdquo; means picks are in.
        </p>
      </section>

      {/* Slates + games */}
      <section className={card}>
        <h2 className="mb-3 font-display text-lg font-bold uppercase tracking-wide text-ink">Slates</h2>
        {slates.length === 0 && <p className="text-sm text-muted">Slates haven&apos;t been posted yet.</p>}
        {slates.map((s) => {
          const lock = slateLockTime(s);
          return (
            <div key={s.id} className="mb-4 last:mb-0">
              <p className="mb-1 flex items-baseline justify-between gap-2">
                <span className="font-semibold text-ink">
                  {s.label}{" "}
                  <span className="text-xs font-normal text-muted">
                    · pick {s.picksRequired} {s.picksRequired === 1 ? "team" : "teams"}
                  </span>
                </span>
                <span className="text-xs text-muted">
                  {STATE_LABEL[slateState(s, now)]}
                  {lock && !slateLocked(s, now) && <> · locks {formatDeadline(lock)}</>}
                </span>
              </p>
              <ul className="text-sm text-muted">
                {slateOptions(s).map((o) => (
                  <li key={`${o.game.id}:${o.team.id}`} className="flex flex-wrap items-center gap-x-2 py-0.5">
                    <TeamChip team={o.team} />
                    <span>
                      {o.isHome ? "vs" : "@"} {o.opponent?.name ?? "TBD"} &middot; {o.game.bowlName} &middot;{" "}
                      {formatScheduleRow(o.game.kickoffTime)}
                    </span>
                    {o.game.status === "final" && o.game.homeScore !== null && (
                      <span className="text-xs text-ink">
                        Final {o.game.awayScore}–{o.game.homeScore}
                      </span>
                    )}
                  </li>
                ))}
                {s.games.some((g) => !g.home || !g.away) && (
                  <li className="py-0.5 text-xs">More teams will be added once CFP matchups are set.</li>
                )}
              </ul>
            </div>
          );
        })}
      </section>

      {/* Rules */}
      <section className={card}>
        <h2 className="mb-2 font-display text-lg font-bold uppercase tracking-wide text-ink">How it works</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          {rules.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      </section>
    </main>
  );
}

function OutcomeBanner({
  outcome,
  board,
  prize,
  tbGame,
}: {
  outcome: ElimOutcome;
  board: BoardEntry[];
  prize: number;
  tbGame: TiebreakerGame | null;
}) {
  const names = (ids: Set<string>) =>
    board
      .filter((e) => ids.has(e.entryId))
      .map((e) => e.entryName)
      .join(", ");
  if (outcome.awaitingTiebreaker) {
    return (
      <div className="mb-6 rounded-md border border-gold-500 bg-gold-500/10 px-4 py-3">
        <p className="text-sm font-semibold text-gold-400">
          {outcome.finalistIds.size} finalists — the tiebreaker decides it
        </p>
        <p className="mt-1 text-sm text-ink">
          {names(outcome.finalistIds)}. Closest guess to the total points in {tbGame?.label} wins.
        </p>
      </div>
    );
  }
  if (!outcome.finished) return null;
  const n = outcome.winnerIds.size;
  return (
    <div className="mb-6 rounded-md border border-gold-500 bg-gold-500/10 px-4 py-3">
      <p className="text-sm font-semibold text-gold-400">
        The Eliminator is over{outcome.endedSlate ? ` after Slate ${outcome.endedSlate}` : ""}.
      </p>
      <p className="mt-1 text-sm text-ink">
        {n === 1 ? "Winner" : `${n} winners split the prize`}: {names(outcome.winnerIds)}
        {n > 0 && prize > 0 && <> &middot; {usd(prize / n, true)}{n > 1 ? " each" : ""}</>}
        {outcome.finalistIds.size > n && tbGame?.total !== null && tbGame && (
          <> &middot; tiebreaker total: {tbGame.total}</>
        )}
      </p>
    </div>
  );
}

function MyEntryCard({
  entry,
  slates,
  teams,
  status,
  noTeamReuse,
  tbGame,
  firstSlateId,
  now,
}: {
  entry: BoardEntry;
  slates: ElimSlate[];
  teams: Map<string, ElimTeam>;
  status: "alive" | "eliminated" | "winner";
  noTeamReuse: boolean;
  tbGame: TiebreakerGame | null; // only when the tiebreaker is still editable
  firstSlateId: string | null;
  now: number;
}) {
  const badge = status === "winner" ? "text-gold-400" : status === "alive" ? "text-alive" : "text-dead";
  const badgeText =
    status === "winner" ? "Winner" : status === "alive" ? "Alive" : reasonLabel(entry.reason, entry.eliminatedSlate);

  const pickable = slates.filter(
    (s) => slateState(s, now) === "open" && (entry.eliminatedSlate === null || entry.eliminatedSlate >= s.number)
  );
  const optionCls =
    "flex cursor-pointer items-center gap-3 rounded-md border border-edge px-3 py-2.5 text-sm text-ink transition hover:bg-surface-hover has-[:checked]:border-gold-500 has-[:checked]:bg-gold-500/10 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50";

  return (
    <section className="mb-6 rounded-lg border border-edge bg-surface p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold text-ink">{entry.entryName}</h2>
        <span className={`text-xs font-semibold ${badge}`}>{badgeText}</span>
      </div>

      {/* Pick history */}
      <div className="mb-3 flex flex-wrap gap-2">
        {slates.map((s) => {
          const c = entry.cells.get(s.number);
          const ids = c?.teamIds ?? [];
          const color = c?.results.includes("loss")
            ? "border-dead/60"
            : c && c.results.length >= s.picksRequired && c.results.every((r) => r === "win")
              ? "border-alive/60"
              : "border-edge";
          return (
            <div key={s.id} className={`flex items-center gap-2 rounded-md border ${color} px-2 py-1 text-xs`}>
              <span className="text-muted">S{s.number}</span>
              {ids.length ? ids.map((t) => <TeamChip key={t} team={teams.get(t)} />) : <span className="text-muted">—</span>}
            </div>
          );
        })}
        {entry.tiebreaker !== null && (
          <div className="rounded-md border border-edge px-2 py-1 text-xs text-muted">
            TB <span className="text-ink">{entry.tiebreaker}</span>
          </div>
        )}
      </div>

      {status === "alive" && pickable.length === 0 && (
        <p className="text-sm text-muted">
          No slate is open for picks right now. You&apos;ll get an email when the next one opens.
        </p>
      )}

      {status === "alive" &&
        pickable.map((s) => {
          const current = entry.cells.get(s.number);
          const chosen = new Set(
            (current?.teamIds ?? []).map((t, i) => `${current?.gameIds[i]}:${t}`)
          );
          const usedElsewhere = new Set(
            slates
              .filter((o) => o.id !== s.id)
              .flatMap((o) => entry.cells.get(o.number)?.teamIds ?? [])
          );
          const lock = slateLockTime(s);
          const multi = s.picksRequired > 1;
          const askTb = !!tbGame && s.id === firstSlateId;
          return (
            <form key={s.id} action={saveEliminatorPick} className="mb-4 last:mb-0">
              <input type="hidden" name="entryId" value={entry.entryId} />
              <input type="hidden" name="slateId" value={s.id} />
              <input type="hidden" name="required" value={s.picksRequired} />
              <p className="mb-1 text-sm font-semibold text-ink">
                {s.label} — pick {s.picksRequired} {multi ? "teams (both must win)" : "team"}
              </p>
              {lock && (
                <p className="mb-2 text-xs text-muted">
                  All picks lock {formatDeadline(lock)} (first kickoff of the slate).
                </p>
              )}
              <fieldset className="mb-3 flex flex-col gap-2">
                {slateOptions(s).map((o) => {
                  const value = `${o.game.id}:${o.team.id}`;
                  const reused = noTeamReuse && usedElsewhere.has(o.team.id);
                  return (
                    <label key={value} className={optionCls}>
                      <input
                        type={multi ? "checkbox" : "radio"}
                        name="choice"
                        value={value}
                        defaultChecked={chosen.has(value)}
                        disabled={reused}
                        className="accent-gold-500"
                      />
                      <TeamChip team={o.team} />
                      <span className="text-xs text-muted">
                        {o.isHome ? "vs" : "@"} {o.opponent?.name ?? "TBD"} &middot; {o.game.bowlName} &middot;{" "}
                        {formatScheduleRow(o.game.kickoffTime)}
                        {reused && " · already used"}
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              {askTb && tbGame && (
                <label className="mb-3 flex flex-col gap-1 text-sm text-ink">
                  Tiebreaker: total points in {tbGame.label}
                  <input
                    type="number"
                    name="tiebreaker"
                    min={0}
                    max={250}
                    step={1}
                    required
                    defaultValue={entry.tiebreaker ?? ""}
                    className="w-32 rounded-md border border-edge bg-app px-3 py-2 text-sm text-ink"
                  />
                </label>
              )}
              <button
                type="submit"
                className="rounded-md bg-gold-500 px-4 py-2 text-sm font-semibold text-app transition hover:bg-gold-600"
              >
                {chosen.size ? "Update picks" : multi ? "Save picks" : "Save pick"}
              </button>
              {chosen.size < s.picksRequired && (
                <span className="ml-3 text-xs font-medium text-gold-400">
                  {chosen.size === 0 ? "No pick yet" : `${chosen.size} of ${s.picksRequired} picked`}
                </span>
              )}
            </form>
          );
        })}
    </section>
  );
}

function StandingsGrid({
  board,
  slates,
  teams,
  outcome,
  showTb,
}: {
  board: BoardEntry[];
  slates: ElimSlate[];
  teams: Map<string, ElimTeam>;
  outcome: ElimOutcome;
  showTb: boolean;
}) {
  const order = (e: BoardEntry) =>
    outcome.winnerIds.has(e.entryId) ? 0 : e.eliminatedSlate === null ? 1 : 2 + (100 - e.eliminatedSlate);
  const rows = [...board].sort((a, b) => order(a) - order(b) || a.entryName.localeCompare(b.entryName));
  const cols = `minmax(0,1fr) ${slates.map((s) => (s.picksRequired > 1 ? "minmax(80px,140px)" : "minmax(56px,96px)")).join(" ")}${
    showTb ? " 40px" : ""
  }`;

  return (
    <div className="text-sm">
      <div
        className="grid gap-2 border-b border-edge pb-1 text-xs font-semibold uppercase tracking-wide text-muted"
        style={{ gridTemplateColumns: cols }}
      >
        <span>Entry</span>
        {slates.map((s) => (
          <span key={s.id} className="text-center">
            S{s.number}
          </span>
        ))}
        {showTb && <span className="text-center">TB</span>}
      </div>
      {rows.map((e) => {
        const st = entryStatus(e, outcome);
        return (
          <div
            key={e.entryId}
            className={`grid items-center gap-2 border-b border-edge py-1.5 last:border-b-0 ${e.isOwn ? "bg-gold-500/5" : ""}`}
            style={{ gridTemplateColumns: cols }}
          >
            <span className="min-w-0">
              <span className={`block truncate ${st === "eliminated" ? "text-muted line-through" : "text-ink"}`}>
                {st === "winner" && "🏆 "}
                {e.entryName}
              </span>
              <span className="block truncate text-xs text-muted">
                {e.owner}
                {st === "eliminated" && ` · ${reasonLabel(e.reason, e.eliminatedSlate)}`}
              </span>
            </span>
            {slates.map((s) => {
              const c = e.cells.get(s.number);
              const out = e.eliminatedSlate !== null && e.eliminatedSlate < s.number;
              let body: ReactNode = <span className="text-muted">—</span>;
              if (out) body = <span> </span>;
              else if (c && c.teamIds.length)
                body = (
                  <span className="flex flex-col items-center gap-0.5">
                    {c.teamIds.map((t, i) => (
                      <span
                        key={t}
                        className={c.results[i] === "win" ? "text-alive" : c.results[i] === "loss" ? "text-dead" : ""}
                      >
                        <TeamChip team={teams.get(t)} />
                      </span>
                    ))}
                  </span>
                );
              else if (c && c.pickCount >= c.picksRequired) body = <span className="text-alive">✓</span>;
              else if (c && c.pickCount > 0) body = <span className="text-xs text-gold-400">{c.pickCount}/{c.picksRequired}</span>;
              else if (e.eliminatedSlate === s.number && e.reason === "missed")
                body = <span className="text-xs text-dead">Missed</span>;
              const tint = c?.results.includes("loss")
                ? "bg-dead/10"
                : c && c.results.length >= c.picksRequired && c.results.every((r) => r === "win")
                  ? "bg-alive/10"
                  : "";
              return (
                <span key={s.id} className={`flex justify-center rounded px-1 py-1 text-xs ${tint}`}>
                  {body}
                </span>
              );
            })}
            {showTb && (
              <span className="text-center text-xs text-muted">
                {e.tiebreaker ?? (e.hasTiebreaker ? "✓" : "—")}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
