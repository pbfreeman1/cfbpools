import Link from "next/link";
import { requireAdmin } from "@/lib/adminAuth";
import { createBowlEntryAdmin } from "@/app/actions/admin-bowl";
import { AdminBowlTabs, Card, Flash, btnCls, inputCls, labelCls } from "../../AdminBowlBits";

export default async function NewAdminBowlEntryPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const sp = await searchParams;
  await requireAdmin();
  return (
    <div className="mx-auto max-w-2xl">
      <Link href="/admin/bowl/entries" className="mb-3 inline-block text-sm text-bowl-300 hover:underline">
        &larr; Entries
      </Link>
      <h1 className="mb-4 font-display text-2xl font-bold uppercase tracking-wide text-bowl-300">New entry (admin)</h1>
      <AdminBowlTabs active="entries" />
      <Flash error={sp.error} />
      <Card title="Entry">
        <p className="mb-3 text-sm text-muted">
          For someone who paid but can&apos;t enter themselves, or a house entry. Admin entries skip the deadline,
          signup and 3-entry checks but still get a row number and the exclusion rules. You&apos;ll make the picks on
          the next screen.
        </p>
        <form action={createBowlEntryAdmin} className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={labelCls}>Entry name</label>
            <input name="entry_name" required maxLength={40} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Email</label>
            <input name="email" type="email" className={inputCls} placeholder="optional" />
          </div>
          <div>
            <label className={labelCls}>Tiebreaker</label>
            <input name="tiebreaker" type="number" min={0} max={200} className={inputCls} />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="link_account" defaultChecked className="h-4 w-4 accent-bowl-500" />
            Link to their CFBPools account (by email) so they can see/edit it
          </label>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" name="paid" className="h-4 w-4 accent-bowl-500" />
            Already paid
          </label>
          <div className="sm:col-span-2">
            <label className={labelCls}>Admin note</label>
            <input name="admin_note" className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <button className={btnCls}>Create entry &amp; make picks</button>
          </div>
        </form>
      </Card>
    </div>
  );
}
