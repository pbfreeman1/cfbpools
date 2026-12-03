import Link from "next/link";
import { requireAdmin } from "@/lib/adminAuth";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { isPickable, pickOutcome } from "@/lib/bowl";
import { formatShortDate } from "@/lib/formatDate";
import { deleteBowlEntryAdmin, toggleBowlEntryFlag } from "@/app/actions/admin-bowl";
import { AdminBowlTabs, Flash, btnCls, btnGhostCls, inputCls } from "../AdminBowlBits";
import ConfirmButton from "../ConfirmButton";

type EntryRow = {
  id: string;
  entry_name: string;
  entrant_email: string | null;
  rownum: number | null;
  source: string;
  paid: boolean;
  is_ecount_eligible: boolean;
  tiebreaker: number | null;
  created_at: string;
  user: { first_name: string | null; last_name: string | null; email: string | null } | null;
};

export default async function AdminBowlEntriesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; filter?: string; saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const [games, entries, picks] = await Promise.all([
    getBowlGames(supabase, settings.season),
    fetchAll<EntryRow>((from, to) =>
      supabase
        .from("bowl_entries")
        .select(
          "id, entry_name, entrant_email, rownum, source, paid, is_ecount_eligible, tiebreaker, created_at, user:profiles!bowl_entries_user_id_fkey(first_name, last_name, email)"
        )
        .eq("season", settings.season)
        .order("rownum")
        .order("id")
        .range(from, to)
    ),
    fetchAll<{ entry_id: string; game_id: string; team_id: string }>((from, to) =>
      supabase.from("bowl_picks").select("entry_id, game_id, team_id").order("id").range(from, to)
    ),
  ]);

  const now = Date.now();
  const gameById = new Map(games.map((g) => [g.id, g]));
  const open = games.filter((g) => isPickable(g, now));
  const stats = new Map<string, { picks: number; points: number; missing: number }>();
  for (const e of entries) stats.set(e.id, { picks: 0, points: 0, missing: 0 });
  const have = new Set<string>();
  for (const p of picks) {
    const s = stats.get(p.entry_id);
    const g = gameById.get(p.game_id);
    if (!s || !g) continue;
    s.picks++;
    have.add(`${p.entry_id}:${p.game_id}`);
    if (pickOutcome(g, p.team_id) === "correct") s.points += g.points;
  }
  for (const e of entries) stats.get(e.id)!.missing = open.filter((g) => !have.has(`${e.id}:${g.id}`)).length;

  const q = (params.q ?? "").trim().toLowerCase();
  const filter = params.filter ?? "all";
  const rows = entries.filter((e) => {
    const name = `${e.user?.first_name ?? ""} ${e.user?.last_name ?? ""}`.toLowerCase();
    const email = (e.user?.email ?? e.entrant_email ?? "").toLowerCase();
    if (q && !e.entry_name.toLowerCase().includes(q) && !name.includes(q) && !email.includes(q) && String(e.rownum) !== q) return false;
    if (filter === "unpaid") return !e.paid;
    if (filter === "missing") return stats.get(e.id)!.missing > 0;
    if (filter === "excluded") return !e.is_ecount_eligible;
    return true;
  });
  const qs = (f: string) => `/admin/bowl/entries?filter=${f}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const returnTo = `/admin/bowl/entries?filter=${filter}${q ? `&q=${encodeURIComponent(q)}` : ""}`;

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="mb-4 font-display text-2xl font-bold uppercase tracking-wide text-bowl-300">Entries</h1>
      <AdminBowlTabs active="entries" />
      <Flash saved={params.saved} error={params.error} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form className="flex flex-1 gap-2">
          <input type="hidden" name="filter" value={filter} />
          <input name="q" defaultValue={params.q ?? ""} placeholder="Search entry, name, email or row #" className={`${inputCls} max-w-sm`} />
          <button className={btnGhostCls}>Search</button>
        </form>
        {/* Plain <a>: a file download from a route handler, not a page navigation. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/admin/bowl/entries/export" className={btnGhostCls}>
          Export CSV
        </a>
        <Link href="/admin/bowl/entries/new" className={btnCls}>
          + New entry
        </Link>
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
        {[
          ["all", `All (${entries.length})`],
          ["unpaid", `Unpaid (${entries.filter((e) => !e.paid).length})`],
          ["missing", `Missing picks (${entries.filter((e) => stats.get(e.id)!.missing > 0).length})`],
          ["excluded", `Not in eCount (${entries.filter((e) => !e.is_ecount_eligible).length})`],
        ].map(([k, l]) => (
          <Link
            key={k}
            href={qs(k)}
            className={`rounded-full px-3 py-1 font-semibold ${filter === k ? "bg-bowl-500 text-white" : "border border-edge text-muted hover:text-ink"}`}
          >
            {l}
          </Link>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="border-b border-edge text-left text-[11px] uppercase tracking-wide text-muted">
            <tr>
              <th className="px-3 py-2">Row</th>
              <th className="px-3">Entry</th>
              <th className="px-3">Entrant</th>
              <th className="px-3">Picks</th>
              <th className="px-3">Pts</th>
              <th className="px-3">TB</th>
              <th className="px-3">Paid</th>
              <th className="px-3">eCount</th>
              <th className="px-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-edge">
            {rows.map((e) => {
              const s = stats.get(e.id)!;
              const name = `${e.user?.first_name ?? ""} ${e.user?.last_name ?? ""}`.trim();
              return (
                <tr key={e.id} className="align-middle">
                  <td className="px-3 py-2 font-data text-muted">{e.rownum}</td>
                  <td className="px-3">
                    <Link href={`/admin/bowl/entries/${e.id}`} className="font-medium text-ink hover:text-bowl-300 hover:underline">
                      {e.entry_name}
                    </Link>
                    <p className="text-[11px] text-muted">
                      {formatShortDate(e.created_at)}
                      {e.source === "admin" ? " · admin-created" : ""}
                    </p>
                  </td>
                  <td className="px-3">
                    <p className="text-ink">{name || "—"}</p>
                    <p className="text-[11px] text-muted">{e.user?.email ?? e.entrant_email ?? "no email"}</p>
                  </td>
                  <td className="px-3 font-data">
                    {s.picks}
                    {s.missing > 0 && <span className="ml-1 text-xs text-dead">({s.missing} open missing)</span>}
                  </td>
                  <td className="px-3 font-data font-semibold">{s.points}</td>
                  <td className="px-3 font-data text-muted">{e.tiebreaker ?? "—"}</td>
                  <td className="px-3">
                    <Toggle id={e.id} field="paid" on={e.paid} onLabel="Paid" offLabel="Unpaid" returnTo={returnTo} />
                  </td>
                  <td className="px-3">
                    <Toggle id={e.id} field="is_ecount_eligible" on={e.is_ecount_eligible} onLabel="Counts" offLabel="Excluded" returnTo={returnTo} />
                  </td>
                  <td className="px-3">
                    <div className="flex items-center justify-end gap-3">
                      <Link href={`/admin/bowl/entries/${e.id}`} className="text-xs font-medium text-bowl-300 hover:underline">
                        Edit
                      </Link>
                      <form action={deleteBowlEntryAdmin}>
                        <input type="hidden" name="id" value={e.id} />
                        <ConfirmButton
                          message={`Delete "${e.entry_name}" and all its picks? This can't be undone.`}
                          className="text-xs font-medium text-dead hover:underline"
                        >
                          Delete
                        </ConfirmButton>
                      </form>
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-muted">
                  No entries match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Toggle({
  id,
  field,
  on,
  onLabel,
  offLabel,
  returnTo,
}: {
  id: string;
  field: string;
  on: boolean;
  onLabel: string;
  offLabel: string;
  returnTo: string;
}) {
  return (
    <form action={toggleBowlEntryFlag}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="field" value={field} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <button
        className={`rounded px-2 py-0.5 text-[11px] font-semibold uppercase ${
          on ? "bg-alive/15 text-alive" : "bg-edge text-muted"
        } hover:opacity-80`}
        title="Click to toggle"
      >
        {on ? onLabel : offLabel}
      </button>
    </form>
  );
}
