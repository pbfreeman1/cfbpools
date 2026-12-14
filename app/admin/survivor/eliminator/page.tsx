import Link from "next/link";
import { requireAdmin } from "@/lib/adminAuth";
import { formatDeadline, formatScheduleRow } from "@/lib/formatDate";
import { toEasternLocalInput } from "@/lib/easternTime";
import { usd } from "@/lib/survivorTiebreaker";
import {
  computeOutcome,
  elimPot,
  entryStatus,
  reasonLabel,
  slateOptions,
  slateState,
  type ElimTeam,
} from "@/lib/survivorEliminator";
import { ELIM_GAME_SELECT, loadBoard, loadElimSettings, loadSlates, teamIndex, toElimGame } from "@/lib/survivorEliminatorData";
import {
  addSlate,
  addSlateGame,
  adminClearEliminatorPick,
  adminSetEliminatorPick,
  adminSetResultOverride,
  createDefaultSlates,
  deleteSlate,
  removeParticipant,
  removeSlateGame,
  saveSlate,
  seedEliminatorParticipants,
  setParticipantElimination,
  updateEliminatorSettings,
} from "@/app/actions/survivor-eliminator";

export const dynamic = "force-dynamic";

type Owner = { first_name: string | null; last_name: string | null; email: string | null };

const STATE_LABEL = {
  upcoming: "Closed (not open yet)",
  open: "Open for picks",
  in_progress: "Locked / in progress",
  final: "Final",
} as const;

export default async function AdminSurvivorEliminatorPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const { supabase } = await requireAdmin();
  const settings = await loadElimSettings(supabase);
  const season = settings.season;

  const [slates, board, { data: stats }, { data: picksData }, { data: partData }, { data: aliveSurvivor }, { data: gamesData }] =
    await Promise.all([
      loadSlates(supabase, season),
      loadBoard(supabase, season),
      supabase.from("survivor_pool_stats").select("total_entries").single(),
      supabase
        .from("survivor_elim_picks")
        .select("id, entry_id, slate_id, team_id, bowl_game_id, result_override, updated_at"),
      supabase
        .from("survivor_elim_participants")
        .select(
          `entry_id, eliminated_override_slate, override_note,
           entry:survivor_entries!survivor_elim_participants_entry_id_fkey(entry_name, entry_number,
             user:profiles!survivor_entries_user_id_fkey(first_name, last_name, email))`
        )
        .eq("season", season),
      supabase.from("survivor_entries").select("id").eq("status", "active"),
      supabase
        .from("bowl_games")
        .select(ELIM_GAME_SELECT)
        .eq("season", season)
        .eq("included", true)
        .order("kickoff_time"),
    ]);

  const now = Date.now();
  const teams = teamIndex(slates);
  const outcome = computeOutcome(slates, board);
  const figures = elimPot(stats?.total_entries ?? 0, board.length, settings.guaranteedAmount);
  const picks = picksData ?? [];
  const pickByKey = new Map(picks.map((p) => [`${p.entry_id}:${p.slate_id}`, p]));

  const participants = (partData ?? []).map((p) => {
    const entry = p.entry as unknown as { entry_name: string | null; entry_number: number; user: Owner | null } | null;
    return {
      entryId: p.entry_id as string,
      overrideSlate: p.eliminated_override_slate as number | null,
      overrideNote: p.override_note as string | null,
      name: entry?.entry_name || `Entry ${entry?.entry_number ?? ""}`,
      owner: entry?.user ?? null,
    };
  });
  const partById = new Map(participants.map((p) => [p.entryId, p]));
  const notSeeded = (aliveSurvivor ?? []).filter((e) => !partById.has(e.id)).length;

  const inSlate = new Set(slates.flatMap((s) => s.games.map((g) => g.id)));
  const candidateGames = ((gamesData ?? []) as unknown as Parameters<typeof toElimGame>[0][])
    .map(toElimGame)
    .filter((g) => !inSlate.has(g.id));

  const ownerName = (o: Owner | null) =>
    o ? [o.first_name, o.last_name].filter(Boolean).join(" ") || o.email || "—" : "—";
  const teamName = (id: string | null | undefined) => (id ? teams.get(id)?.name ?? "?" : "—");
  const gameLabel = (g: ReturnType<typeof toElimGame>) =>
    `${g.bowlName}: ${g.away?.name ?? "TBD"} @ ${g.home?.name ?? "TBD"} · ${formatScheduleRow(g.kickoffTime)}${
      g.home?.isSec || g.away?.isSec ? " · SEC" : ""
    }`;

  const card = "mb-6 rounded-lg border border-edge bg-surface p-4";
  const h2 = "mb-3 text-sm font-semibold uppercase tracking-wide text-muted";
  const th = "px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";
  const td = "px-2 py-1.5 text-sm text-ink align-top";
  const input = "rounded-md border border-edge bg-app px-2 py-1.5 text-sm text-ink";
  const btn = "rounded-md bg-gold-500 px-3 py-1.5 text-sm font-semibold text-app transition hover:bg-gold-600";
  const btnGhost = "rounded-md border border-edge px-3 py-1.5 text-sm text-ink transition hover:bg-surface-hover";
  const btnDanger = "rounded-md border border-dead/50 px-2 py-1 text-xs text-dead transition hover:bg-dead/10";

  return (
    <div>
      <h1 className="mb-1 font-display text-2xl font-bold uppercase tracking-wide text-gold-400">
        SEC Bowl Eliminator
      </h1>
      <p className="mb-6 text-sm text-muted">
        {board.filter((e) => e.eliminatedSlate === null).length} alive of {board.length} &middot; pot{" "}
        {usd(figures.pot, true)} &minus; {usd(figures.guaranteed)} &times; {figures.participants} guaranteed ={" "}
        <span className="font-semibold text-ink">{usd(figures.prize, true)} prize</span> &middot;{" "}
        <Link href="/survivor/eliminator" className="text-gold-400 hover:underline">
          Player page &rarr;
        </Link>
      </p>

      {params.error && <p className="mb-4 rounded-md bg-dead/10 px-3 py-2 text-sm text-dead">{params.error}</p>}
      {params.saved && <p className="mb-4 rounded-md bg-alive/10 px-3 py-2 text-sm text-alive">{params.saved}</p>}

      {outcome.finished && (
        <div className="mb-6 rounded-md border border-gold-500 bg-gold-500/10 px-4 py-3 text-sm text-ink">
          <p className="font-semibold text-gold-400">
            Finished{outcome.endedSlate ? ` after Slate ${outcome.endedSlate}` : ""}:{" "}
            {outcome.winnerIds.size} winner{outcome.winnerIds.size === 1 ? "" : "s"} &middot;{" "}
            {usd(outcome.winnerIds.size ? figures.prize / outcome.winnerIds.size : 0, true)} each
          </p>
          <ul className="mt-1">
            {participants
              .filter((p) => outcome.winnerIds.has(p.entryId))
              .map((p) => (
                <li key={p.entryId}>
                  {p.name} <span className="text-muted">— {ownerName(p.owner)} ({p.owner?.email})</span>
                </li>
              ))}
          </ul>
        </div>
      )}

      {/* Settings */}
      <form action={updateEliminatorSettings} className={card}>
        <h2 className={h2}>Settings</h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex flex-col gap-1 text-sm text-ink">
            Guaranteed payout per entry ($)
            <input type="number" name="guaranteed" min={0} step={1} defaultValue={settings.guaranteedAmount} className={input} />
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="noReuse" defaultChecked={settings.noTeamReuse} className="accent-gold-500" />
            Each team can only be used once
          </label>
          <button type="submit" className={btn}>
            Save
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">
          The prize shown to players is the pot minus the guaranteed payout for every Eliminator entry.
        </p>
      </form>

      {/* Participants */}
      <section className={card}>
        <h2 className={h2}>Field ({participants.length})</h2>
        {notSeeded > 0 && (
          <form action={seedEliminatorParticipants} className="mb-3">
            <input type="hidden" name="season" value={season} />
            <button type="submit" className={btn}>
              Add {notSeeded} alive Survivor entr{notSeeded === 1 ? "y" : "ies"}
            </button>
          </form>
        )}
        {participants.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr>
                  <th className={th}>Entry</th>
                  <th className={th}>Owner</th>
                  <th className={th}>Status</th>
                  <th className={th}>Manual elimination</th>
                  <th className={th}></th>
                </tr>
              </thead>
              <tbody>
                {participants
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .map((p) => {
                    const b = board.find((e) => e.entryId === p.entryId);
                    const st = b ? entryStatus(b, outcome) : "alive";
                    return (
                      <tr key={p.entryId} className="border-t border-edge">
                        <td className={td}>{p.name}</td>
                        <td className={`${td} text-muted`}>
                          {ownerName(p.owner)}
                          <span className="block text-xs">{p.owner?.email}</span>
                        </td>
                        <td className={`${td} ${st === "eliminated" ? "text-dead" : st === "winner" ? "text-gold-400" : "text-alive"}`}>
                          {st === "eliminated" ? reasonLabel(b?.reason ?? null, b?.eliminatedSlate ?? null) : st === "winner" ? "Winner" : "Alive"}
                        </td>
                        <td className={td}>
                          <form action={setParticipantElimination} className="flex flex-wrap items-center gap-1">
                            <input type="hidden" name="entryId" value={p.entryId} />
                            <select name="slate" defaultValue={p.overrideSlate ?? ""} className={input}>
                              <option value="">None</option>
                              {slates.map((s) => (
                                <option key={s.id} value={s.number}>
                                  Out in Slate {s.number}
                                </option>
                              ))}
                            </select>
                            <input name="note" placeholder="Note" defaultValue={p.overrideNote ?? ""} className={`${input} w-32`} />
                            <button type="submit" className={btnGhost}>
                              Set
                            </button>
                          </form>
                        </td>
                        <td className={td}>
                          <form action={removeParticipant}>
                            <input type="hidden" name="entryId" value={p.entryId} />
                            <button type="submit" className={btnDanger} title="Removes the entry and its Eliminator picks">
                              Remove
                            </button>
                          </form>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Slates */}
      <section className={card}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Slates</h2>
          <div className="flex gap-2">
            {slates.length === 0 && (
              <form action={createDefaultSlates}>
                <input type="hidden" name="season" value={season} />
                <button type="submit" className={btn}>
                  Create default slates
                </button>
              </form>
            )}
            <form action={addSlate}>
              <input type="hidden" name="season" value={season} />
              <button type="submit" className={btnGhost}>
                + Add slate
              </button>
            </form>
          </div>
        </div>
        {slates.length === 0 && (
          <p className="text-sm text-muted">
            &ldquo;Create default slates&rdquo; makes Slates 1–3 (Dec 18–19, Dec 29–31, Jan 1–2) and adds every bowl
            game with an SEC team in those windows. CFP quarterfinals with no teams yet are added by hand below.
          </p>
        )}
      </section>

      {slates.map((s) => {
        const state = slateState(s, now);
        const entering = board.filter((e) => e.eliminatedSlate === null || e.eliminatedSlate >= s.number);
        const picked = entering.filter((e) => pickByKey.has(`${e.entryId}:${s.id}`));
        const missing = entering.filter((e) => !pickByKey.has(`${e.entryId}:${s.id}`));
        const options = slateOptions(s);
        const teamCounts = new Map<string, number>();
        picked.forEach((e) => {
          const t = pickByKey.get(`${e.entryId}:${s.id}`)!.team_id as string;
          teamCounts.set(t, (teamCounts.get(t) ?? 0) + 1);
        });

        return (
          <section key={s.id} className={card}>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-lg font-bold uppercase tracking-wide text-ink">{s.label}</h2>
              <span className="text-xs text-muted">
                {STATE_LABEL[state]} &middot; {picked.length}/{entering.length} picked
              </span>
            </div>

            <form action={saveSlate} className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end">
              <input type="hidden" name="slateId" value={s.id} />
              <label className="flex flex-col gap-1 text-sm text-ink">
                Name
                <input name="label" defaultValue={s.label} className={input} />
              </label>
              <label className="flex flex-col gap-1 text-sm text-ink">
                Lock all picks at (Eastern, optional)
                <input type="datetime-local" name="lockAt" defaultValue={s.lockAt ? toEasternLocalInput(s.lockAt) : ""} className={input} />
              </label>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" name="picksOpen" defaultChecked={s.picksOpen} className="accent-gold-500" />
                Open for picks
              </label>
              <button type="submit" className={btn}>
                Save slate
              </button>
            </form>
            <p className="-mt-2 mb-4 text-xs text-muted">
              With no lock time, each pick locks at its own game&apos;s kickoff, and entries without a pick are
              eliminated once the slate&apos;s last game kicks off.
              {s.lockAt && <> Lock time: {formatDeadline(s.lockAt)}.</>}
            </p>

            {/* Games */}
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Games</h3>
            <ul className="mb-2 text-sm">
              {s.games.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-edge py-1.5 first:border-t-0">
                  <span className="text-ink">
                    {gameLabel(g)}
                    {g.status === "final" && g.homeScore !== null && (
                      <span className="ml-2 text-xs text-muted">
                        Final {g.awayScore}–{g.homeScore}
                      </span>
                    )}
                    {(!g.home || !g.away) && (
                      <span className="ml-2 text-xs text-gold-400">
                        Teams not set — set them on <Link href="/admin/bowl/games" className="underline">Games &amp; Lines</Link>
                      </span>
                    )}
                  </span>
                  <form action={removeSlateGame}>
                    <input type="hidden" name="slateId" value={s.id} />
                    <input type="hidden" name="gameId" value={g.id} />
                    <button type="submit" className={btnDanger}>
                      Remove
                    </button>
                  </form>
                </li>
              ))}
            </ul>
            <form action={addSlateGame} className="mb-4 flex flex-wrap items-center gap-2">
              <input type="hidden" name="slateId" value={s.id} />
              <select name="gameId" defaultValue="" className={`${input} max-w-full`}>
                <option value="">Add a game…</option>
                {candidateGames.map((g) => (
                  <option key={g.id} value={g.id}>
                    {gameLabel(g)}
                  </option>
                ))}
              </select>
              <button type="submit" className={btnGhost}>
                Add
              </button>
            </form>

            {/* Pick distribution */}
            {teamCounts.size > 0 && (
              <p className="mb-3 text-xs text-muted">
                Picks:{" "}
                {[...teamCounts.entries()]
                  .sort((a, b) => b[1] - a[1])
                  .map(([t, n]) => `${teamName(t)} ${n}`)
                  .join(" · ")}
              </p>
            )}

            {/* Missing */}
            {missing.length > 0 && state !== "final" && (
              <div className="mb-4 rounded-md border border-gold-500/40 bg-gold-500/5 p-3">
                <p className="mb-1 text-sm font-semibold text-gold-400">
                  No pick yet ({missing.length})
                  {state === "in_progress" && " — slate is closed, these are eliminated (missed pick)"}
                </p>
                <p className="mb-2 text-sm text-ink">{missing.map((e) => e.entryName).join(", ")}</p>
                <p className="mb-1 text-xs text-muted">Emails (for a reminder BCC):</p>
                <p className="select-all break-all rounded-md bg-app px-3 py-2 font-data text-xs text-ink">
                  {[...new Set(missing.map((e) => partById.get(e.entryId)?.owner?.email).filter(Boolean))].join(", ")}
                </p>
              </div>
            )}

            {/* Picks table */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead>
                  <tr>
                    <th className={th}>Entry</th>
                    <th className={th}>Pick</th>
                    <th className={th}>Result</th>
                    <th className={th}>Set pick (admin)</th>
                    <th className={th}>Override</th>
                  </tr>
                </thead>
                <tbody>
                  {entering.map((e) => {
                    const p = pickByKey.get(`${e.entryId}:${s.id}`);
                    const cell = e.cells.get(s.number);
                    const res = cell?.result ?? null;
                    return (
                      <tr key={e.entryId} className="border-t border-edge">
                        <td className={td}>
                          {e.entryName}
                          <span className="block text-xs text-muted">{e.owner}</span>
                        </td>
                        <td className={td}>
                          {p ? (
                            <>
                              <TeamLabel team={teams.get(p.team_id as string)} />
                              <span className="block text-xs text-muted">{formatDeadline(p.updated_at as string)}</span>
                            </>
                          ) : (
                            <span className="text-gold-400">No pick</span>
                          )}
                        </td>
                        <td className={`${td} ${res === "win" ? "text-alive" : res === "loss" ? "text-dead" : "text-muted"}`}>
                          {p ? res ?? "pending" : e.eliminatedSlate === s.number ? reasonLabel(e.reason, s.number) : "—"}
                          {p?.result_override && <span className="block text-xs text-gold-400">overridden</span>}
                        </td>
                        <td className={td}>
                          <form action={adminSetEliminatorPick} className="flex flex-wrap items-center gap-1">
                            <input type="hidden" name="entryId" value={e.entryId} />
                            <input type="hidden" name="slateId" value={s.id} />
                            <select
                              name="choice"
                              defaultValue={p ? `${p.bowl_game_id}:${p.team_id}` : ""}
                              className={input}
                            >
                              <option value="">Team…</option>
                              {options.map((o) => (
                                <option key={`${o.game.id}:${o.team.id}`} value={`${o.game.id}:${o.team.id}`}>
                                  {o.team.name} ({o.game.bowlName})
                                </option>
                              ))}
                            </select>
                            <button type="submit" className={btnGhost}>
                              Save
                            </button>
                          </form>
                          {p && (
                            <form action={adminClearEliminatorPick} className="mt-1">
                              <input type="hidden" name="pickId" value={p.id as string} />
                              <button type="submit" className={btnDanger}>
                                Clear pick
                              </button>
                            </form>
                          )}
                        </td>
                        <td className={td}>
                          {p && (
                            <form action={adminSetResultOverride} className="flex items-center gap-1">
                              <input type="hidden" name="pickId" value={p.id as string} />
                              <select name="override" defaultValue={(p.result_override as string | null) ?? ""} className={input}>
                                <option value="">Auto (score)</option>
                                <option value="win">Win</option>
                                <option value="loss">Loss</option>
                              </select>
                              <button type="submit" className={btnGhost}>
                                Set
                              </button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {picked.length === 0 && (
              <form action={deleteSlate} className="mt-3">
                <input type="hidden" name="slateId" value={s.id} />
                <button type="submit" className={btnDanger}>
                  Delete slate
                </button>
              </form>
            )}
          </section>
        );
      })}

      <p className="text-xs text-muted">
        Admin pick changes, clears, overrides and manual eliminations are recorded in the{" "}
        <Link href="/admin/audit" className="underline">
          Audit Log
        </Link>
        . Results come from final scores synced by bowl-sync; use Override only for a game that can&apos;t be
        scored normally.
      </p>
    </div>
  );
}

function TeamLabel({ team }: { team: ElimTeam | undefined }) {
  if (!team) return <span>?</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      {team.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.logoUrl} alt="" className="h-5 w-5 object-contain" />
      )}
      {team.name}
    </span>
  );
}
