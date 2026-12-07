import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { effectiveDeadline } from "@/lib/bowl";
import BowlEntryForm from "../../components/BowlEntryForm";
import { BowlHeader } from "../../components/BowlBits";

export const metadata = { title: "Edit Entry — Bowl Pick'em | CFBPools" };

export default async function EditBowlEntryPage({
  params,
}: {
  params: Promise<{ entryId: string }>;
}) {
  const { entryId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // RLS: owner (or admin) only — anyone else gets no row back.
  const { data: entry } = await supabase
    .from("bowl_entries")
    .select("id, season, entry_name, tiebreaker, user_id")
    .eq("id", entryId)
    .maybeSingle();
  if (!entry || entry.user_id !== user.id) notFound();

  const settings = await getBowlSettings(supabase);
  const [games, { data: pickRows }] = await Promise.all([
    getBowlGames(supabase, entry.season as number),
    supabase.from("bowl_picks").select("game_id, team_id").eq("entry_id", entryId),
  ]);
  const picks: Record<string, string> = {};
  (pickRows ?? []).forEach((p) => (picks[p.game_id as string] = p.team_id as string));

  const deadline = effectiveDeadline(settings, games);
  const nameLocked = deadline ? new Date(deadline).getTime() <= Date.now() : false;

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-10 sm:max-w-xl md:max-w-3xl">
      <Link href="/bowl" className="mb-4 inline-block text-sm text-bowl-400 hover:underline">
        &larr; Bowl Pick&apos;em
      </Link>
      <BowlHeader title={entry.entry_name as string} subtitle="Edit any pick until that game kicks off." />
      <BowlEntryForm
        mode="edit"
        season={entry.season as number}
        games={games}
        entryId={entryId}
        initialName={entry.entry_name as string}
        initialTiebreaker={entry.tiebreaker as number | null}
        initialPicks={picks}
        nameLocked={nameLocked}
        deadline={deadline}
        entryFee={settings.entryFee}
        venmoHandle={settings.venmoHandle}
        cfpLinesNote={settings.cfpLinesNote}
      />
    </main>
  );
}
