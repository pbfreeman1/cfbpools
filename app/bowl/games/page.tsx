import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getBowlGames, getBowlPickDistribution, getBowlSettings } from "@/lib/bowlData";
import {
  coverTeamId,
  favoriteLine,
  groupByDay,
  isLocked,
  spreadFor,
  type BowlGame,
  type BowlTeam,
} from "@/lib/bowl";
import { formatTimeOnly } from "@/lib/formatDate";
import { BowlHeader, BowlLogo, BowlTabs, RoundBadge, StatusTag, TeamLogo } from "../components/BowlBits";

export const metadata = { title: "Games — Bowl Pick'em | CFBPools" };

export default async function BowlGamesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const { view } = await searchParams;
  const supabase = await createClient();
  const settings = await getBowlSettings(supabase);
  const [games, dist] = await Promise.all([
    getBowlGames(supabase, settings.season),
    getBowlPickDistribution(supabase, settings.season),
  ]);

  const filtered =
    view === "cfp" ? games.filter((g) => g.round !== "bowl") : view === "bowl" ? games.filter((g) => g.round === "bowl") : games;
  const days = groupByDay(filtered);
  const now = Date.now();

  // Land on today (or the next game day) rather than mid-December.
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const anchor = days.find((d) => d.key >= todayKey)?.key;

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-10 sm:max-w-xl md:max-w-3xl">
      <BowlHeader
        title="Games"
        subtitle="Every game in the pool with live scores, lines, and how the field picked once it kicks off."
      />
      <BowlTabs active="games" />

      <div className="mb-4 flex gap-1.5">
        {[
          ["", "All"],
          ["bowl", "Bowls"],
          ["cfp", "Playoff"],
        ].map(([key, label]) => (
          <Link
            key={key}
            href={key ? `/bowl/games?view=${key}` : "/bowl/games"}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              (view ?? "") === key ? "bg-bowl-500 text-white" : "border border-edge text-muted hover:text-ink"
            }`}
          >
            {label}
          </Link>
        ))}
        {anchor && (
          <a href={`#d-${anchor}`} className="ml-auto rounded-full border border-edge px-3 py-1 text-xs font-semibold text-bowl-300">
            Jump to today ↓
          </a>
        )}
      </div>

      <div className="flex flex-col gap-6">
        {days.map((day) => (
          <section key={day.key} id={`d-${day.key}`} className="scroll-mt-4">
            <h2 className="mb-2 font-display text-sm font-semibold uppercase tracking-wide text-muted">{day.label}</h2>
            <div className="flex flex-col gap-3">
              {day.games.map((g) => (
                <GameCard key={g.id} game={g} split={dist[g.id]} locked={isLocked(g, now)} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}

function GameCard({
  game,
  split,
  locked,
}: {
  game: BowlGame;
  split: Record<string, number> | undefined;
  locked: boolean;
}) {
  const total = split ? Object.values(split).reduce((a, b) => a + b, 0) : 0;
  const cover = game.status === "final" ? coverTeamId(game) : null;
  const fav = favoriteLine(game);
  return (
    <article className="rounded-xl border border-edge bg-surface p-3">
      <header className="mb-2 flex items-start gap-3">
        <BowlLogo game={game} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-display text-base font-bold leading-tight text-ink">{game.bowlName}</h3>
            <StatusTag game={game} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <RoundBadge game={game} />
            <span className="text-[11px] text-muted">
              {[formatTimeOnly(game.kickoffTime), game.tv, game.venue ?? game.city].filter(Boolean).join(" · ")}
            </span>
          </div>
        </div>
      </header>

      <div className="flex flex-col gap-1">
        {[game.away, game.home].map((team, i) => (
          <TeamLine
            key={team?.id ?? i}
            game={game}
            team={team}
            pct={team && total > 0 ? Math.round(((split?.[team.id] ?? 0) / total) * 100) : null}
            won={Boolean(team && cover === team.id)}
          />
        ))}
      </div>

      <p className="mt-2 text-[11px] text-muted">
        {!game.home || !game.away
          ? "Matchup TBD"
          : locked
            ? total > 0
              ? `How the field picked · ${total} entries${game.isAts ? " (against the spread)" : ""}`
              : "No picks recorded"
            : `Pick split revealed at kickoff${fav ? ` · Line: ${fav}` : ""}`}
      </p>
    </article>
  );
}

function TeamLine({
  game,
  team,
  pct,
  won,
}: {
  game: BowlGame;
  team: BowlTeam | null;
  pct: number | null;
  won: boolean;
}) {
  const isHome = team && game.home?.id === team.id;
  const seed = isHome ? game.homeSeed : game.awaySeed;
  const score = isHome ? game.homeScore : game.awayScore;
  const showScore = game.status !== "scheduled" && score !== null;
  return (
    <div className="relative overflow-hidden rounded-md bg-app px-2.5 py-2">
      {pct !== null && (
        <div
          className={`absolute inset-y-0 left-0 ${won ? "bg-alive/15" : "bg-bowl-500/15"}`}
          style={{ width: `${pct}%` }}
          aria-hidden="true"
        />
      )}
      <div className="relative flex items-center gap-2">
        <TeamLogo team={team} size={22} />
        {seed && <span className="font-data text-[11px] text-muted">#{seed}</span>}
        <span className={`min-w-0 flex-1 truncate text-sm ${won ? "font-bold text-alive" : "text-ink"}`}>
          {team?.school ?? "TBD"}
          {team && game.isAts && (
            <span className="ml-1.5 font-data text-xs text-gold-300">{spreadFor(game, team.id)}</span>
          )}
        </span>
        {pct !== null && <span className="font-data text-xs font-semibold text-muted">{pct}%</span>}
        {showScore && <span className="w-7 text-right font-data text-base font-bold text-ink">{score}</span>}
      </div>
    </div>
  );
}
