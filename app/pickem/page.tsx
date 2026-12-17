import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getPickemLeaderboard } from "@/app/actions/pickem";
import OwnEntryCard, { type OwnEntryRecord } from "./OwnEntryCard";
import { weekLabel } from "@/lib/season";
import { formatWholeUsd, PICKEM_ENTRY_FEE } from "@/lib/pickemRollover";

export default async function PickemHomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data: appSettings } = await supabase
    .from("app_settings")
    .select("current_week_id")
    .single();

  const scheduleId = appSettings?.current_week_id ?? null;

  let week: {
    id: string;
    season: number;
    week_number: number;
    label: string | null;
    league: string;
    pickem_rollover_amount: number;
  } | null = null;
  let ecount = 0;
  let openGamesCount = 0;

  if (scheduleId) {
    const [{ data: weekData }, { data: ecountRow }, { count: openCount }] = await Promise.all([
      supabase
        .from("schedule")
        .select("id, season, week_number, label, league, pickem_rollover_amount")
        .eq("id", scheduleId)
        .single(),
      supabase.from("pickem_week_ecount").select("ecount").eq("schedule_id", scheduleId).maybeSingle(),
      // Mirrors prepare_pickem_entry()'s own "fewer than 6 games remaining
      // closes entry" check exactly — same table, same three filters — so
      // this can never drift from what the DB trigger actually enforces.
      supabase
        .from("games")
        .select("id", { count: "exact", head: true })
        .eq("schedule_id", scheduleId)
        .eq("pickem_selected", true)
        .eq("status", "scheduled")
        .gt("kickoff_time", new Date().toISOString()),
    ]);
    week = weekData;
    ecount = ecountRow?.ecount ?? 0;
    openGamesCount = openCount ?? 0;
  }

  const closed = openGamesCount < 6;
  const rollover = week?.pickem_rollover_amount ?? 0;
  // An entry can still be edited as long as at least one game in the week's
  // pool hasn't kicked off — independent of the 6-games "entries closed"
  // threshold above. Once every game has started, all picks are read-only.
  const anyGameEditable = openGamesCount > 0;

  let entries: { id: string; entry_name: string; created_at: string }[] = [];
  const pickCountByEntry = new Map<string, number>();
  const recordByEntry = new Map<string, OwnEntryRecord>();

  if (user && scheduleId) {
    const { data: entryRows } = await supabase
      .from("pickem_entries")
      .select("id, entry_name, created_at")
      .eq("user_id", user.id)
      .eq("schedule_id", scheduleId)
      .order("created_at");
    entries = entryRows ?? [];

    if (entries.length > 0) {
      const { data: pickRows } = await supabase
        .from("pickem_picks")
        .select("entry_id")
        .in(
          "entry_id",
          entries.map((e) => e.id)
        );
      (pickRows ?? []).forEach((p) => {
        pickCountByEntry.set(p.entry_id, (pickCountByEntry.get(p.entry_id) ?? 0) + 1);
      });

      // Final + live record per entry. get_pickem_leaderboard always
      // includes every one of the caller's own entries (regardless of the
      // ecount window), so filtering to is_own here gives exactly this
      // user's entries with the same tested live-projection math the
      // leaderboard uses — no second implementation.
      const board = await getPickemLeaderboard(scheduleId);
      (board ?? [])
        .filter((r) => r.isOwn)
        .forEach((r) => {
          recordByEntry.set(r.entryId, {
            wins: r.wins,
            effectiveLosses: r.effectiveLosses,
            liveWins: r.liveWins,
            liveLosses: r.liveLosses,
          });
        });
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-12 sm:max-w-xl md:max-w-3xl">
      <Link href="/" className="mb-4 inline-block text-sm text-pickem-400 hover:underline">
        &larr; All pools
      </Link>
      <h1 className="mb-1 font-display text-3xl font-bold uppercase tracking-wide text-pickem-400">
        Weekly Pick&apos;em Pool
      </h1>
      <p className="mb-4 text-sm text-muted">
        Pick 6 games against the spread each week. Go 6-0 to win the pot — pushes count as
        losses.
      </p>
      <div className="mb-6 rounded-lg border border-pickem-500/40 bg-pickem-500/10 p-4">
        <p className="mb-1 flex items-center gap-2 font-display text-sm font-bold uppercase tracking-wide text-pickem-400">
          <span className="rounded-full bg-pickem-500 px-1.5 py-px text-[10px] font-bold text-white">
            New
          </span>
          NFL games are now in the pool
        </p>
        <p className="text-sm text-muted">
          Conference championship week mixes the college championship games with that
          week&apos;s NFL slate. After that, the weekly pool runs on NFL games through the end
          of the NFL regular season. Same rules, same $10 entry — and NFL weeks run Thursday
          through Monday night, so Thursday and Monday games count too.{" "}
          <Link href="/pickem/rules" className="text-pickem-400 hover:underline">
            See the rules
          </Link>
          .
        </p>
      </div>

      {!scheduleId || !week ? (
        <p className="rounded-lg border border-edge bg-surface p-4 text-center text-sm text-muted">
          Season schedule not yet loaded.
        </p>
      ) : (
        <>
          <div className="mb-6 rounded-lg border border-edge bg-surface p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold uppercase tracking-wide text-ink">
                {weekLabel(week)}
              </h2>
              <span
                className={`flex-shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold uppercase tracking-wide ${
                  closed ? "bg-dead/10 text-dead" : "bg-alive/10 text-alive"
                }`}
              >
                {closed ? "Entries closed" : "Entries open"}
              </span>
            </div>
            {week.label && week.league !== "nfl" && (
              <p className="mb-3 text-sm text-muted">{week.label}</p>
            )}
            {rollover > 0 && (
              <div className="mb-3 flex items-center justify-between gap-3 rounded-md border border-gold-500/50 bg-gold-500/10 px-3 py-3">
                <div>
                  <p className="font-display text-sm font-bold uppercase tracking-wide text-gold-400">
                    Rollover Week
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    Nobody went 6-0 last week, so the pot carries over.
                  </p>
                </div>
                <div className="flex-shrink-0 text-right">
                  <p className="font-data text-2xl font-black leading-none text-gold-400">
                    {formatWholeUsd(rollover)}
                  </p>
                  <p className="mt-1 text-[10px] uppercase tracking-wide text-muted">Pot starts at</p>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-3">
              <div className="rounded-md bg-app px-3 py-3">
                <p className="font-data text-2xl font-bold text-ink">{ecount}</p>
                <p className="mt-1 text-xs text-muted">{weekLabel(week)} Entry Count</p>
              </div>
              <div className="rounded-md bg-app px-3 py-3">
                <p className="font-data text-2xl font-bold text-ink">{openGamesCount}</p>
                <p className="mt-1 text-xs text-muted">Games Still Open</p>
              </div>
              <div className="rounded-md bg-app px-3 py-3 sm:col-span-1 col-span-2">
                <p className="font-data text-2xl font-bold text-ink">
                  {formatWholeUsd(rollover + ecount * PICKEM_ENTRY_FEE)}
                </p>
                <p className="mt-1 text-xs text-muted">Current {weekLabel(week)} Tentative Pot*</p>
                {rollover > 0 && (
                  <p className="mt-0.5 text-[11px] text-gold-400">
                    incl. {formatWholeUsd(rollover)} rollover
                  </p>
                )}
              </div>
            </div>
            <p className="mt-3 text-[11px] text-muted">
              *Pot total is tentative pending collection of all entry fees and subject to change.
            </p>
            {closed && (
              <p className="mt-3 text-xs text-muted">
                Fewer than 6 games remain before kickoff this week, so new entries and picks
                are closed until next week&apos;s games are posted.
              </p>
            )}
          </div>

          <div className="mb-6 flex flex-col gap-2 sm:flex-row">
            <Link
              href={`/pickem/leaderboard?schedule_id=${week.id}`}
              className="block flex-1 rounded-md border border-edge px-3 py-2.5 text-center text-sm font-medium text-ink transition hover:bg-surface-hover"
            >
              View Leaderboard
            </Link>
            <Link
              href="/pickem/rules"
              className="block flex-1 rounded-md border border-edge px-3 py-2.5 text-center text-sm font-medium text-ink transition hover:bg-surface-hover"
            >
              Pool Rules
            </Link>
          </div>

          {!user ? (
            <div className="rounded-lg border border-edge bg-surface p-4 text-center">
              <p className="mb-3 text-sm text-muted">Log in to create an entry and make your picks.</p>
              <Link
                href="/login"
                className="inline-block rounded-md bg-pickem-500 px-4 py-2 text-sm font-semibold text-ink transition hover:bg-pickem-600"
              >
                Log in
              </Link>
            </div>
          ) : (
            <>
              {closed ? (
                <div className="mb-6 rounded-lg border border-dashed border-pickem-500/40 bg-pickem-500/5 px-4 py-4 text-center">
                  <p className="font-display text-sm font-bold uppercase tracking-wide text-pickem-400">
                    Entries closed for {weekLabel(week)}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Check back once next week&apos;s games are posted.
                  </p>
                </div>
              ) : (
                <Link
                  href={`/pickem/entries/new?schedule_id=${week.id}`}
                  className="mb-6 block rounded-lg bg-pickem-500 px-4 py-4 text-center font-display text-base font-bold uppercase tracking-wide text-ink shadow-lg shadow-pickem-500/20 transition hover:bg-pickem-600"
                >
                  + Create New Entry
                </Link>
              )}

              {entries.length === 0 ? (
                <p className="text-center text-sm text-muted">
                  You don&apos;t have an entry for {weekLabel(week)} yet.
                </p>
              ) : (
                <>
                  <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
                    Your entries — {weekLabel(week)}
                  </h2>
                  <div className="flex flex-col gap-2">
                    {entries.map((entry) => (
                      <OwnEntryCard
                        key={entry.id}
                        entryId={entry.id}
                        entryName={entry.entry_name}
                        createdAt={entry.created_at}
                        picksMade={pickCountByEntry.get(entry.id) ?? 0}
                        record={recordByEntry.get(entry.id) ?? null}
                        editable={anyGameEditable}
                      />
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
