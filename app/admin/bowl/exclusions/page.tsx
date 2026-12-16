import { requireAdmin } from "@/lib/adminAuth";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { pickOutcome } from "@/lib/bowl";
import { formatShortDate } from "@/lib/formatDate";
import {
  addBowlExclusion,
  deleteBowlExclusion,
  importPickemExclusions,
  toggleBowlExclusion,
} from "@/app/actions/admin-bowl";
import { AdminBowlTabs, Card, Flash, btnCls, btnGhostCls, inputCls, labelCls } from "../AdminBowlBits";
import ExclusionPicksBoard, { type BoardEntry } from "./ExclusionPicksBoard";

type ExclEntryRow = {
  id: string;
  entry_name: string;
  entrant_email: string | null;
  rownum: number | null;
  user: { email: string | null } | null;
};

export default async function AdminBowlExclusionsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const [{ data: rownums }, { data: emails }, games, allEntries] = await Promise.all([
    supabase.from("bowl_rownum_exclusions").select("rownum, active, note, created_at").order("rownum"),
    supabase.from("bowl_admin_emails").select("email, active, note, created_at").order("created_at", { ascending: false }),
    getBowlGames(supabase, settings.season),
    fetchAll<ExclEntryRow>((from, to) =>
      supabase
        .from("bowl_entries")
        .select("id, entry_name, entrant_email, rownum, user:profiles!bowl_entries_user_id_fkey(email)")
        .eq("season", settings.season)
        .order("rownum")
        .order("id")
        .range(from, to)
    ),
  ]);

  // Entries on the (active) email exclusion list — matched on the entry's
  // contact email or its linked account's email, case-insensitive.
  const excludedEmails = new Set(
    (emails ?? []).filter((r) => r.active).map((r) => (r.email as string).trim().toLowerCase())
  );
  const exclEntries = allEntries.filter((e) => {
    const a = e.entrant_email?.trim().toLowerCase();
    const b = e.user?.email?.trim().toLowerCase();
    return (a && excludedEmails.has(a)) || (b && excludedEmails.has(b));
  });
  const exclIds = exclEntries.map((e) => e.id);
  const pickRows =
    exclIds.length === 0
      ? []
      : await fetchAll<{ entry_id: string; game_id: string; team_id: string }>((from, to) =>
          supabase.from("bowl_picks").select("entry_id, game_id, team_id").in("entry_id", exclIds).order("id").range(from, to)
        );
  const picksByEntry = new Map<string, Record<string, string>>();
  for (const p of pickRows) {
    if (!picksByEntry.has(p.entry_id)) picksByEntry.set(p.entry_id, {});
    picksByEntry.get(p.entry_id)![p.game_id] = p.team_id;
  }
  // Same math as bowl_entry_scores(): points = correct final picks; pending =
  // picks currently covering in live games; an unpicked final game is a loss.
  const boardEntries: BoardEntry[] = exclEntries
    .map((e) => {
      const picks = picksByEntry.get(e.id) ?? {};
      let points = 0, pending = 0, correct = 0, incorrect = 0;
      for (const g of games) {
        const o = pickOutcome(g, picks[g.id]);
        if (o === "correct") { points += g.points; correct++; }
        else if (o === "incorrect") incorrect++;
        else if (o === "leading") pending += g.points;
      }
      return {
        id: e.id,
        name: e.entry_name,
        rownum: e.rownum,
        email: e.user?.email ?? e.entrant_email,
        points,
        pending,
        correct,
        incorrect,
        picks,
      };
    })
    .sort((a, b) => b.points - a.points || b.pending - a.pending || a.name.localeCompare(b.name));

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="mb-1 font-display text-2xl font-bold uppercase tracking-wide text-bowl-300">Exclusions</h1>
      <p className="mb-4 text-sm text-muted">
        Same eCount rules as Pick&apos;em: an entry whose row number or email matches an active exclusion still shows
        on the leaderboard, but doesn&apos;t count toward the entry count / pot, and the public leaderboard is capped at
        the eCount. Exclusions apply when an entry is created — flip existing entries with the eCount toggle on the
        Entries tab.
      </p>
      <AdminBowlTabs active="exclusions" />
      <Flash saved={sp.saved} error={sp.error} />

      <Card title={`Excluded-email entries (${boardEntries.length})`}>
        <ExclusionPicksBoard entries={boardEntries} games={games} />
      </Card>

      <div className="mx-auto max-w-3xl">
      <Section
        title="Row number exclusions"
        kind="rownum"
        placeholder="e.g. 7"
        inputType="number"
        rows={(rownums ?? []).map((r) => ({
          key: String(r.rownum),
          label: `Row ${r.rownum}`,
          active: r.active as boolean,
          note: r.note as string | null,
          created: r.created_at as string,
        }))}
      />
      <Section
        title="Email exclusions"
        kind="email"
        placeholder="name@example.com"
        inputType="email"
        rows={(emails ?? []).map((r) => ({
          key: r.email as string,
          label: r.email as string,
          active: r.active as boolean,
          note: r.note as string | null,
          created: r.created_at as string,
        }))}
        extra={
          <form action={importPickemExclusions}>
            <button className={btnGhostCls}>Copy from Pick&apos;em</button>
          </form>
        }
      />
      </div>
    </div>
  );
}

function Section({
  title,
  kind,
  placeholder,
  inputType,
  rows,
  extra,
}: {
  title: string;
  kind: "rownum" | "email";
  placeholder: string;
  inputType: string;
  rows: { key: string; label: string; active: boolean; note: string | null; created: string }[];
  extra?: React.ReactNode;
}) {
  return (
    <Card title={title} action={extra}>
      <form action={addBowlExclusion} className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="kind" value={kind} />
        <div>
          <label className={labelCls}>{kind === "rownum" ? "Row number" : "Email"}</label>
          <input name="value" type={inputType} required placeholder={placeholder} className={`${inputCls} ${kind === "rownum" ? "w-28" : "w-64"}`} />
        </div>
        <div className="min-w-[160px] flex-1">
          <label className={labelCls}>Note</label>
          <input name="note" placeholder="Optional" className={inputCls} />
        </div>
        <button className={btnCls}>Add</button>
      </form>
      <div className="divide-y divide-edge rounded-lg border border-edge">
        {rows.length === 0 && <p className="px-4 py-3 text-sm text-muted">None yet.</p>}
        {rows.map((r) => (
          <div key={r.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{r.label}</p>
              <p className="text-[11px] text-muted">
                {r.note ? `${r.note} · ` : ""}added {formatShortDate(r.created)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <form action={toggleBowlExclusion}>
                <input type="hidden" name="kind" value={kind} />
                <input type="hidden" name="value" value={r.key} />
                <button className={`rounded px-2 py-0.5 text-xs font-semibold uppercase ${r.active ? "bg-alive/15 text-alive" : "bg-edge text-muted"}`}>
                  {r.active ? "Active" : "Inactive"}
                </button>
              </form>
              <form action={deleteBowlExclusion}>
                <input type="hidden" name="kind" value={kind} />
                <input type="hidden" name="value" value={r.key} />
                <button className="text-xs font-medium text-dead hover:underline">Delete</button>
              </form>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
