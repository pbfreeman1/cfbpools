import { createClient } from "@/lib/supabase/server";
import { formatDeadline } from "@/lib/formatDate";
import { updateTiebreakerSettings } from "@/app/actions/survivor-tiebreaker";
import {
  TIEBREAKER_OPTIONS,
  GUARANTEED_AMOUNTS,
  optionByCode,
  potFigures,
  guaranteedRemaining,
  usd,
} from "@/lib/survivorTiebreaker";

type Owner = { first_name: string | null; last_name: string | null; email: string | null };

type Vote = {
  entry_id: string;
  split_pot: boolean;
  rank_1: string;
  rank_2: string;
  rank_3: string;
  guaranteed_amount: number;
  updated_at: string;
};

// ISO timestamp -> "YYYY-MM-DDTHH:mm" Eastern wall clock, for a
// datetime-local input's default value.
function toEasternLocalInput(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

export default async function AdminSurvivorTiebreakerPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();

  const [{ data: settings }, { data: stats }, { data: entriesData }, { data: votesData }] =
    await Promise.all([
      supabase
        .from("app_settings")
        .select("survivor_tiebreaker_open, survivor_tiebreaker_deadline")
        .single(),
      supabase.from("survivor_pool_stats").select("total_entries, active_entries").single(),
      supabase
        .from("survivor_entries")
        .select(
          `id, entry_name, entry_number, user:profiles!survivor_entries_user_id_fkey(first_name, last_name, email)`
        )
        .eq("status", "active")
        .order("entry_name"),
      supabase
        .from("survivor_tiebreaker_votes")
        .select("entry_id, split_pot, rank_1, rank_2, rank_3, guaranteed_amount, updated_at"),
    ]);

  const entries = (entriesData ?? []).map((e) => ({
    id: e.id as string,
    name: (e.entry_name as string | null) || `Entry ${e.entry_number}`,
    owner: e.user as unknown as Owner | null,
  }));
  const aliveIds = new Set(entries.map((e) => e.id));
  // Only count votes from entries that are still alive.
  const votes = ((votesData ?? []) as Vote[]).filter((v) => aliveIds.has(v.entry_id));
  const voteByEntry = new Map(votes.map((v) => [v.entry_id, v]));

  const figures = potFigures(stats?.total_entries ?? 0, stats?.active_entries ?? 0);
  const deadline = settings?.survivor_tiebreaker_deadline ?? null;

  const splitYes = votes.filter((v) => v.split_pot).length;
  const splitNo = votes.length - splitYes;
  const notVoted = entries.filter((e) => !voteByEntry.has(e.id));

  const optionTally = TIEBREAKER_OPTIONS.map((o) => {
    const first = votes.filter((v) => v.rank_1 === o.code).length;
    const second = votes.filter((v) => v.rank_2 === o.code).length;
    const third = votes.filter((v) => v.rank_3 === o.code).length;
    return { option: o, first, second, third, points: first * 3 + second * 2 + third };
  }).sort((a, b) => b.points - a.points || b.first - a.first);

  const amountTally = GUARANTEED_AMOUNTS.map((amt) => ({
    amt,
    count: votes.filter((v) => v.guaranteed_amount === amt).length,
  }));

  const ownerName = (o: Owner | null) =>
    o ? [o.first_name, o.last_name].filter(Boolean).join(" ") || o.email || "—" : "—";

  const card = "mb-6 rounded-lg border border-edge bg-surface p-4";
  const th = "px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-muted";
  const td = "px-2 py-1.5 text-sm text-ink";

  return (
    <div>
      <h1 className="mb-1 font-display text-2xl font-bold uppercase tracking-wide text-gold-400">
        Survivor Tiebreaker Survey
      </h1>
      <p className="mb-6 text-sm text-muted">
        {figures.alive} alive entries &middot; pot {usd(figures.pot, true)} &middot; split would be{" "}
        {usd(figures.splitEach, true)} each
      </p>

      {params.error && (
        <p className="mb-4 rounded-md bg-dead/10 px-3 py-2 text-sm text-dead">{params.error}</p>
      )}
      {params.saved === "1" && (
        <p className="mb-4 rounded-md bg-alive/10 px-3 py-2 text-sm text-alive">Settings saved.</p>
      )}

      {/* Settings */}
      <form action={updateTiebreakerSettings} className={card}>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">Settings</h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              name="open"
              defaultChecked={!!settings?.survivor_tiebreaker_open}
              className="accent-gold-500"
            />
            Survey open (shows banner on /survivor for alive entries)
          </label>
          <label className="flex flex-col gap-1 text-sm text-ink">
            Deadline (Eastern)
            <input
              type="datetime-local"
              name="deadline"
              defaultValue={deadline ? toEasternLocalInput(deadline) : ""}
              className="rounded-md border border-edge bg-app px-3 py-2 text-sm text-ink"
            />
          </label>
          <button
            type="submit"
            className="rounded-md bg-gold-500 px-4 py-2 text-sm font-semibold text-app transition hover:bg-gold-600"
          >
            Save
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">
          Currently {settings?.survivor_tiebreaker_open ? "open" : "closed"}
          {deadline ? ` · deadline ${formatDeadline(deadline)}` : " · no deadline set"}. Admins can
          still record a vote after the deadline (e.g. one sent by email).
        </p>
      </form>

      {/* Q1 */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
          Q1 — Split the pot ({votes.length}/{entries.length} voted)
        </h2>
        <div className="mb-2 grid grid-cols-3 gap-2 text-center">
          <div>
            <p className="text-xl font-bold text-alive">{splitYes}</p>
            <p className="text-xs text-muted">Yes</p>
          </div>
          <div>
            <p className="text-xl font-bold text-dead">{splitNo}</p>
            <p className="text-xs text-muted">No</p>
          </div>
          <div>
            <p className="text-xl font-bold text-gold-400">{notVoted.length}</p>
            <p className="text-xs text-muted">Not voted</p>
          </div>
        </div>
        <p className="text-sm text-ink">
          {splitNo > 0
            ? "Split is off: at least one entry voted No. The Q2 winner will be played."
            : notVoted.length > 0
              ? `Unanimous so far: ${notVoted.length} entr${notVoted.length === 1 ? "y" : "ies"} still to vote.`
              : "Unanimous Yes: the pot is split."}
        </p>
      </section>

      {/* Q2 */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
          Q2 — Tiebreaker format (3/2/1 points)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr>
                <th className={th}>Option</th>
                <th className={th}>1st</th>
                <th className={th}>2nd</th>
                <th className={th}>3rd</th>
                <th className={th}>Points</th>
              </tr>
            </thead>
            <tbody>
              {optionTally.map((r, i) => (
                <tr key={r.option.code} className="border-t border-edge">
                  <td className={`${td} ${i === 0 && r.points > 0 ? "font-semibold text-gold-400" : ""}`}>
                    {r.option.label}
                  </td>
                  <td className={td}>{r.first}</td>
                  <td className={td}>{r.second}</td>
                  <td className={td}>{r.third}</td>
                  <td className={`${td} font-semibold`}>{r.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Q3 */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
          Q3 — Guaranteed payout amount
        </h2>
        <table className="w-full">
          <tbody>
            {amountTally.map((r) => (
              <tr key={r.amt} className="border-t border-edge first:border-t-0">
                <td className={td}>
                  {usd(r.amt)} each{" "}
                  <span className="text-xs text-muted">
                    ({usd(guaranteedRemaining(figures, r.amt), true)} left to play for)
                  </span>
                </td>
                <td className={`${td} text-right font-semibold`}>{r.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* Not voted */}
      {notVoted.length > 0 && (
        <section className={card}>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
            Still to vote ({notVoted.length})
          </h2>
          <ul className="mb-3 text-sm text-ink">
            {notVoted.map((e) => (
              <li key={e.id}>
                {e.name} <span className="text-muted">— {ownerName(e.owner)}</span>
              </li>
            ))}
          </ul>
          <p className="mb-1 text-xs text-muted">Emails (for a reminder BCC):</p>
          <p className="select-all break-all rounded-md bg-app px-3 py-2 font-data text-xs text-ink">
            {notVoted
              .map((e) => e.owner?.email)
              .filter(Boolean)
              .join(", ")}
          </p>
        </section>
      )}

      {/* Every vote */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">All entries</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px]">
            <thead>
              <tr>
                <th className={th}>Entry</th>
                <th className={th}>Owner</th>
                <th className={th}>Split</th>
                <th className={th}>1st</th>
                <th className={th}>2nd</th>
                <th className={th}>3rd</th>
                <th className={th}>Amount</th>
                <th className={th}>Voted</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const v = voteByEntry.get(e.id);
                return (
                  <tr key={e.id} className="border-t border-edge">
                    <td className={td}>{e.name}</td>
                    <td className={`${td} text-muted`}>{ownerName(e.owner)}</td>
                    {v ? (
                      <>
                        <td className={`${td} ${v.split_pot ? "text-alive" : "text-dead"}`}>
                          {v.split_pot ? "Yes" : "No"}
                        </td>
                        <td className={td}>{optionByCode(v.rank_1)?.short}</td>
                        <td className={td}>{optionByCode(v.rank_2)?.short}</td>
                        <td className={td}>{optionByCode(v.rank_3)?.short}</td>
                        <td className={td}>{usd(v.guaranteed_amount)}</td>
                        <td className={`${td} text-xs text-muted`}>{formatDeadline(v.updated_at)}</td>
                      </>
                    ) : (
                      <td colSpan={6} className={`${td} text-gold-400`}>
                        Not voted
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
