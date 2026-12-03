import { requireAdmin } from "@/lib/adminAuth";
import { formatShortDate } from "@/lib/formatDate";
import {
  addBowlExclusion,
  deleteBowlExclusion,
  importPickemExclusions,
  toggleBowlExclusion,
} from "@/app/actions/admin-bowl";
import { AdminBowlTabs, Card, Flash, btnCls, btnGhostCls, inputCls, labelCls } from "../AdminBowlBits";

export default async function AdminBowlExclusionsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const { supabase } = await requireAdmin();
  const [{ data: rownums }, { data: emails }] = await Promise.all([
    supabase.from("bowl_rownum_exclusions").select("rownum, active, note, created_at").order("rownum"),
    supabase.from("bowl_admin_emails").select("email, active, note, created_at").order("created_at", { ascending: false }),
  ]);

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-1 font-display text-2xl font-bold uppercase tracking-wide text-bowl-300">Exclusions</h1>
      <p className="mb-4 text-sm text-muted">
        Same eCount rules as Pick&apos;em: an entry whose row number or email matches an active exclusion still shows
        on the leaderboard, but doesn&apos;t count toward the entry count / pot, and the public leaderboard is capped at
        the eCount. Exclusions apply when an entry is created — flip existing entries with the eCount toggle on the
        Entries tab.
      </p>
      <AdminBowlTabs active="exclusions" />
      <Flash saved={sp.saved} error={sp.error} />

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
