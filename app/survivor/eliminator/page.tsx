import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { formatDeadline, formatScheduleRow } from "@/lib/formatDate";
import { saveEliminatorPick } from "@/app/actions/survivor-eliminator";
import { usd } from "@/lib/survivorTiebreaker";
import {
  ELIMINATOR_RULES,
  computeOutcome,
  elimPot,
  entryStatus,
  gameLocked,
  reasonLabel,
  slateDeadline,
  slateOptions,
  slateState,
  type BoardEntry,
  type ElimSlate,
  type ElimTeam,
} from "@/lib/survivorEliminator";
import { loadBoard, loadElimSettings, loadSlates, teamIndex } from "@/lib/survivorEliminatorData";

export const dynamic = "force-dynamic";

const STATE_LABEL = {
  upcoming: "Not open yet",
  open: "Open",
  in_progress: "Locked",
  final: "Final",
} as const;

function TeamChip({ team, muted }: { team: ElimTeam | undefined; muted?: boolean }) {
  if (!team) return <span className="text-muted">—</span>;
  return (
    <span className={`inline-flex items-center gap-1.5 ${muted ? "opacity-60" : ""}`}>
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
  const [slates, board, { data: stats }, { data: myPicks }] = await Promise.all([
    loadSlates(supabase, settings.season),
    loadBoard(supabase, settings.season),
    supabase.from("survivor_pool_stats").select("total_entries").single(),
    supabase.from("survivor_elim_picks").select("entry_id, slate_id, team_id, bowl_game_id").eq("user_id", user.id),
  ]);

  const now = Date.now();
  const teams = teamIndex(slates);
  const outcome = computeOutcome(slates, board);
  const figures = elimPot(stats?.total_entries ?? 0, board.length, settings.guaranteedAmount);
  const aliveCount = board.filter((e) => e.eliminatedSlate === null).length;
  const mine = board.filter((e) => e.isOwn);
  const pickByKey = new Map((myPicks ?? []).map((p) => [`${p.entry_id}:${p.slate_id}`, p]));

  const rules = settings.noTeamReuse
    ? [...ELIMINATOR_RULES.slice(0, 2), "You can only use each team once across all slates.", ...ELIMINATOR_RULES.slice(2)]
    : ELIMINATOR_RULES;

  const card = "mb-6 rounded-lg border border-edge bg-surface p-4";
  const radioRow =
    "flex cursor-pointer items-center gap-3 rounded-md border border-edge px-3 py-2.5 text-sm text-ink transition hover:bg-surface-hover has-[:checked]:border-gold-500 has-[:checked]:bg-gold-500/10 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50";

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

      {outcome.finished && (
        <div className="mb-6 rounded-md border border-gold-500 bg-gold-500/10 px-4 py-3">
          <p className="text-sm font-semibold text-gold-400">
            The Eliminator is over{outcome.endedSlate ? ` after Slate ${outcome.endedSlate}` : ""}.
          </p>
          <p className="mt-1 text-sm text-ink">
            {outcome.winnerIds.size === 1 ? "Winner" : `${outcome.winnerIds.size} winners split the prize`}:{" "}
            {board
              .filter((e) => outcome.winnerIds.has(e.entryId))
              .map((e) => e.entryName)
              .join(", ")}
            {outcome.winnerIds.size > 0 && figures.prize > 0 && (
              <> &middot; {usd(figures.prize / outcome.winnerIds.size, true)} each</>
            )}
          </p>
        </div>
      )}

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
            pickByKey={pickByKey}
            noTeamReuse={settings.noTeamReuse}
            now={now}
            radioRow={radioRow}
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
          Picks stay hidden until that game kicks off. &ldquo;✓&rdquo; means a pick is in.
        </p>
      </section>

      {/* Slates + games */}
      <section className={card}>
        <h2 className="mb-3 font-display text-lg font-bold uppercase tracking-wide text-ink">Slates</h2>
        {slates.length === 0 && <p className="text-sm text-muted">Slates haven&apos;t been posted yet.</p>}
        {slates.map((s) => (
          <div key={s.id} className="mb-4 last:mb-0">
            <p className="mb-1 flex items-baseline justify-between gap-2">
              <span className="font-semibold text-ink">{s.label}</span>
              <span className="text-xs text-muted">{STATE_LABEL[slateState(s, now)]}</span>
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
                <li className="py-0.5 text-xs">More games will be added once CFP matchups are set.</li>
              )}
            </ul>
          </div>
        ))}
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

