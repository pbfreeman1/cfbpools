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
  slatePlaceholders,
  slateState,
  type BoardEntry,
  type ElimOutcome,
  type ElimSlate,
  type ElimTeam,
} from "@/lib/survivorEliminator";
import { loadBoard, loadElimSettings, loadSlates, teamIndex } from "@/lib/survivorEliminatorData";
import { PlaceholderGames, StandingsGrid, TeamChip } from "@/app/survivor/eliminator/ElimComponents";

export const dynamic = "force-dynamic";

const STATE_LABEL = {
  upcoming: "Not open yet",
  open: "Open",
  in_progress: "Locked",
  final: "Final",
} as const;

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
  const [slates, board, { data: stats }] = await Promise.all([
    loadSlates(supabase, settings.season),
    loadBoard(supabase, settings.season),
    supabase.from("survivor_pool_stats").select("total_entries").single(),
  ]);

  const now = Date.now();
  const teams = teamIndex(slates);
  const outcome = computeOutcome(slates, board);
  const figures = elimPot(stats?.total_entries ?? 0, board.length, settings.guaranteedAmount);
  const aliveCount = board.filter((e) => e.eliminatedSlate === null).length;
  const mine = board.filter((e) => e.isOwn);
  const rules = eliminatorRules({ slates, noTeamReuse: settings.noTeamReuse });

  const card = "mb-6 rounded-lg border border-edge bg-surface p-4";

  return (
    <main className="mx-auto min-h-screen max-w-sm px-4 py-10 sm:max-w-xl sm:px-6 sm:py-12 md:max-w-3xl">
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

      <OutcomeBanner outcome={outcome} board={board} prize={figures.prize} />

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
          <StandingsGrid board={board} slates={slates} teams={teams} outcome={outcome} />
        )}
        <p className="mt-3 text-xs text-muted">
          Everyone else&apos;s picks stay hidden until the slate&apos;s first kickoff. &ldquo;✓&rdquo; means
          picks are in.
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
              <p className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2">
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
                  <li key={`${o.game.id}:${o.team.id}`} className="py-1">
                    <span className="flex flex-wrap items-center gap-x-2">
                      <span className="text-ink">
                        <TeamChip team={o.team} />
                      </span>
                      <span>
                        {o.isHome ? "vs" : "@"} {o.opponent?.name ?? "TBD"}
                      </span>
                      {o.game.status === "final" && o.game.homeScore !== null && (
                        <span className="text-xs text-ink">
                          Final {o.game.awayScore}–{o.game.homeScore}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs">
                      {o.game.bowlName} &middot; {formatScheduleRow(o.game.kickoffTime)}
                    </span>
                  </li>
                ))}
                <PlaceholderGames slate={s} />
                {s.games.some((g) => (!g.home || !g.away) && !g.placeholderLabel) && (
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
}: {
  outcome: ElimOutcome;
  board: BoardEntry[];
  prize: number;
}) {
  const names = (ids: Set<string>) =>
    board
      .filter((e) => ids.has(e.entryId))
      .map((e) => e.entryName)
      .join(", ");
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
  now,
}: {
  entry: BoardEntry;
  slates: ElimSlate[];
  teams: Map<string, ElimTeam>;
  status: "alive" | "eliminated" | "winner";
  noTeamReuse: boolean;
  now: number;
}) {
  const badge = status === "winner" ? "text-gold-400" : status === "alive" ? "text-alive" : "text-dead";
  const badgeText =
    status === "winner" ? "Winner" : status === "alive" ? "Alive" : reasonLabel(entry.reason, entry.eliminatedSlate);

  const pickable = slates.filter(
    (s) => slateState(s, now) === "open" && (entry.eliminatedSlate === null || entry.eliminatedSlate >= s.number)
  );
  const optionCls =
    "flex cursor-pointer items-start gap-3 rounded-md border border-edge px-3 py-3 text-sm text-ink transition hover:bg-surface-hover has-[:checked]:border-gold-500 has-[:checked]:bg-gold-500/10 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50";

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
                        className="mt-0.5 h-5 w-5 shrink-0 accent-gold-500"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2">
                          <span className="font-semibold">
                            <TeamChip team={o.team} />
                          </span>
                          <span className="text-muted">
                            {o.isHome ? "vs" : "@"} {o.opponent?.name ?? "TBD"}
                          </span>
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {o.game.bowlName} &middot; {formatScheduleRow(o.game.kickoffTime)}
                          {reused && " · already used"}
                        </span>
                      </span>
                    </label>
                  );
                })}
                {slatePlaceholders(s).map((g) => (
                  <div key={g.id} className={`${optionCls} cursor-default`}>
                    <input type={multi ? "checkbox" : "radio"} disabled className="mt-0.5 h-5 w-5 shrink-0 accent-gold-500" />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        {g.placeholderTeams.length > 0 ? (
                          g.placeholderTeams.map((t) => <TeamChip key={t.id} team={t} />)
                        ) : (
                          <span className="text-muted">TBD</span>
                        )}
                        <span className="rounded bg-gold-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gold-400">
                          Opens once the matchup is set
                        </span>
                      </span>
                      <span className="mt-0.5 block text-xs text-muted">
                        {g.placeholderLabel} &middot; {formatScheduleRow(g.kickoffTime)}
                      </span>
                    </span>
                  </div>
                ))}
              </fieldset>
              <button
                type="submit"
                className="w-full rounded-md bg-gold-500 px-4 py-2.5 text-sm font-semibold text-app transition hover:bg-gold-600 sm:w-auto"
              >
                {chosen.size ? "Update picks" : multi ? "Save picks" : "Save pick"}
              </button>
              {chosen.size < s.picksRequired && (
                <span className="mt-2 block text-center text-xs font-medium text-gold-400 sm:ml-3 sm:mt-0 sm:inline">
                  {chosen.size === 0 ? "No pick yet" : `${chosen.size} of ${s.picksRequired} picked`}
                </span>
              )}
            </form>
          );
        })}
    </section>
  );
}
