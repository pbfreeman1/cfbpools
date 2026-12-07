import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { formatDeadline } from "@/lib/formatDate";
import { ELIMINATOR_SLATES, potFigures } from "@/lib/survivorTiebreaker";
import TiebreakerVoteForm, { type ExistingVote } from "./TiebreakerVoteForm";

export default async function SurvivorTiebreakerPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: settings }, { data: stats }, { data: entriesData }] = await Promise.all([
    supabase
      .from("app_settings")
      .select("survivor_tiebreaker_open, survivor_tiebreaker_deadline")
      .single(),
    supabase.from("survivor_pool_stats").select("total_entries, active_entries").single(),
    supabase
      .from("survivor_entries")
      .select("id, entry_number, entry_name")
      .eq("user_id", user.id)
      .eq("status", "active")
      .order("entry_number"),
  ]);
  const entries = entriesData ?? [];

  const { data: votesData } = entries.length
    ? await supabase
        .from("survivor_tiebreaker_votes")
        .select("entry_id, split_pot, rank_1, rank_2, rank_3, guaranteed_amount, updated_at")
        .in(
          "entry_id",
          entries.map((e) => e.id)
        )
    : { data: [] };
  const voteByEntry = new Map((votesData ?? []).map((v) => [v.entry_id, v]));

  const figures = potFigures(stats?.total_entries ?? 0, stats?.active_entries ?? 0);
  const deadline = settings?.survivor_tiebreaker_deadline ?? null;
  const deadlinePassed = deadline ? new Date() > new Date(deadline) : false;
  const isOpen = !!settings?.survivor_tiebreaker_open && !deadlinePassed;

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-12 sm:max-w-xl md:max-w-3xl">
      <Link href="/survivor" className="mb-4 inline-block text-sm text-gold-400 hover:underline">
        &larr; Back to pool home
      </Link>
      <h1 className="mb-1 font-display text-3xl font-bold uppercase tracking-wide text-gold-400">
        Tiebreaker Survey
      </h1>
      <p className="mb-6 text-sm text-muted">
        Congrats on surviving the whole SEC season! {figures.alive} entries are still standing, so
        the remaining entries decide how the pool finishes.
        {deadline && (
          <>
            {" "}
            Voting {deadlinePassed ? "closed" : "closes"}{" "}
            <span className="font-semibold text-ink">{formatDeadline(deadline)}</span>.
          </>
        )}
      </p>

      {params.error && (
        <p className="mb-4 rounded-md bg-dead/10 px-3 py-2 text-sm text-dead">{params.error}</p>
      )}
      {params.saved === "1" && (
        <p className="mb-4 rounded-md bg-alive/10 px-3 py-2 text-sm text-alive">
          Vote saved. You can change it any time before the deadline.
        </p>
      )}

      {entries.length === 0 ? (
        <div className="rounded-lg border border-edge bg-surface p-4 text-sm text-muted">
          Only entries still alive after the SEC Championship can vote in the tiebreaker survey.
        </div>
      ) : !settings?.survivor_tiebreaker_open && voteByEntry.size === 0 ? (
        <div className="rounded-lg border border-edge bg-surface p-4 text-sm text-muted">
          The tiebreaker survey isn&apos;t open yet. You&apos;ll get an email when it is.
        </div>
      ) : (
        <>
          {!isOpen && (
            <p className="mb-4 rounded-md border border-edge bg-surface px-3 py-2 text-sm text-muted">
              Voting is closed. Your submitted vote is shown below.
            </p>
          )}

          {entries.map((entry) => {
            const vote = voteByEntry.get(entry.id);
            const existing: ExistingVote | null = vote
              ? {
                  split_pot: vote.split_pot,
                  rank_1: vote.rank_1,
                  rank_2: vote.rank_2,
                  rank_3: vote.rank_3,
                  guaranteed_amount: vote.guaranteed_amount,
                }
              : null;
            return (
              <section key={entry.id} className="mb-8">
                <div className="mb-3 flex items-baseline justify-between gap-3">
                  <h2 className="text-lg font-semibold text-ink">
                    {entry.entry_name || `Entry ${entry.entry_number}`}
                  </h2>
                  <span
                    className={
                      vote ? "text-xs font-medium text-alive" : "text-xs font-medium text-gold-400"
                    }
                  >
                    {vote ? `Voted ${formatDeadline(vote.updated_at)}` : "Not voted yet"}
                  </span>
                </div>
                {!isOpen && !vote ? (
                  <p className="rounded-md border border-edge bg-surface px-3 py-2 text-sm text-muted">
                    No vote was submitted for this entry.
                  </p>
                ) : (
                  <TiebreakerVoteForm
                    entryId={entry.id}
                    figures={figures}
                    existing={existing}
                    readOnly={!isOpen}
                  />
                )}
              </section>
            );
          })}

          {/* Format details */}
          <section id="formats" className="mb-6 scroll-mt-6 rounded-lg border border-edge bg-surface p-4 text-sm">
            <h2 className="mb-2 font-display text-lg font-bold uppercase tracking-wide text-ink">
              How the formats work
            </h2>
            <h3 className="mb-1 font-semibold text-ink">SEC Bowl Eliminator</h3>
            <p className="mb-3 text-muted">
              Think of it as a mini Survivor Pool for bowl season. Bowl season is split into three slates. In each slate, pick one SEC team to win its
              game. If they win, you move on; if they lose, you&apos;re eliminated.{" "}
              <span className="text-ink">
                Miss a pick and you&apos;re eliminated. No auto-picks, no excuses.
              </span>{" "}
              Everyone who
              survives all three slates splits the prize. If every remaining entry loses in the
              same slate, those entries split it.
            </p>
            {ELIMINATOR_SLATES.map((s) => (
              <div key={s.label} className="mb-3">
                <p className="font-medium text-ink">
                  {s.label} <span className="text-muted">({s.dates})</span>
                </p>
                <ul className="list-disc pl-5 text-muted">
                  {s.games.map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
                {s.note && <p className="mt-1 text-xs text-muted">{s.note}</p>}
              </div>
            ))}
            <h3 className="mb-1 mt-4 font-semibold text-ink">SEC Bowl Pick&apos;em</h3>
            <p className="text-muted">
              Pick the straight-up winner of all 12 bowl/CFP games with an SEC team — 1 point
              each. You also make 3 Superpicks, worth 2 points each. Tiebreaker is total points in
              Georgia&apos;s Peach Bowl. Tennessee&apos;s and Texas&apos;s later CFP games
              don&apos;t count. Picks are due before the first kickoff (Alabama, Friday Dec 18).
            </p>
          </section>
        </>
      )}
    </main>
  );
}