function MyEntryCard({
  entry,
  slates,
  teams,
  status,
  pickByKey,
  noTeamReuse,
  now,
  radioRow,
}: {
  entry: BoardEntry;
  slates: ElimSlate[];
  teams: Map<string, ElimTeam>;
  status: "alive" | "eliminated" | "winner";
  pickByKey: Map<string, { team_id: string; bowl_game_id: string; slate_id: string }>;
  noTeamReuse: boolean;
  now: number;
  radioRow: string;
}) {
  const badge =
    status === "winner"
      ? "text-gold-400"
      : status === "alive"
        ? "text-alive"
        : "text-dead";
  const badgeText =
    status === "winner" ? "Winner" : status === "alive" ? "Alive" : reasonLabel(entry.reason, entry.eliminatedSlate);

  // Slates this entry can still pick in: open, not closed, entry alive going in.
  const pickable = slates.filter(
    (s) =>
      slateState(s, now) === "open" &&
      (entry.eliminatedSlate === null || entry.eliminatedSlate >= s.number)
  );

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
          const color =
            c?.result === "win" ? "border-alive/60" : c?.result === "loss" ? "border-dead/60" : "border-edge";
          return (
            <div key={s.id} className={`rounded-md border ${color} px-2 py-1 text-xs`}>
              <span className="mr-1 text-muted">S{s.number}</span>
              {c?.teamId ? <TeamChip team={teams.get(c.teamId)} /> : <span className="text-muted">—</span>}
            </div>
          );
        })}
      </div>

      {status !== "alive" || pickable.length === 0 ? (
        status === "alive" && (
          <p className="text-sm text-muted">
            No slate is open for picks right now. You&apos;ll get an email when the next one opens.
          </p>
        )
      ) : (
        pickable.map((s) => {
          const current = pickByKey.get(`${entry.entryId}:${s.id}`);
          const currentGame = current ? s.games.find((g) => g.id === current.bowl_game_id) : undefined;
          const currentLocked = currentGame ? gameLocked(s, currentGame, now) : false;
          const usedElsewhere = new Set(
            [...pickByKey.entries()]
              .filter(([k, p]) => k.startsWith(`${entry.entryId}:`) && p.slate_id !== s.id)
              .map(([, p]) => p.team_id)
          );
          const deadline = slateDeadline(s);
          return (
            <form key={s.id} action={saveEliminatorPick} className="mb-4 last:mb-0">
              <input type="hidden" name="entryId" value={entry.entryId} />
              <input type="hidden" name="slateId" value={s.id} />
              <p className="mb-2 text-sm font-semibold text-ink">
                {s.label} pick
                {deadline && (
                  <span className="ml-2 text-xs font-normal text-muted">
                    last game kicks off {formatDeadline(deadline)}
                  </span>
                )}
              </p>
              {currentLocked ? (
                <p className="rounded-md border border-edge px-3 py-2 text-sm text-ink">
                  Locked in: <TeamChip team={teams.get(current!.team_id)} />
                </p>
              ) : (
                <>
                  <fieldset className="mb-3 flex flex-col gap-2">
                    {slateOptions(s).map((o) => {
                      const locked = gameLocked(s, o.game, now);
                      const reused = noTeamReuse && usedElsewhere.has(o.team.id);
                      const value = `${o.game.id}:${o.team.id}`;
                      return (
                        <label key={value} className={radioRow}>
                          <input
                            type="radio"
                            name="choice"
                            value={value}
                            defaultChecked={current?.team_id === o.team.id && current?.bowl_game_id === o.game.id}
                            disabled={locked || reused}
                            className="accent-gold-500"
                          />
                          <TeamChip team={o.team} />
                          <span className="text-xs text-muted">
                            {o.isHome ? "vs" : "@"} {o.opponent?.name ?? "TBD"} &middot; {o.game.bowlName} &middot;{" "}
                            {formatScheduleRow(o.game.kickoffTime)}
                            {locked && " · kicked off"}
                            {reused && " · already used"}
                          </span>
                        </label>
                      );
                    })}
                  </fieldset>
                  <button
                    type="submit"
                    className="rounded-md bg-gold-500 px-4 py-2 text-sm font-semibold text-app transition hover:bg-gold-600"
                  >
                    {current ? "Change pick" : "Save pick"}
                  </button>
                  {!current && (
                    <span className="ml-3 text-xs font-medium text-gold-400">No pick yet</span>
                  )}
                </>
              )}
            </form>
          );
        })
      )}
    </section>
  );
}

function StandingsGrid({
  board,
  slates,
  teams,
  outcome,
}: {
  board: BoardEntry[];
  slates: ElimSlate[];
  teams: Map<string, ElimTeam>;
  outcome: ReturnType<typeof computeOutcome>;
}) {
  const order = (e: BoardEntry) =>
    outcome.winnerIds.has(e.entryId) ? 0 : e.eliminatedSlate === null ? 1 : 2 + (100 - e.eliminatedSlate);
  const rows = [...board].sort((a, b) => order(a) - order(b) || a.entryName.localeCompare(b.entryName));
  const cols = `minmax(0,1fr) repeat(${slates.length}, minmax(64px, 96px))`;

  return (
    <div className="text-sm">
      <div className="grid gap-2 border-b border-edge pb-1 text-xs font-semibold uppercase tracking-wide text-muted" style={{ gridTemplateColumns: cols }}>
        <span>Entry</span>
        {slates.map((s) => (
          <span key={s.id} className="text-center">
            S{s.number}
          </span>
        ))}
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
              if (out) body = <span className="text-muted"> </span>;
              else if (c?.teamId) body = <TeamChip team={teams.get(c.teamId)} />;
              else if (c?.hasPick) body = <span className="text-alive">✓</span>;
              else if (e.eliminatedSlate === s.number && e.reason === "missed")
                body = <span className="text-xs text-dead">Missed</span>;
              const tint =
                c?.result === "win" ? "bg-alive/10" : c?.result === "loss" ? "bg-dead/10" : "";
              return (
                <span key={s.id} className={`flex justify-center rounded px-1 py-1 text-xs ${tint}`}>
                  {body}
                </span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
