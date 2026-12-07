import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { effectiveDeadline } from "@/lib/bowl";
import BowlEntryForm from "../../components/BowlEntryForm";
import { BowlHeader } from "../../components/BowlBits";

export const metadata = { title: "New Entry — Bowl Pick'em | CFBPools" };

export default async function NewBowlEntryPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const settings = await getBowlSettings(supabase);
  const [games, { count }] = await Promise.all([
    getBowlGames(supabase, settings.season),
    supabase
      .from("bowl_entries")
      .select("id", { count: "exact", head: true })
      .eq("season", settings.season)
      .eq("user_id", user.id),
  ]);
  const deadline = effectiveDeadline(settings, games);
  const pastDeadline = deadline ? new Date(deadline).getTime() <= Date.now() : false;
  const atMax = (count ?? 0) >= settings.maxEntriesPerUser;

  let closedMessage: string | null = null;
  if (!settings.signupsOpen) closedMessage = "Entries aren't open yet — check back once the bowl matchups are set.";
  else if (pastDeadline) closedMessage = "The entry deadline has passed — bowl season is underway.";
  else if (atMax)
    closedMessage = `You already have the maximum of ${settings.maxEntriesPerUser} entries. You can still edit them from the Bowl Pick'em home page.`;

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-10 sm:max-w-xl md:max-w-3xl">
      <Link href="/bowl" className="mb-4 inline-block text-sm text-bowl-400 hover:underline">
        &larr; Bowl Pick&apos;em
      </Link>
      <BowlHeader title="New Entry" subtitle={`Entry ${(count ?? 0) + 1} of ${settings.maxEntriesPerUser} · $${settings.entryFee} via Venmo`} />
      {closedMessage ? (
        <div className="rounded-lg border border-dashed border-bowl-500/40 bg-bowl-500/5 px-4 py-6 text-center">
          <p className="text-sm text-ink">{closedMessage}</p>
          <Link href="/bowl" className="mt-3 inline-block text-sm font-semibold text-bowl-400 hover:underline">
            Back to Bowl Pick&apos;em
          </Link>
        </div>
      ) : (
        <BowlEntryForm
          mode="new"
          season={settings.season}
          games={games}
          nameLocked={false}
          deadline={deadline}
          entryFee={settings.entryFee}
          venmoHandle={settings.venmoHandle}
          cfpLinesNote={settings.cfpLinesNote}
        />
      )}
    </main>
  );
}
