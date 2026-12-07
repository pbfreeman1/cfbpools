import Link from "next/link";
import { requireAdmin } from "@/lib/adminAuth";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { getBowlGames, getBowlPoolSummary, getBowlRounds, getBowlSettings } from "@/lib/bowlData";
import { effectiveDeadline, isPickable, money } from "@/lib/bowl";
import { formatKickoff, toEtInputValue } from "@/lib/formatDate";
import {
  copyBowlEntrantEmails,
  copyBowlMissingPickEmails,
  copyBowlUnpaidEmails,
  runBowlImport,
  runBowlLiveSync,
  sendBowlNotice,
  updateBowlRoundPoints,
  updateBowlSettings,
} from "@/app/actions/admin-bowl";
import CopyEmailsButton from "@/app/admin/email/CopyEmailsButton";
import { AdminBowlTabs, Card, Flash, btnCls, btnGhostCls, inputCls, labelCls } from "./AdminBowlBits";

export default async function AdminBowlPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const [games, allGames, rounds, summary, { data: entries }, { data: lastSyncs }, picks] = await Promise.all([
    getBowlGames(supabase, settings.season),
    getBowlGames(supabase, settings.season, { includeExcluded: true }),
    getBowlRounds(supabase),
    getBowlPoolSummary(supabase, settings.season),
    supabase.from("bowl_entries").select("id, paid, is_ecount_eligible").eq("season", settings.season),
    supabase
      .from("sync_logs")
      .select("source, status, started_at, completed_at, error_message")
      .like("source", "bowl_%")
      .order("started_at", { ascending: false })
      .limit(3),
    fetchAll<{ entry_id: string; game_id: string; team_id: string }>((from, to) =>
      supabase.from("bowl_picks").select("entry_id, game_id, team_id").order("id").range(from, to)
    ),
  ]);

  const now = Date.now();
  const deadline = effectiveDeadline(settings, games);
  const total = entries?.length ?? 0;
  const paid = (entries ?? []).filter((e) => e.paid).length;
  const eligible = summary.ecount;
  const open = games.filter((g) => isPickable(g, now));
  const pickSet = new Set((picks ?? []).map((p) => `${p.entry_id}:${p.game_id}`));
  const entriesMissing = (entries ?? []).filter((e) => open.some((g) => !pickSet.has(`${e.id}:${g.id}`))).length;

  // Data-health checks — what to fix before opening entries / a new round.
  const teamIdsByGame = new Map(allGames.map((g) => [g.id, [g.home?.id, g.away?.id]]));
  const orphanPicks = (picks ?? []).filter((p) => {
    const ids = teamIdsByGame.get(p.game_id as string);
    return ids && !ids.includes(p.team_id as string);
  }).length;
  const checks: { level: "warn" | "info"; text: string; href?: string }[] = [];
  const tbd = games.filter((g) => (g.round === "bowl" || g.round === "cfp_r1") && (!g.home || !g.away));
  if (tbd.length) checks.push({ level: "warn", text: `${tbd.length} bowl/CFP R1 game(s) still missing teams: ${tbd.map((g) => g.bowlName).slice(0, 6).join(", ")}${tbd.length > 6 ? "…" : ""}`, href: "/admin/bowl/games" });
  const cfpNoLine = games.filter((g) => g.isAts && g.home && g.away && g.homeSpread === null);
  if (cfpNoLine.length) checks.push({ level: "warn", text: `${cfpNoLine.length} CFP game(s) with teams but no spread`, href: "/admin/bowl/games" });
  const wholeLines = games.filter((g) => g.isAts && g.homeSpread !== null && Number.isInteger(g.homeSpread));
  if (wholeLines.length) checks.push({ level: "warn", text: `Whole-number CFP line(s) can push — shift by ½: ${wholeLines.map((g) => g.bowlName).join(", ")}`, href: "/admin/bowl/games" });
  const unlockedCfp = games.filter((g) => g.isAts && g.home && g.away && g.homeSpread !== null && !g.spreadLocked && g.picksOpen);
  if (unlockedCfp.length) checks.push({ level: "info", text: `${unlockedCfp.length} open CFP line(s) aren't locked — a CFBD import could still move them`, href: "/admin/bowl/games" });
  const seeds = allGames.filter((g) => g.included && !g.home && g.round === "bowl");
  if (seeds.length) checks.push({ level: "info", text: `${seeds.length} seeded bowl(s) haven't matched CFBD yet — run the import after Selection Sunday` });
  const noLogo = games.filter((g) => !g.logoUrl).length;
  if (noLogo) checks.push({ level: "info", text: `${noLogo} game(s) without a bowl logo (a monogram shows instead)`, href: "/admin/bowl/games" });
  if (orphanPicks) checks.push({ level: "warn", text: `${orphanPicks} pick(s) are on a team no longer in that game (a matchup was changed after picks) — they score 0` });
  if (!settings.signupsOpen && !(deadline && new Date(deadline).getTime() <= now)) checks.push({ level: "info", text: "Entries are closed to the public — flip “Entries open” below when the slate is ready" });

  return (
    <div className="mx-auto max-w-4xl">
      <h1 className="mb-1 font-display text-2xl font-bold uppercase tracking-wide text-bowl-300">Bowl Pick&apos;em</h1>
      <p className="mb-4 text-sm text-muted">
        {settings.season}–{String(settings.season + 1).slice(2)} season · deadline{" "}
        {deadline ? formatKickoff(deadline) : "— (no games yet)"}
      </p>
      <AdminBowlTabs active="overview" />
      <Flash saved={params.saved} error={params.error} />

      <div className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[
          [String(total), "Total entries"],
          [String(eligible), "eCount"],
          [`${paid}/${total}`, "Paid"],
          [money(eligible * settings.entryFee), "Pot (eCount)"],
          [String(entriesMissing), "Entries missing picks"],
        ].map(([v, l]) => (
          <div key={l} className="rounded-lg border border-edge bg-surface px-3 py-3 text-center">
            <p className="font-data text-xl font-bold text-ink">{v}</p>
            <p className="text-[11px] uppercase tracking-wide text-muted">{l}</p>
          </div>
        ))}
      </div>

      <Card title="Checklist">
        {checks.length === 0 ? (
          <p className="text-sm text-alive">All checks pass.</p>
        ) : (
          <ul className="flex flex-col gap-1.5 text-sm">
            {checks.map((c, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className={c.level === "warn" ? "text-gold-400" : "text-muted"}>{c.level === "warn" ? "⚠" : "•"}</span>
                <span className="text-ink">
                  {c.text}
                  {c.href && (
                    <Link href={c.href} className="ml-1.5 text-bowl-300 hover:underline">
                      Fix &rarr;
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="CFBD sync">
        <p className="mb-3 text-sm text-muted">
          <b className="text-ink">Import</b> pulls the postseason slate from CFBD — matches each game to the
          seeded bowls, fills in teams, kickoffs and venues, and updates lines that aren&apos;t locked. Safe to
          re-run. <b className="text-ink">Live scores</b> also runs automatically every 5 minutes.
        </p>
        <div className="flex flex-wrap gap-2">
          <form action={runBowlImport}>
            <button className={btnCls}>Import teams &amp; lines from CFBD</button>
          </form>
          <form action={runBowlLiveSync}>
            <button className={btnGhostCls}>Refresh live scores now</button>
          </form>
        </div>
        {(lastSyncs ?? []).length > 0 && (
          <ul className="mt-3 text-xs text-muted">
            {(lastSyncs ?? []).map((s, i) => (
              <li key={i}>
                {s.source === "bowl_import" ? "Import" : "Scores"} · {formatKickoff(s.started_at as string)} ·{" "}
                <span className={s.status === "error" ? "text-dead" : s.status === "success" ? "text-alive" : ""}>{s.status as string}</span>
                {s.error_message ? ` — ${s.error_message}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Pool settings">
        <form action={updateBowlSettings} className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm text-ink sm:col-span-2">
            <input type="checkbox" name="signups_open" defaultChecked={settings.signupsOpen} className="h-4 w-4 accent-bowl-500" />
            <span>
              <b>Entries open</b> — the public can create entries (until the deadline). Also shows the Bowl card on
              the homepage.
            </span>
          </label>
          <div>
            <label className={labelCls}>Season</label>
            <input name="season" type="number" defaultValue={settings.season} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Deadline override (ET) — blank = first kickoff</label>
            <input
              name="entry_deadline_override"
              type="datetime-local"
              defaultValue={settings.entryDeadlineOverride ? toEtInputValue(settings.entryDeadlineOverride) : ""}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls}>Entry fee ($)</label>
            <input name="entry_fee" type="number" step="1" defaultValue={settings.entryFee} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Max entries per person</label>
            <input name="max_entries_per_user" type="number" min={1} defaultValue={settings.maxEntriesPerUser} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Venmo handle</label>
            <input name="venmo_handle" defaultValue={settings.venmoHandle} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>CFP lines note (rules + pick page)</label>
            <input
              name="cfp_lines_note"
              defaultValue={settings.cfpLinesNote ?? ""}
              placeholder="Lines for the CFP first round are as of 12/9 and will not change."
              className={inputCls}
            />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls}>Payout note</label>
            <textarea name="payout_note" rows={2} defaultValue={settings.payoutNote ?? ""} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className={labelCls}>Announcement banner on the Bowl home page (blank = none)</label>
            <textarea name="announcement" rows={2} defaultValue={settings.announcement ?? ""} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <button className={btnCls}>Save settings</button>
          </div>
        </form>
      </Card>

      <Card title="Points by round">
        <form action={updateBowlRoundPoints} className="flex flex-wrap items-end gap-3">
          {rounds.map((r) => (
            <div key={r.round}>
              <label className={labelCls}>
                {r.label} {r.isAts ? "(ATS)" : "(SU)"}
              </label>
              <input name={`points_${r.round}`} type="number" min={0} defaultValue={r.points} className={`${inputCls} w-24`} />
            </div>
          ))}
          <button className={btnGhostCls}>Save points</button>
        </form>
      </Card>

      <Card title="Email the field">
        <div className="mb-4 flex flex-wrap gap-2">
          <CopyEmailsButton label="Copy all entrant emails" action={copyBowlEntrantEmails} />
          <CopyEmailsButton label="Copy emails missing open picks" action={copyBowlMissingPickEmails} />
          <CopyEmailsButton label="Copy unpaid entrant emails" action={copyBowlUnpaidEmails} />
        </div>
        <form action={sendBowlNotice} className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
            <div>
              <label className={labelCls}>Send to</label>
              <select name="audience" className={inputCls} defaultValue="all">
                <option value="all">All entrants</option>
                <option value="missing">Entrants missing open picks</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Subject</label>
              <input name="subject" className={inputCls} defaultValue="Bowl Pick'em — next CFP round is open" />
            </div>
          </div>
          <div>
            <label className={labelCls}>Message (blank line = new paragraph)</label>
            <textarea
              name="message"
              rows={5}
              className={inputCls}
              defaultValue={
                "The next round of the College Football Playoff is now open for picks.\n\nLog in to cfbpools.com/bowl and make your picks for every entry before each game kicks off. Remember, Playoff games are picked against the spread."
              }
            />
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className={labelCls}>Type SEND to confirm</label>
              <input name="confirm" className={`${inputCls} w-32`} autoComplete="off" />
            </div>
            <button className={btnCls}>Send email</button>
            <span className="text-xs text-muted">
              Goes out from updates.cfbpools.com, one email per address, unsubscribes honored.
            </span>
          </div>
        </form>
      </Card>
    </div>
  );
}
