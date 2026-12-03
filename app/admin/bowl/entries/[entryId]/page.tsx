import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/adminAuth";
import { getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { formatKickoff } from "@/lib/formatDate";
import { updateBowlEntryAdmin, deleteBowlEntryAdmin } from "@/app/actions/admin-bowl";
import BowlEntryForm from "@/app/bowl/components/BowlEntryForm";
import { AdminBowlTabs, Card, Flash, btnCls, inputCls, labelCls } from "../../AdminBowlBits";
import ConfirmButton from "../../ConfirmButton";

export default async function AdminBowlEntryPage({
  params,
  searchParams,
}: {
  params: Promise<{ entryId: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { entryId } = await params;
  const sp = await searchParams;
  const { supabase } = await requireAdmin();

  const { data: entry } = await supabase
    .from("bowl_entries")
    .select(
      "id, season, entry_name, entrant_email, tiebreaker, paid, paid_at, is_ecount_eligible, rownum, source, admin_note, created_at, user:profiles!bowl_entries_user_id_fkey(first_name, last_name, email)"
    )
    .eq("id", entryId)
    .maybeSingle();
  if (!entry) notFound();

  const settings = await getBowlSettings(supabase);
  const [games, { data: pickRows }, { data: pickLog }, { data: entryLog }] = await Promise.all([
    getBowlGames(supabase, entry.season as number),
    supabase.from("bowl_picks").select("game_id, team_id").eq("entry_id", entryId),
    supabase
      .from("bowl_picks_log")
      .select("game_id, team_id, version, changed_at, changed_by")
      .eq("entry_id", entryId)
      .gt("version", 1)
      .order("changed_at", { ascending: false })
      .limit(50),
    supabase
      .from("bowl_entries_log")
      .select("entry_name, tiebreaker, version, changed_at")
      .eq("entry_id", entryId)
      .order("version", { ascending: false })
      .limit(20),
  ]);
  const picks: Record<string, string> = {};
  (pickRows ?? []).forEach((p) => (picks[p.game_id as string] = p.team_id as string));
  const owner = entry.user as unknown as { first_name: string | null; last_name: string | null; email: string | null } | null;
  const gameById = new Map(games.map((g) => [g.id, g]));
  const teamName = (gameId: string, teamId: string) => {
    const g = gameById.get(gameId);
    return (g?.home?.id === teamId ? g?.home?.name : g?.away?.name) ?? "?";
  };

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/admin/bowl/entries" className="mb-3 inline-block text-sm text-bowl-300 hover:underline">
        &larr; Entries
      </Link>
      <h1 className="mb-1 font-display text-2xl font-bold uppercase tracking-wide text-ink">{entry.entry_name as string}</h1>
      <p className="mb-4 text-sm text-muted">
        Row {entry.rownum as number} · {owner ? `${owner.first_name ?? ""} ${owner.last_name ?? ""}`.trim() || owner.email : "No linked account"} ·{" "}
        {owner?.email ?? (entry.entrant_email as string | null) ?? "no email"} · created {formatKickoff(entry.created_at as string)}
        {entry.source === "admin" ? " by admin" : ""}
      </p>
      <AdminBowlTabs active="entries" />
      <Flash saved={sp.saved} error={sp.error} />

      <Card title="Entry details">
        <form action={updateBowlEntryAdmin} className="grid gap-3 sm:grid-cols-4">
          <input type="hidden" name="id" value={entryId} />
          <div className="sm:col-span-2">
            <label className={labelCls}>Entry name</label>
            <input name="entry_name" defaultValue={entry.entry_name as string} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Tiebreaker</label>
            <input name="tiebreaker" type="number" min={0} max={200} defaultValue={(entry.tiebreaker as number | null) ?? ""} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Contact email (unlinked entries)</label>
            <input name="entrant_email" defaultValue={(entry.entrant_email as string | null) ?? ""} className={inputCls} />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="paid" defaultChecked={entry.paid as boolean} className="h-4 w-4 accent-bowl-500" />
            Paid{entry.paid_at ? <span className="text-xs text-muted">({formatKickoff(entry.paid_at as string)})</span> : null}
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="is_ecount_eligible" defaultChecked={entry.is_ecount_eligible as boolean} className="h-4 w-4 accent-bowl-500" />
            Counts toward eCount
          </label>
          <div className="sm:col-span-2">
            <label className={labelCls}>Admin note (private)</label>
            <input name="admin_note" defaultValue={(entry.admin_note as string | null) ?? ""} className={inputCls} />
          </div>
          <div className="flex items-center gap-3 sm:col-span-4">
            <button className={btnCls}>Save details</button>
          </div>
        </form>
        <form action={deleteBowlEntryAdmin} className="mt-3 border-t border-edge pt-3">
          <input type="hidden" name="id" value={entryId} />
          <ConfirmButton
            message={`Delete "${entry.entry_name}" and all its picks? This can't be undone.`}
            className="text-sm font-medium text-dead hover:underline"
          >
            Delete entry
          </ConfirmButton>
        </form>
      </Card>

      <Card title="Picks (admin override — every game editable, no email sent)">
        <BowlEntryForm
          mode="edit"
          season={entry.season as number}
          games={games}
          entryId={entryId}
          initialName={entry.entry_name as string}
          initialTiebreaker={entry.tiebreaker as number | null}
          initialPicks={picks}
          nameLocked={false}
          deadline={null}
          entryFee={settings.entryFee}
          venmoHandle={settings.venmoHandle}
          cfpLinesNote={null}
          adminOverride
          backHref="/admin/bowl/entries"
        />
      </Card>

      <Card title="Audit trail">
        {(pickLog ?? []).length === 0 && (entryLog ?? []).length <= 1 ? (
          <p className="text-sm text-muted">No edits since the entry was created.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-xs">
            {(entryLog ?? [])
              .filter((l) => (l.version as number) > 1)
              .map((l, i) => (
                <li key={`e${i}`} className="text-muted">
                  {formatKickoff(l.changed_at as string)} — name/tiebreaker → <span className="text-ink">{l.entry_name as string}</span> / TB{" "}
                  {(l.tiebreaker as number | null) ?? "—"}
                </li>
              ))}
            {(pickLog ?? []).map((l, i) => (
              <li key={`p${i}`} className="text-muted">
                {formatKickoff(l.changed_at as string)} — {gameById.get(l.game_id as string)?.bowlName ?? "game"}: changed to{" "}
                <span className="text-ink">{teamName(l.game_id as string, l.team_id as string)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
