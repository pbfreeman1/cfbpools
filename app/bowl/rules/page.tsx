import { createClient } from "@/lib/supabase/server";
import { getBowlGames, getBowlRounds, getBowlSettings } from "@/lib/bowlData";
import { effectiveDeadline } from "@/lib/bowl";
import { formatKickoff, formatLongDate } from "@/lib/formatDate";
import { BowlHeader, BowlTabs } from "../components/BowlBits";

export const metadata = { title: "Rules — Bowl Pick'em | CFBPools" };

export default async function BowlRulesPage() {
  const supabase = await createClient();
  const settings = await getBowlSettings(supabase);
  const [games, rounds] = await Promise.all([getBowlGames(supabase, settings.season), getBowlRounds(supabase)]);
  const deadline = effectiveDeadline(settings, games);
  const first = games[0];
  const last = games[games.length - 1];

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-10 sm:max-w-xl md:max-w-3xl">
      <BowlHeader title="Official Rules" subtitle={`${settings.season}–${String(settings.season + 1).slice(2)} Bowl Pick'em Pool`} />
      <BowlTabs active="rules" />

      <div className="flex flex-col gap-4 text-sm leading-relaxed text-ink">
        <Section title="Entry">
          <li>
            Entry fee is <b>${settings.entryFee}</b> per entry via Venmo to <b>{settings.venmoHandle}</b>. Please put your
            entry name in the Venmo note.
          </li>
          <li>You may have up to <b>{settings.maxEntriesPerUser}</b> entries per person.</li>
          {deadline && (
            <li>
              Deadline to enter: <b>{formatKickoff(deadline)}</b>
              {first && !settings.entryDeadlineOverride ? <> — kickoff of the {first.bowlName}</> : null}.
            </li>
          )}
          <li>
            You can still enter after bowl games have started, up until the deadline. Games that have already kicked
            off can&apos;t be picked and count as a loss (0 points) for late entries.
          </li>
          <li>You need a CFBPools.com account to enter. Every open game, plus the tiebreaker, must be picked to submit.</li>
        </Section>

        <Section title="Picking">
          <li>
            For all non–College Football Playoff games, pick the <b>straight-up winner</b> — whoever scores more points.
          </li>
          <li>
            For all College Football Playoff games, pick the <b>against-the-spread winner</b> — the team that covers the
            Vegas line set for that game.
          </li>
          <li>Each pick locks at that game&apos;s kickoff. Until then you can change it as often as you like.</li>
          <li>
            After each round of the Playoff, the site opens picks for the next round. Log back in and make those picks —
            every entrant gets an email when a new round is ready. A game you don&apos;t pick counts as a loss (0 points).
          </li>
          {settings.cfpLinesNote && <li>{settings.cfpLinesNote}</li>}
        </Section>

        <Section title="Points">
          <li className="list-none">
            <div className="mt-1 overflow-hidden rounded-lg border border-edge">
              {rounds.map((r) => (
                <div key={r.round} className="flex items-center justify-between border-b border-edge px-3 py-2 last:border-0">
                  <span>{r.round === "bowl" ? "Non-CFP bowl games" : r.label}</span>
                  <span className="font-data font-bold text-bowl-300">
                    {r.points} pt{r.points === 1 ? "" : "s"}
                    <span className="ml-2 text-[11px] font-normal text-muted">{r.isAts ? "ATS" : "straight up"}</span>
                  </span>
                </div>
              ))}
            </div>
          </li>
          <li>The entry with the most points at the end of bowl season wins.</li>
        </Section>

        <Section title="Tiebreaker">
          <li>
            All ties are settled by the total points scored in the College Football Playoff National Championship —
            closest guess wins.
          </li>
          <li>Your tiebreaker can be changed until the entry deadline.</li>
        </Section>

        <Section title="Schedule & payouts">
          {first && last && (
            <li>
              The pool includes <b>{games.length}</b> games, starting {formatLongDate(first.kickoffTime)} with the{" "}
              {first.bowlName} and ending {formatLongDate(last.kickoffTime)} with the {last.bowlName}.
            </li>
          )}
          {settings.payoutNote && <li>{settings.payoutNote}</li>}
          <li>Leaderboard entry count and pot are tentative until all entry fees are collected.</li>
        </Section>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-edge bg-surface p-4">
      <h2 className="mb-2 font-display text-base font-bold uppercase tracking-wide text-bowl-300">{title}</h2>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-bowl-500">{children}</ul>
    </section>
  );
}
