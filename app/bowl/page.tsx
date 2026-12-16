import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import {
  fetchBowlLeaderboard,
  getBowlGames,
  getBowlPoolSummary,
  getBowlSettings,
} from "@/lib/bowlData";
import { effectiveDeadline, isPickable, money, showsPlace, type BowlGame, type BowlLeaderboardRow } from "@/lib/bowl";
import { etDateKey, formatDeadline, formatKickoff, formatTimeOnly } from "@/lib/formatDate";
import CountdownTimer from "@/app/components/CountdownTimer";
import { BowlHeader, BowlLogo, BowlTabs, StatusTag, TeamLogo } from "./components/BowlBits";
import OwnBowlEntryPicks from "./components/OwnBowlEntryPicks";

export const metadata = { title: "Bowl Pick'em | CFBPools" };

type OwnEntry = { id: string; entry_name: string; tiebreaker: number | null; paid: boolean; created_at: string };

export default async function BowlHomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const settings = await getBowlSettings(supabase);
  const [games, summary] = await Promise.all([
    getBowlGames(supabase, settings.season),
    getBowlPoolSummary(supabase, settings.season),
  ]);

  const now = Date.now();
  const deadline = effectiveDeadline(settings, games);
  const pastDeadline = deadline ? new Date(deadline).getTime() <= now : false;
  const entriesOpen = settings.signupsOpen && !pastDeadline;
  const allFinal = summary.gamesIncluded > 0 && summary.gamesFinal === summary.gamesIncluded;

  let entries: OwnEntry[] = [];
  const picksByEntry = new Map<string, Record<string, string>>();
  const boardById = new Map<string, BowlLeaderboardRow>();
  let rankCounts = new Map<number, number>();
  if (user) {
    const { data } = await supabase
      .from("bowl_entries")
      .select("id, entry_name, tiebreaker, paid, created_at")
      .eq("season", settings.season)
      .eq("user_id", user.id)
      .order("created_at");
    entries = (data ?? []) as OwnEntry[];
    if (entries.length) {
      const [{ data: pickRows }, board] = await Promise.all([
        supabase.from("bowl_picks").select("entry_id, game_id, team_id").in("entry_id", entries.map((e) => e.id)),
        fetchBowlLeaderboard(supabase, settings.season),
      ]);
      (pickRows ?? []).forEach((p) => {
        const m = picksByEntry.get(p.entry_id as string) ?? {};
        m[p.game_id as string] = p.team_id as string;
        picksByEntry.set(p.entry_id as string, m);
      });
      (board ?? []).forEach((r) => r.isOwn && boardById.set(r.entryId, r));
      rankCounts = new Map();
      (board ?? []).forEach((r) => rankCounts.set(r.rank, (rankCounts.get(r.rank) ?? 0) + 1));
    }
  }
  const canAddEntry = Boolean(user) && entriesOpen && entries.length < settings.maxEntriesPerUser;
  const openGames = games.filter((g) => isPickable(g, now));

  // Today's slate (ET), else the next game day.
  const todayKey = etDateKey(new Date());
  const upcomingDayKey = games.map((g) => etDateKey(g.kickoffTime)).find((k) => k >= todayKey);
  const spotlight = upcomingDayKey ? games.filter((g) => etDateKey(g.kickoffTime) === upcomingDayKey) : [];

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-10 sm:max-w-xl md:max-w-3xl">
      <Link href="/" className="mb-4 inline-block text-sm text-bowl-400 hover:underline">
        &larr; All pools
      </Link>
      <BowlHeader
        eyebrow={`${settings.season}–${String(settings.season + 1).slice(2)} Bowl Season`}
        title="Bowl Pick'em"
        subtitle="Pick every bowl game straight up and every Playoff game against the spread. Most points wins."
      />
      <BowlTabs active="home" />

      {settings.announcement && (
        <div className="mb-5 rounded-xl border border-gold-500/40 bg-gold-500/10 px-4 py-3 text-sm text-ink">
          <p className="mb-0.5 text-[11px] font-bold uppercase tracking-wide text-gold-300">Pool update</p>
          {settings.announcement}
        </div>
      )}

      {/* Status card */}
      <section className="mb-5 overflow-hidden rounded-xl border-2 border-bowl-500/40 bg-surface shadow-[0_0_50px_-20px_rgba(148,112,255,0.5)]">
        <div className="flex items-center justify-between gap-2 border-b border-edge px-4 py-3">
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-ink">Pool status</h2>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
              allFinal
                ? "bg-gold-500/15 text-gold-300"
                : entriesOpen
                  ? "bg-alive/15 text-alive"
                  : pastDeadline
                    ? "bg-bowl-500/15 text-bowl-300"
                    : "bg-edge text-muted"
            }`}
          >
            {allFinal ? "Final" : entriesOpen ? "Entries open" : pastDeadline ? "In progress" : "Opening soon"}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2 p-4 text-center">
          <Stat value={String(summary.ecount)} label="Entries" />
          <Stat value={`${summary.gamesFinal}/${summary.gamesIncluded}`} label="Games final" />
          <Stat value={money(summary.ecount * settings.entryFee)} label="Tentative pot*" />
        </div>
        {entriesOpen && deadline && (
          <div className="px-4 pb-4">
            <CountdownTimer target={deadline} label="Entries close in" />
            <p className="mt-2 text-center text-xs text-muted">
              Deadline <span className="font-semibold text-ink">{formatDeadline(deadline)}</span> · ${settings.entryFee}{" "}
              per entry · up to {settings.maxEntriesPerUser} per person
            </p>
          </div>
        )}
        {!settings.signupsOpen && !pastDeadline && (
          <p className="px-4 pb-4 text-center text-xs text-muted">
            Entries open once the bowl matchups are announced and loaded.
          </p>
        )}
      </section>

      {/* CTA */}
      {!user ? (
        <div className="mb-6 rounded-xl border border-edge bg-surface p-4 text-center">
          <p className="mb-3 text-sm text-muted">Log in or create a free account to enter and make your picks.</p>
          <div className="flex justify-center gap-2">
            <Link href="/login" className="rounded-md bg-bowl-500 px-4 py-2 text-sm font-semibold text-white hover:bg-bowl-600">
              Log in
            </Link>
            <Link href="/signup" className="rounded-md border border-edge px-4 py-2 text-sm font-semibold text-ink hover:bg-surface-hover">
              Sign up
            </Link>
          </div>
        </div>
      ) : canAddEntry ? (
        <Link
          href="/bowl/entries/new"
          className="mb-6 block rounded-xl bg-bowl-500 px-4 py-4 text-center font-display text-base font-bold uppercase tracking-wide text-white shadow-lg shadow-bowl-500/25 transition hover:bg-bowl-600"
        >
          {entries.length === 0 ? "+ Create my entry" : `+ Add entry ${entries.length + 1} of ${settings.maxEntriesPerUser}`}
        </Link>
      ) : null}

      {/* Your entries */}
      {user && entries.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Your entries</h2>
          <div className="flex flex-col gap-2">
            {entries.map((e) => {
              const row = boardById.get(e.id);
              const picks = picksByEntry.get(e.id) ?? {};
              const missing = openGames.filter((g) => !picks[g.id]).length;
              const tied = row ? (rankCounts.get(row.rank) ?? 0) > 1 : false;
              return (
                <div key={e.id} className="rounded-xl border border-edge bg-surface p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{e.entry_name}</p>
                      <p className="text-[11px] text-muted">
                        Entered {formatKickoff(e.created_at)} · TB {e.tiebreaker ?? "—"}
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {missing > 0 ? (
                          <span className="rounded bg-dead/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-dead">
                            {missing} pick{missing === 1 ? "" : "s"} needed
                          </span>
                        ) : openGames.length > 0 ? (
                          <span className="rounded bg-alive/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-alive">
                            All picks in
                          </span>
                        ) : null}
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            e.paid ? "bg-alive/15 text-alive" : "bg-gold-500/15 text-gold-300"
                          }`}
                          title={e.paid ? "Entry fee received" : `Venmo $${settings.entryFee} to ${settings.venmoHandle}`}
                        >
                          {e.paid ? "Paid" : "Payment pending"}
                        </span>
                      </div>
                    </div>
                    {row && (
                      <div className="text-right">
                        <p className="font-data text-2xl font-bold leading-none text-ink">{row.points}</p>
                        <p className="text-[10px] uppercase tracking-wide text-muted">
                          pts
                          {showsPlace(row.rank) && (
                            <>
                              {" · "}
                              {tied ? "T" : ""}
                              {row.rank}
                              {ordinal(row.rank)}
                            </>
                          )}
                        </p>
                        {row.livePoints > row.points && (
                          <p className="font-data text-[10px] font-semibold text-alive">+{row.livePoints - row.points} live</p>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    {openGames.length > 0 ? (
                      <Link
                        href={`/bowl/entries/${e.id}`}
                        className={`flex-1 rounded-md px-3 py-2 text-center text-sm font-semibold transition ${
                          missing > 0 ? "bg-bowl-500 text-white hover:bg-bowl-600" : "border border-edge text-ink hover:bg-surface-hover"
                        }`}
                      >
                        {missing > 0 ? "Make picks" : "Edit picks"}
                      </Link>
                    ) : (
                      <span className="flex-1 rounded-md border border-edge px-3 py-2 text-center text-sm text-muted">
                        No open games right now
                      </span>
                    )}
                    <OwnBowlEntryPicks games={games} picks={picks} />
                  </div>
                </div>
              );
            })}
          </div>
          {entries.some((e) => !e.paid) && (
            <p className="mt-2 text-xs text-muted">
              Pay ${settings.entryFee} per entry on Venmo to <span className="font-semibold text-ink">{settings.venmoHandle}</span> with
              your entry name in the note. &ldquo;Paid&rdquo; updates once it&apos;s been matched.
            </p>
          )}
        </section>
      )}

      {/* Spotlight day */}
      {spotlight.length > 0 && (
        <section className="mb-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
              {upcomingDayKey === todayKey ? "Today's games" : "Next up"}
            </h2>
            <Link href="/bowl/games" className="text-xs font-semibold text-bowl-300 hover:underline">
              All games &rarr;
            </Link>
          </div>
          <div className="flex flex-col gap-2">
            {spotlight.map((g) => (
              <MiniGame key={g.id} game={g} />
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-2 sm:grid-cols-3">
        <QuickLink href="/bowl/leaderboard" title="Leaderboard" body="Standings, live points, and everyone's picks after kickoff." />
        <QuickLink href="/bowl/games" title="Games" body="Every bowl with lines, scores, and how the field picked." />
        <QuickLink href="/bowl/rules" title="Rules" body="Scoring, CFP spreads, tiebreaker, and payouts." />
      </div>

      <p className="mt-6 text-[11px] text-muted">*Pot is tentative pending collection of all entry fees.</p>
    </main>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-lg bg-app px-2 py-3">
      <p className="font-data text-xl font-bold text-ink sm:text-2xl">{value}</p>
      <p className="mt-0.5 text-[10px] uppercase tracking-wide text-muted">{label}</p>
    </div>
  );
}

function QuickLink({ href, title, body }: { href: string; title: string; body: string }) {
  return (
    <Link href={href} className="rounded-xl border border-edge bg-surface p-3 transition hover:border-bowl-500/50 hover:bg-surface-hover">
      <p className="font-display text-sm font-bold uppercase tracking-wide text-bowl-300">{title} &rarr;</p>
      <p className="mt-0.5 text-xs text-muted">{body}</p>
    </Link>
  );
}

function MiniGame({ game }: { game: BowlGame }) {
  const scored = game.status !== "scheduled" && game.homeScore !== null && game.awayScore !== null;
  return (
    <div className="flex items-center gap-3 rounded-lg border border-edge bg-surface px-3 py-2">
      <BowlLogo game={game} size={32} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{game.bowlName}</p>
        <p className="flex items-center gap-1.5 truncate text-xs text-muted">
          <TeamLogo team={game.away} size={14} />
          {game.away?.name ?? "TBD"}
          {scored ? ` ${game.awayScore}` : ""} <span className="text-muted">vs</span>
          <TeamLogo team={game.home} size={14} />
          {game.home?.name ?? "TBD"}
          {scored ? ` ${game.homeScore}` : ""}
        </p>
      </div>
      <div className="flex-shrink-0 text-right">
        <StatusTag game={game} />
        {game.status === "scheduled" && <p className="text-[11px] text-muted">{formatTimeOnly(game.kickoffTime)}</p>}
      </div>
    </div>
  );
}
