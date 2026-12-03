import { requireAdmin } from "@/lib/adminAuth";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { getBowlGames, getBowlRounds, getBowlSettings } from "@/lib/bowlData";
import { favoriteLine, type BowlGame } from "@/lib/bowl";
import { formatScheduleRow, toEtInputValue } from "@/lib/formatDate";
import {
  deleteBowlGame,
  saveBowlGame,
  setBowlRoundOpen,
  setBowlRoundSpreadLock,
  uploadBowlLogo,
  runBowlImport,
} from "@/app/actions/admin-bowl";
import { BowlLogo } from "@/app/bowl/components/BowlBits";
import { AdminBowlTabs, Card, Flash, btnCls, btnGhostCls, inputCls, labelCls } from "../AdminBowlBits";
import ConfirmButton from "../ConfirmButton";

type TeamOpt = { id: string; school_name: string; conference: string };

export default async function AdminBowlGamesPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; edit?: string }>;
}) {
  const params = await searchParams;
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const [games, rounds, { data: teamRows }, picks] = await Promise.all([
    getBowlGames(supabase, settings.season, { includeExcluded: true }),
    getBowlRounds(supabase),
    supabase.from("master_teams").select("id, school_name, conference").eq("league", "cfb").order("school_name"),
    fetchAll<{ game_id: string }>((from, to) =>
      supabase.from("bowl_picks").select("game_id").order("id").range(from, to)
    ),
  ]);
  const teams = (teamRows ?? []) as TeamOpt[];
  const pickCount = new Map<string, number>();
  picks.forEach((p) => pickCount.set(p.game_id, (pickCount.get(p.game_id) ?? 0) + 1));

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-4 font-display text-2xl font-bold uppercase tracking-wide text-bowl-300">Games &amp; Lines</h1>
      <AdminBowlTabs active="games" />
      <Flash saved={params.saved} error={params.error} />

      <Card
        title="Rounds"
        action={
          <form action={runBowlImport}>
            <input type="hidden" name="returnTo" value="/admin/bowl/games" />
            <button className={btnGhostCls}>Import from CFBD</button>
          </form>
        }
      >
        <p className="mb-3 text-xs text-muted">
          Open a CFP round once its matchups and lines are set, lock its lines so imports can&apos;t move them, then email
          the field from the Overview tab.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="py-1.5 pr-3">Round</th>
                <th className="pr-3">Pts</th>
                <th className="pr-3">Games</th>
                <th className="pr-3">Teams set</th>
                <th className="pr-3">Picks open</th>
                <th className="pr-3">Lines locked</th>
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-edge">
              {rounds.map((r) => {
                const rg = games.filter((g) => g.round === r.round && g.included);
                const set = rg.filter((g) => g.home && g.away).length;
                const open = rg.filter((g) => g.picksOpen).length;
                const locked = rg.filter((g) => g.spreadLocked).length;
                return (
                  <tr key={r.round}>
                    <td className="py-2 pr-3 font-medium text-ink">{r.label}</td>
                    <td className="pr-3 font-data">{r.points}</td>
                    <td className="pr-3 font-data">{rg.length}</td>
                    <td className={`pr-3 font-data ${set < rg.length ? "text-gold-400" : "text-alive"}`}>{set}</td>
                    <td className="pr-3 font-data">{open}</td>
                    <td className="pr-3 font-data">{r.isAts ? locked : "—"}</td>
                    <td className="flex flex-wrap justify-end gap-1.5 py-2">
                      <form action={setBowlRoundOpen}>
                        <input type="hidden" name="round" value={r.round} />
                        <input type="hidden" name="open" value={open < rg.length ? "true" : "false"} />
                        <button className="rounded border border-edge px-2 py-1 text-xs hover:bg-surface-hover">
                          {open < rg.length ? "Open picks" : "Close picks"}
                        </button>
                      </form>
                      {r.isAts && (
                        <form action={setBowlRoundSpreadLock}>
                          <input type="hidden" name="round" value={r.round} />
                          <input type="hidden" name="locked" value={locked < rg.length ? "true" : "false"} />
                          <button className="rounded border border-edge px-2 py-1 text-xs hover:bg-surface-hover">
                            {locked < rg.length ? "Lock lines" : "Unlock lines"}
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
      </Card>

      <Card title={`Games (${games.filter((g) => g.included).length} in pool)`}>
        <div className="flex flex-col divide-y divide-edge">
          {games.map((g) => (
            <GameRow
              key={g.id}
              game={g}
              teams={teams}
              rounds={rounds.map((r) => [r.round, r.label])}
              picks={pickCount.get(g.id) ?? 0}
              open={params.edit === g.id}
            />
          ))}
        </div>
      </Card>

      <Card title="Add a game">
        <GameForm teams={teams} rounds={rounds.map((r) => [r.round, r.label])} />
      </Card>
    </div>
  );
}

function GameRow({
  game,
  teams,
  rounds,
  picks,
  open,
}: {
  game: BowlGame;
  teams: TeamOpt[];
  rounds: [string, string][];
  picks: number;
  open: boolean;
}) {
  const flags: { text: string; cls: string }[] = [];
  if (!game.included) flags.push({ text: "Excluded", cls: "bg-edge text-muted" });
  if (!game.home || !game.away) flags.push({ text: "TBD", cls: "bg-gold-500/15 text-gold-300" });
  if (game.included && !game.picksOpen) flags.push({ text: "Picks closed", cls: "bg-edge text-muted" });
  if (game.isAts && game.homeSpread !== null && Number.isInteger(game.homeSpread))
    flags.push({ text: "Whole line", cls: "bg-dead/15 text-dead" });
  if (game.isAts && game.spreadLocked) flags.push({ text: "Line locked", cls: "bg-alive/10 text-alive" });
  if (game.status !== "scheduled") flags.push({ text: game.status.replace("_", " "), cls: "bg-bowl-500/15 text-bowl-300" });

  const matchup =
    game.home && game.away
      ? `${game.awaySeed ? `#${game.awaySeed} ` : ""}${game.away.name} vs ${game.homeSeed ? `#${game.homeSeed} ` : ""}${game.home.name}`
      : "TBD";
  const score =
    game.homeScore !== null && game.awayScore !== null ? ` · ${game.awayScore}–${game.homeScore}` : "";

  return (
    <details id={`g-${game.id}`} open={open} className="group py-2">
      <summary className="flex cursor-pointer list-none items-center gap-3">
        <BowlLogo game={game} size={34} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">
            {game.bowlName} <span className="font-normal text-muted">· {game.roundShort}</span>
          </p>
          <p className="truncate text-xs text-muted">
            {formatScheduleRow(game.kickoffTime)} · {matchup}
            {game.homeSpread !== null ? ` · ${favoriteLine(game)}` : ""}
            {score}
          </p>
        </div>
        <div className="hidden flex-wrap justify-end gap-1 sm:flex">
          {flags.map((f) => (
            <span key={f.text} className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${f.cls}`}>
              {f.text}
            </span>
          ))}
        </div>
        <span className="w-14 text-right font-data text-xs text-muted">{picks} picks</span>
        <span className="text-xs text-muted group-open:rotate-180">▼</span>
      </summary>
      <div className="mt-3 rounded-lg border border-edge bg-app p-3">
        <GameForm game={game} teams={teams} rounds={rounds} />
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-edge pt-3">
          <form action={uploadBowlLogo} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={game.id} />
            <input type="hidden" name="returnTo" value={`/admin/bowl/games?edit=${game.id}#g-${game.id}`} />
            <div>
              <label className={labelCls}>Upload logo (PNG/SVG/JPG, &lt; 2 MB)</label>
              <input type="file" name="logo" accept="image/*" className="text-xs text-muted file:mr-2 file:rounded file:border-0 file:bg-edge file:px-2 file:py-1 file:text-ink" />
            </div>
            <button className={btnGhostCls}>Upload</button>
          </form>
          <form action={deleteBowlGame} className="ml-auto flex items-end gap-2">
            <input type="hidden" name="id" value={game.id} />
            {picks > 0 && (
              <div>
                <label className={labelCls}>Type DELETE ({picks} picks will be removed)</label>
                <input name="confirm" className={`${inputCls} w-28`} autoComplete="off" />
              </div>
            )}
            <ConfirmButton
              message={`Delete the ${game.bowlName}? This can't be undone.`}
              className="rounded-md border border-dead/40 px-3 py-1.5 text-sm font-medium text-dead hover:bg-dead/10"
            >
              Delete game
            </ConfirmButton>
          </form>
        </div>
      </div>
    </details>
  );
}

function TeamSelect({ name, value, teams }: { name: string; value: string | undefined; teams: TeamOpt[] }) {
  return (
    <select name={name} defaultValue={value ?? ""} className={inputCls}>
      <option value="">— TBD —</option>
      {teams.map((t) => (
        <option key={t.id} value={t.id}>
          {t.school_name}
          {t.conference === "FCS" ? " (FCS)" : ""}
        </option>
      ))}
    </select>
  );
}

function GameForm({
  game,
  teams,
  rounds,
}: {
  game?: BowlGame;
  teams: TeamOpt[];
  rounds: [string, string][];
}) {
  const returnTo = game ? `/admin/bowl/games?edit=${game.id}#g-${game.id}` : "/admin/bowl/games";
  return (
    <form action={saveBowlGame} className="grid gap-3 sm:grid-cols-4">
      {game && <input type="hidden" name="id" value={game.id} />}
      <input type="hidden" name="returnTo" value={returnTo} />
      <div className="sm:col-span-2">
        <label className={labelCls}>Bowl name (short)</label>
        <input name="bowl_name" required defaultValue={game?.bowlName} className={inputCls} placeholder="Fiesta Bowl" />
      </div>
      <div className="sm:col-span-2">
        <label className={labelCls}>Full name (with sponsor)</label>
        <input name="full_name" defaultValue={game?.fullName ?? ""} className={inputCls} placeholder="Vrbo Fiesta Bowl" />
      </div>
      <div>
        <label className={labelCls}>Round</label>
        <select name="round" defaultValue={game?.round ?? "bowl"} className={inputCls}>
          {rounds.map(([r, l]) => (
            <option key={r} value={r}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={labelCls}>Kickoff (ET)</label>
        <input
          name="kickoff_time"
          type="datetime-local"
          required
          defaultValue={game ? toEtInputValue(game.kickoffTime) : ""}
          className={inputCls}
        />
      </div>
      <div>
        <label className={labelCls}>TV</label>
        <input name="tv_network" defaultValue={game?.tv ?? ""} className={inputCls} />
      </div>
      <div>
        <label className={labelCls}>Status</label>
        <select name="status" defaultValue={game?.status ?? "scheduled"} className={inputCls}>
          {["scheduled", "in_progress", "final", "postponed", "cancelled"].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className={labelCls}>Venue</label>
        <input name="venue" defaultValue={game?.venue ?? ""} className={inputCls} />
      </div>
      <div className="sm:col-span-2">
        <label className={labelCls}>City</label>
        <input name="city" defaultValue={game?.city ?? ""} className={inputCls} />
      </div>
      <div className="sm:col-span-2">
        <label className={labelCls}>Away team</label>
        <TeamSelect name="away_team_id" value={game?.away?.id} teams={teams} />
      </div>
      <div className="sm:col-span-2">
        <label className={labelCls}>Home team (line is from this team&apos;s side)</label>
        <TeamSelect name="home_team_id" value={game?.home?.id} teams={teams} />
      </div>
      <div>
        <label className={labelCls}>Away seed</label>
        <input name="away_seed" type="number" min={1} max={16} defaultValue={game?.awaySeed ?? ""} className={inputCls} />
      </div>
      <div>
        <label className={labelCls}>Home seed</label>
        <input name="home_seed" type="number" min={1} max={16} defaultValue={game?.homeSeed ?? ""} className={inputCls} />
      </div>
      <div>
        <label className={labelCls}>Home spread (−7.5 = home favored)</label>
        <input name="home_spread" type="number" step="0.5" defaultValue={game?.homeSpread ?? ""} className={inputCls} />
      </div>
      <label className="flex items-end gap-2 pb-1.5 text-sm text-ink">
        <input type="checkbox" name="spread_locked" defaultChecked={game?.spreadLocked ?? false} className="h-4 w-4 accent-bowl-500" />
        Line locked
      </label>
      <div>
        <label className={labelCls}>Away score</label>
        <input name="away_score" type="number" min={0} defaultValue={game?.awayScore ?? ""} className={inputCls} />
      </div>
      <div>
        <label className={labelCls}>Home score</label>
        <input name="home_score" type="number" min={0} defaultValue={game?.homeScore ?? ""} className={inputCls} />
      </div>
      <label className="flex items-end gap-2 pb-1.5 text-sm text-ink">
        <input type="checkbox" name="included" defaultChecked={game?.included ?? true} className="h-4 w-4 accent-bowl-500" />
        In the pool
      </label>
      <label className="flex items-end gap-2 pb-1.5 text-sm text-ink">
        <input type="checkbox" name="picks_open" defaultChecked={game?.picksOpen ?? true} className="h-4 w-4 accent-bowl-500" />
        Picks open
      </label>
      <div className="sm:col-span-4">
        <label className={labelCls}>Logo URL (or upload below)</label>
        <input name="logo_url" defaultValue={game?.logoUrl ?? ""} className={inputCls} placeholder="https://…" />
      </div>
      <div className="sm:col-span-4">
        <button className={btnCls}>{game ? "Save game" : "Add game"}</button>
        <span className="ml-3 text-xs text-muted">
          Changing scores by hand overrides the live feed until the next sync; marking a game final with scores
          scores it immediately.
        </span>
      </div>
    </form>
  );
}
