import Link from "next/link";
import { formatWholeUsd } from "@/lib/pickemRollover";
import { createClient } from "@/lib/supabase/server";
import { ENTRY_DEADLINE, weekLabel } from "@/lib/season";
import { formatDeadline } from "@/lib/formatDate";
import CountdownTimer from "@/app/components/CountdownTimer";
import LogoMosaic from "@/app/components/LogoMosaic";
import PoolCardsScroller from "@/app/components/PoolCardsScroller";
import { getBowlPoolSummary, getBowlSettings } from "@/lib/bowlData";

export default async function Home() {
  const supabase = await createClient();

  const { data: stats } = await supabase.from("survivor_pool_stats").select("*").single();
  const deadlinePassed = new Date() > ENTRY_DEADLINE;

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: appSettings } = await supabase
    .from("app_settings")
    .select("current_week_id")
    .single();

  let hasPickemEntry = false;
  let pickemWeekName: string | null = null;
  let pickemEcount = 0;
  let pickemRollover = 0;
  if (appSettings?.current_week_id) {
    const [{ data: pickemWeek }, { data: ecountRow }] = await Promise.all([
      supabase
        .from("schedule")
        .select("week_number, label, league, pickem_rollover_amount")
        .eq("id", appSettings.current_week_id)
        .single(),
      supabase
        .from("pickem_week_ecount")
        .select("ecount")
        .eq("schedule_id", appSettings.current_week_id)
        .maybeSingle(),
    ]);
    pickemWeekName = pickemWeek ? weekLabel(pickemWeek) : null;
    pickemEcount = ecountRow?.ecount ?? 0;
    pickemRollover = pickemWeek?.pickem_rollover_amount ?? 0;

    if (user) {
      const { count } = await supabase
        .from("pickem_entries")
        .select("*", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("schedule_id", appSettings.current_week_id);
      hasPickemEntry = (count ?? 0) > 0;
    }
  }

  // Bowl Pick'em card shows once entries open (or the pool already has
  // entries), so prod stays unchanged until the admin flips signups on.
  const bowlSettings = await getBowlSettings(supabase);
  const bowlSummary = await getBowlPoolSummary(supabase, bowlSettings.season);
  const showBowl = bowlSettings.signupsOpen || bowlSummary.ecount > 0;
  const bowlDeadlinePassed = bowlSummary.entryDeadline
    ? new Date(bowlSummary.entryDeadline).getTime() <= Date.now()
    : false;
  let bowlEntryCount = 0;
  if (showBowl && user) {
    const { count } = await supabase
      .from("bowl_entries")
      .select("id", { count: "exact", head: true })
      .eq("season", bowlSettings.season)
      .eq("user_id", user.id);
    bowlEntryCount = count ?? 0;
  }

  const pickemCtaLabel = hasPickemEntry
    ? `${pickemWeekName ?? ""} Pick'em Home`.trim()
    : "Enter the Pick'em Pool";

  return (
    <main className="relative isolate flex min-h-[100svh] flex-col overflow-hidden bg-app">
      <LogoMosaic conference="SEC" />
      {/* Continuous scrim so the collage stays a visible texture without
          fighting the masthead/subhead for contrast. */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-app/75 via-app/25 to-app/80" />

      <div className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 py-12 sm:px-10">
        {/* Masthead */}
        <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
          <h1 className="font-display text-[clamp(3.25rem,15vw,9rem)] font-bold uppercase leading-[0.9] tracking-tight text-ink drop-shadow-[0_8px_30px_rgba(0,0,0,0.55)]">
            CFB<span className="text-gold-400">Pools</span>
          </h1>
        </div>

        {/* Pool cards */}
        <div className="pb-4">
          <PoolCardsScroller>
            {showBowl && (
              <section className="relative flex h-full flex-col overflow-hidden rounded-xl border-2 border-bowl-500/45 bg-surface/95 p-6 shadow-[0_0_50px_-15px_rgba(148,112,255,0.45)] backdrop-blur-sm">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-ink">
                    Bowl Pick&apos;em
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold uppercase tracking-wide ${
                      bowlDeadlinePassed ? "bg-bowl-500/15 text-bowl-300" : "bg-alive/15 text-alive"
                    }`}
                  >
                    {bowlDeadlinePassed ? "Live" : "Open"}
                  </span>
                </div>
                <p className="mb-5 text-sm text-muted">
                  Pick every bowl game straight up and every Playoff game against the spread. Most
                  points wins.
                </p>
                <div className="mb-5 grid grid-cols-2 gap-2 rounded-lg border border-edge bg-app px-4 py-4 text-center">
                  <div>
                    <p className="font-data text-3xl font-black leading-none tabular-nums text-ink sm:text-4xl">
                      {bowlSummary.ecount}
                    </p>
                    <p className="mt-1.5 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                      Entries
                    </p>
                  </div>
                  <div>
                    <p className="font-data text-3xl font-black leading-none tabular-nums text-ink sm:text-4xl">
                      {bowlSummary.gamesIncluded}
                    </p>
                    <p className="mt-1.5 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                      Games
                    </p>
                  </div>
                </div>
                {!bowlDeadlinePassed && bowlSummary.entryDeadline && (
                  <div className="mb-5">
                    <CountdownTimer target={bowlSummary.entryDeadline} label="Entries close in" />
                  </div>
                )}
                <Link
                  href="/bowl"
                  className="mt-auto block rounded-lg bg-bowl-500 px-6 py-4 text-center font-display text-base font-bold uppercase tracking-wide text-white shadow-lg shadow-bowl-500/20 transition hover:bg-bowl-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-bowl-300 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                >
                  {bowlEntryCount > 0 ? "Bowl Pick'em Home" : bowlDeadlinePassed ? "View Leaderboard" : "Enter the Bowl Pool"}
                </Link>
              </section>
            )}

            {/* SEC Survivor Pool */}
            <section className="relative flex h-full flex-col overflow-hidden rounded-xl border-2 border-gold-500/50 bg-surface/95 p-6 shadow-[0_0_50px_-15px_rgba(245,185,66,0.4)] backdrop-blur-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-ink">
                  SEC Survivor Pool
                </h2>
                <span className="rounded-full bg-alive/15 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-alive">
                  Open
                </span>
              </div>
              <p className="mb-5 text-sm text-muted">
                Pick one SEC team to win each week. Lose and you&apos;re out. Last one standing
                wins the pot.
              </p>

              <div className="mb-5 rounded-lg border border-edge bg-app px-4 py-4">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <p className="font-data text-3xl font-black leading-none tabular-nums text-ink sm:text-4xl">
                      {stats?.total_entries ?? 0}
                    </p>
                    <p className="mt-1.5 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                      Total entries
                    </p>
                  </div>
                  <div>
                    <p className="font-data text-3xl font-black leading-none tabular-nums text-alive sm:text-4xl">
                      {stats?.active_entries ?? 0}
                    </p>
                    <p className="mt-1.5 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                      Still alive
                    </p>
                  </div>
                  <div>
                    <p className="font-data text-3xl font-black leading-none tabular-nums text-dead sm:text-4xl">
                      {stats?.eliminated_entries ?? 0}
                    </p>
                    <p className="mt-1.5 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                      Eliminated
                    </p>
                  </div>
                </div>
                {!deadlinePassed && (
                  <p className="mt-3 border-t border-edge pt-3 text-center text-xs text-muted">
                    Entry deadline{" "}
                    <span className="font-data font-semibold text-ink">
                      {formatDeadline(ENTRY_DEADLINE)}
                    </span>
                  </p>
                )}
              </div>

              {!deadlinePassed && (
                <div className="mb-5">
                  <CountdownTimer target={ENTRY_DEADLINE.toISOString()} label="Entries close in" />
                </div>
              )}

              <Link
                href="/survivor"
                className="mt-auto block rounded-lg bg-gold-500 px-6 py-4 text-center font-display text-base font-bold uppercase tracking-wide text-app shadow-lg shadow-gold-500/20 transition hover:bg-gold-600 hover:shadow-gold-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-300 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                Survivor Home
              </Link>
            </section>

            {/* Weekly Pick'em Pool */}
            <section className="relative flex h-full flex-col overflow-hidden rounded-xl border-2 border-pickem-500/35 bg-surface/95 p-6 shadow-[0_0_50px_-15px_rgba(76,126,255,0.3)] backdrop-blur-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-display text-2xl font-bold uppercase tracking-wide text-ink">
                  Weekly Pick&apos;em Pool
                </h2>
                <span className="rounded-full bg-alive/15 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-alive">
                  Open
                </span>
              </div>
              <p className="mb-3 text-sm text-muted">
                Pick 6 games against the spread each week. Go 6-0 to win the pot.
              </p>
              <div className={pickemRollover > 0 ? "mb-4" : "mb-5"}>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-pickem-500/40 bg-pickem-500/15 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-pickem-400">
                  <span className="rounded-full bg-pickem-500 px-1.5 py-px text-[10px] font-bold text-white">
                    New
                  </span>
                  Now including NFL games
                </span>
              </div>

              {pickemRollover > 0 && (
                <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-gold-500/50 bg-gold-500/10 px-4 py-3">
                  <div>
                    <p className="font-display text-sm font-bold uppercase tracking-wide text-gold-400">
                      Rollover Week
                    </p>
                    <p className="mt-0.5 text-xs text-muted">No 6-0 last week — the pot carries over</p>
                  </div>
                  <div className="text-right">
                    <p className="font-data text-2xl font-black leading-none tabular-nums text-gold-400">
                      {formatWholeUsd(pickemRollover)}
                    </p>
                    <p className="mt-1 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                      Pot starts at
                    </p>
                  </div>
                </div>
              )}

              <div className="mb-5 flex items-end justify-between rounded-lg border border-edge bg-app px-4 py-4">
                <div>
                  <p className="font-data text-4xl font-black leading-none tabular-nums text-ink sm:text-5xl">
                    {pickemEcount}
                  </p>
                  <p className="mt-1.5 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                    Total Entries This Week
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-data text-lg font-bold leading-none text-ink sm:text-xl">
                    Unlimited Entries
                  </p>
                  <p className="mt-1.5 font-display text-[10px] uppercase tracking-[0.15em] text-muted">
                    Enter as many as you like
                  </p>
                </div>
              </div>

              <Link
                href="/pickem"
                className="mt-auto block rounded-lg bg-pickem-500 px-6 py-4 text-center font-display text-base font-bold uppercase tracking-wide text-app shadow-lg shadow-pickem-500/20 transition hover:bg-pickem-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pickem-300 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                {pickemCtaLabel}
              </Link>
            </section>
          </PoolCardsScroller>
        </div>
      </div>
    </main>
  );
}
