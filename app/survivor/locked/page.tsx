import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SEASON, SEC_CHAMP_WEEK } from "@/lib/season";
import LockedPicksList, { type LockedEntry, type LockedPick } from "./LockedPicksList";
import WeekFilterPills from "./WeekFilterPills";
import WeeklyPickCountChart, { type WeekPickCountRow } from "./WeeklyPickCountChart";

export default async function LockedPicksPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Current week = the schedule row whose [start_date, end_date) span
  // contains today. Half-open on purpose: consecutive weeks' start/end
  // dates overlap by a day, so a same-day-inclusive check on both ends
  // would match two weeks at once.
  const { data: weeks } = await supabase
    .from("schedule")
    .select("week_number, start_date, end_date")
    .eq("season", SEASON)
    .eq("league", "cfb")
    .order("week_number");

  const todayStr = new Date().toISOString().slice(0, 10);
  const currentWeekRow =
    (weeks ?? []).find((w) => todayStr >= w.start_date && todayStr < w.end_date) ??
    (weeks ?? []).find((w) => todayStr < w.start_date) ??
    (weeks ?? [])[(weeks?.length ?? 1) - 1];
  // Nothing after the SEC Championship is a Survivor week (Army–Navy etc.).
  const currentWeekNumber = Math.min(currentWeekRow?.week_number ?? 1, SEC_CHAMP_WEEK);

  const selectableWeeks = Array.from({ length: currentWeekNumber }, (_, i) => i + 1);
  const requestedWeek = parseInt(params.week ?? "", 10);
  const selectedWeek = selectableWeeks.includes(requestedWeek) ? requestedWeek : currentWeekNumber;

  const { data: pickCountRows } = await supabase
    .from("survivor_week_pick_counts")
    .select(
      `team_id, school_name, short_name, primary_color, logo_url,
       kickoff_time, game_started, pick_count, bonus_pick_count, total_pick_count`
    )
    .eq("season", SEASON)
    .eq("week_number", selectedWeek);

  // The entry list is driven by survivor_entries, not survivor_picks_locked —
  // that view only contains entries with at least one locked pick, so an
  // entry with none simply never joins through and silently vanishes from
  // the table (254 active entries but only 242 with a Week 2 pick, say).
  // Picks are merged in per entry+week afterward; an entry with no matching
  // row just keeps its empty picksByWeek, which PickBox already renders as
  // a plain "—" placeholder.
  const { data: allEntriesData } = await supabase
    .from("survivor_entries")
    .select(
      `id, entry_name, status, eliminated_week_number, profiles:profiles!survivor_entries_user_id_fkey(first_name, last_name)`
    );
  const allEntries = (allEntriesData ?? []) as unknown as {
    id: string;
    entry_name: string | null;
    status: string;
    eliminated_week_number: number | null;
    profiles: { first_name: string | null; last_name: string | null } | null;
  }[];

  type SortableEntry = LockedEntry & { lastName: string; firstName: string };

  const byEntry = new Map<string, SortableEntry>();
  allEntries.forEach((e) => {
    const owner = e.profiles;
    const first = owner?.first_name?.trim() ?? "";
    const last = owner?.last_name?.trim() ?? "";
    const lastInitial = last[0];
    byEntry.set(e.id, {
      entryId: e.id,
      entryName: e.entry_name || "Entry",
      ownerName: first ? (lastInitial ? `${first} ${lastInitial}.` : first) : null,
      bonusFinalizedCount: 0,
      eliminated: e.status === "eliminated",
      eliminatedWeek: e.status === "eliminated" ? e.eliminated_week_number : null,
      picksByWeek: {},
      lastName: last,
      firstName: first,
    });
  });

  // survivor_picks_locked is owner-privileged and only surfaces a pick once
  // one of its teams' games has kicked off — the pre-lock privacy rule lives
  // in the view's WHERE clause, so this page never has to guard it itself.
  //
  // PostgREST caps every response at 1,000 rows, and this view holds one row
  // per locked pick for the whole pool (2,000+ by mid-season). A single
  // unpaginated select silently truncated at the 1,000th row — ordered by
  // week, that meant Weeks 1–4 plus a sliver of Week 5, with every later
  // week missing. Page through with .range() until a short page comes back;
  // the (week_number, id) ordering is total, so pages never overlap or skip.
  const PAGE_SIZE = 1000;
  type LockedViewRow = {
    entry_id: string;
    week_number: number;
    team_id: string;
    team_name: string | null;
    team_short_name: string | null;
    team_logo_url: string | null;
    is_bonus_week: boolean;
    bonus_team_id: string | null;
    bonus_team_name: string | null;
    bonus_team_short_name: string | null;
    bonus_team_logo_url: string | null;
  };
  const rows: LockedViewRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data: page, error: pageError } = await supabase
      .from("survivor_picks_locked")
      .select(
        `id, entry_id, week_number,
         team_id, team_name, team_short_name, team_logo_url,
         is_bonus_week, bonus_team_id,
         bonus_team_name, bonus_team_short_name, bonus_team_logo_url`
      )
      .order("week_number", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (pageError || !page) break;
    rows.push(...(page as unknown as LockedViewRow[]));
    if (page.length < PAGE_SIZE) break;
  }

  // Weeks that have at least one locked pick anywhere in the pool — these
  // become the table's columns, ascending so Week 1 sits next to the entry
  // name.
  const weekNumbers = Array.from(
    new Set(rows.map((r) => r.week_number))
  ).sort((a, b) => a - b);

  rows.forEach((r) => {
    const entry = byEntry.get(r.entry_id);
    if (!entry) return;
    const pick: LockedPick = {
      shortName: r.team_short_name || r.team_name || "—",
      logoUrl: r.team_logo_url,
      isBonus: r.is_bonus_week && !!r.bonus_team_id,
      bonusShortName: r.bonus_team_short_name || r.bonus_team_name,
      bonusLogoUrl: r.bonus_team_logo_url,
    };
    entry.picksByWeek[r.week_number] = pick;
  });

  // SEC Championship column. The assigned team is no secret — it's the one
  // SEC team an entry hasn't used across Weeks 1–13 — so it's derived from
  // the (already public) locked picks and shown before kickoff, rather than
  // waiting on survivor_picks_locked's kickoff gate. Only entries that made
  // it through Week 13 get one: alive entries, plus those eliminated AT the
  // SEC Championship because their leftover team isn't in the game.
  const { data: secTeams } = await supabase
    .from("master_teams")
    .select("id, school_name, short_name, logo_url")
    .eq("conference", "SEC");
  const { data: champGameRows } = await supabase
    .from("survivor_week_pick_counts")
    .select("team_id, kickoff_time")
    .eq("season", SEASON)
    .eq("week_number", SEC_CHAMP_WEEK)
    .not("kickoff_time", "is", null);
  const champTeamIds = new Set((champGameRows ?? []).map((r) => r.team_id as string));

  const usedByEntry = new Map<string, Set<string>>();
  rows.forEach((r) => {
    if (r.week_number >= SEC_CHAMP_WEEK) return;
    const used = usedByEntry.get(r.entry_id) ?? new Set<string>();
    used.add(r.team_id);
    if (r.bonus_team_id) used.add(r.bonus_team_id);
    usedByEntry.set(r.entry_id, used);
  });

  const champCountByTeam = new Map<string, number>();
  const sec = secTeams ?? [];
  byEntry.forEach((entry) => {
    if (entry.eliminatedWeek !== null && entry.eliminatedWeek < SEC_CHAMP_WEEK) return;
    const used = usedByEntry.get(entry.entryId);
    if (!used || sec.length === 0) return;
    const leftover = sec.filter((t) => !used.has(t.id));
    if (leftover.length !== 1) return; // hasn't finished all 13 weeks + 2 bonus picks
    const team = leftover[0];
    const inGame = champTeamIds.has(team.id);
    if (!entry.picksByWeek[SEC_CHAMP_WEEK]) {
      entry.picksByWeek[SEC_CHAMP_WEEK] = {
        shortName: team.short_name || team.school_name,
        logoUrl: team.logo_url,
        isBonus: false,
        bonusShortName: null,
        bonusLogoUrl: null,
        ineligible: !inGame,
      };
    }
    if (inGame && !entry.eliminated) {
      champCountByTeam.set(team.id, (champCountByTeam.get(team.id) ?? 0) + 1);
    }
  });
  const hasChampColumn = Array.from(byEntry.values()).some(
    (e) => !!e.picksByWeek[SEC_CHAMP_WEEK]
  );
  if (hasChampColumn && !weekNumbers.includes(SEC_CHAMP_WEEK)) weekNumbers.push(SEC_CHAMP_WEEK);

  // The chart's view zeroes counts until kickoff; for the SEC Championship
  // the assignments are already known, so show them now.
  const isChampWeek = selectedWeek === SEC_CHAMP_WEEK;
  const chartRows = ((pickCountRows ?? []) as WeekPickCountRow[]).map((r) => {
    if (!isChampWeek || r.kickoff_time === null) return r;
    const n = champCountByTeam.get(r.team_id) ?? 0;
    return { ...r, pick_count: n, bonus_pick_count: 0, total_pick_count: n };
  });

  // Finalized bonus-pick count per entry — only weeks that have already
  // ended count; the current/future weeks' bonus picks are still pending.
  // Bonus picks are read off survivor_picks (is_bonus_week + bonus_team_id),
  // not survivor_bonus_picks — that table isn't populated for every bonus
  // pick in practice, so it undercounts.
  const { data: bonusRows } = await supabase
    .from("survivor_picks")
    .select("entry_id, schedule!inner(end_date, league)")
    .eq("is_bonus_week", true)
    .not("bonus_team_id", "is", null)
    .eq("schedule.league", "cfb")
    .lt("schedule.end_date", new Date().toISOString());
  (bonusRows ?? []).forEach((r) => {
    const entry = byEntry.get(r.entry_id);
    if (entry) entry.bonusFinalizedCount += 1;
  });

  // Alive entries first, then eliminated entries by how long they lasted
  // (latest elimination week first), then alphabetical by owner last name /
  // first name / entry name within each group.
  const collator = new Intl.Collator("en", { sensitivity: "base" });
  const entries: LockedEntry[] = Array.from(byEntry.values())
    .sort((a, b) => {
      if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
      const byWeek = (b.eliminatedWeek ?? 0) - (a.eliminatedWeek ?? 0);
      if (byWeek !== 0) return byWeek;
      const byLast = collator.compare(a.lastName, b.lastName);
      if (byLast !== 0) return byLast;
      const byFirst = collator.compare(a.firstName, b.firstName);
      if (byFirst !== 0) return byFirst;
      return collator.compare(a.entryName, b.entryName);
    })
    .map(({ lastName, firstName, ...rest }) => rest);

  const { count: totalActiveEntries } = await supabase
    .from("survivor_entries")
    .select("*", { count: "exact", head: true })
    .eq("status", "active");

  return (
    <main className="mx-auto min-h-screen max-w-sm px-6 py-12 sm:max-w-xl md:max-w-3xl lg:max-w-5xl">
      <Link href="/survivor" className="mb-4 inline-block text-sm text-gold-400 hover:underline">
        &larr; Back to entries
      </Link>
      <h1 className="mb-1 font-display text-3xl font-bold uppercase tracking-wide text-gold-400">
        Locked picks
      </h1>
      <p className="mb-6 text-sm text-muted">
        Each pick appears once that week&apos;s game has kicked off. A split cell is a bonus
        week &mdash; both teams had to win. SEC Championship teams are auto-assigned, so they
        show right away.
      </p>

      <div>
        <WeekFilterPills
          weekNumbers={selectableWeeks}
          selectedWeek={selectedWeek}
          currentWeek={currentWeekNumber}
        />
        <WeeklyPickCountChart
          weekNumber={selectedWeek}
          rows={chartRows}
          subtitle={
            isChampWeek
              ? "Each alive entry's auto-assigned team for the title game."
              : undefined
          }
        />
      </div>

      <LockedPicksList
        weekNumbers={weekNumbers}
        entries={entries}
        totalActiveEntries={totalActiveEntries ?? 0}
      />
    </main>
  );
}
