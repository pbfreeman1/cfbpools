import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import {
  fetchBowlLeaderboard,
  getBowlGames,
  getBowlPoolSummary,
  getBowlSettings,
} from "@/lib/bowlData";
import { money } from "@/lib/bowl";
import BowlLeaderboard from "./BowlLeaderboard";
import { BowlHeader, BowlTabs } from "../components/BowlBits";

export const metadata = { title: "Leaderboard — Bowl Pick'em | CFBPools" };

export default async function BowlLeaderboardPage() {
  const supabase = await createClient();
  const settings = await getBowlSettings(supabase);
  const [games, rows, summary] = await Promise.all([
    getBowlGames(supabase, settings.season),
    fetchBowlLeaderboard(supabase, settings.season),
    getBowlPoolSummary(supabase, settings.season),
  ]);

  const champ = games.find((g) => g.round === "cfp_final");
  const showTiebreakers = champ ? new Date(champ.kickoffTime).getTime() <= Date.now() : false;
  const allFinal = summary.gamesIncluded > 0 && summary.gamesFinal === summary.gamesIncluded;
  const live = games.filter((g) => g.status === "in_progress").length;

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-10 sm:max-w-xl md:max-w-3xl">
      <BowlHeader
        title={allFinal ? "Final Standings" : "Leaderboard"}
        subtitle="Tap any entry to see its picks. Picks stay hidden until each game kicks off."
      />
      <BowlTabs active="leaderboard" />

      <section className="mb-5 grid grid-cols-3 gap-2 text-center">
        <Stat value={String(summary.ecount)} label="Entries" />
        <Stat value={`${summary.gamesFinal}/${summary.gamesIncluded}`} label={live ? `Final · ${live} live` : "Games final"} />
        <Stat value={money(summary.ecount * settings.entryFee)} label="Tentative pot*" />
      </section>

      {rows === null ? (
        <p className="rounded-lg border border-edge bg-surface p-6 text-center text-sm text-muted">
          Couldn&apos;t load the leaderboard — refresh to try again.
        </p>
      ) : (
        <BowlLeaderboard
          season={settings.season}
          initialRows={rows}
          games={games}
          showTiebreakers={showTiebreakers}
        />
      )}

      <p className="mt-6 text-[11px] text-muted">
        Ranked by points, then — once the National Championship is final — by closest tiebreaker.
        Max = the most points an entry can still finish with. *Pot is tentative pending collection of
        all entry fees. <Link href="/bowl/rules" className="text-bowl-300 hover:underline">Full rules</Link>
      </p>
    </main>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-lg border border-edge bg-surface px-2 py-3">
      <p className="font-data text-xl font-bold text-ink">{value}</p>
      <p className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">{label}</p>
    </div>
  );
}
