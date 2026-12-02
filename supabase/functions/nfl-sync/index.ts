// Syncs one Pick'em week's NFL slate from The Odds API into games, the NFL
// counterpart of cfbd-sync's week-scoped run. NFL teams are pre-seeded in
// master_teams (league = 'nfl') and matched by full name, which is how The
// Odds API identifies teams ("Kansas City Chiefs").
//
// Invoke with POST { "schedule_id": "<uuid>", "dry_run"?: boolean,
// "triggered_by"?: "<admin user id>" }. The schedule row must have nfl_week
// set (CFB Week 14 carries NFL Week 13; NFL-only weeks have league = 'nfl').
// dry_run returns the parsed slate and remaining API credits without writing.
//
// Credits: /events is free; /odds with one market (spreads) and one region
// (us) costs 1 credit per run.
//
// Spreads follow the same rules as cfbd-sync:
// - Only games.home_spread is ever written, never pickem_spread_override.
//   Selecting a game on /admin/pickem/week locks its spread into the override
//   (bulkSetPickemSelection), and the admin can hand-edit the override per
//   game, so a re-run can never move a line out from under a locked game.
// - home_spread is written only before kickoff and only when a line exists,
//   so a re-run can never null out or move a started game's spread.
// - Sign convention matches CFBD: negative = home favored. Read straight from
//   the home team's spreads outcome `point`.
//
// Auth: verify_jwt is off. Callers need either the x-cron-secret header
// (same Vault secret as pickem-grade, for SQL/cron invocation) or a
// signed-in admin's JWT (checked via is_admin(), for the admin page).

import { createClient } from "npm:@supabase/supabase-js@2";

const ODDS_BASE = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl";
const BOOK_PREFERENCE = ["draftkings", "fanduel", "betmgm"];

// Tuesday of NFL Week 1 (12:00 UTC) per season. Week N's window is
// [anchor + 7(N-1) days, +7 days): Tuesday to Tuesday, which covers Thursday
// through Monday night (MNF ends ~04:00 UTC Tuesday). Add a line each season.
const NFL_WEEK1_TUESDAY: Record<number, string> = {
  2026: "2026-09-08T12:00:00Z",
};

type OddsEvent = {
  id: string;
  commence_time: string;
  home_team: string;
  away_team: string;
};

type OddsOutcome = { name: string; price?: number; point?: number };
type OddsBookmaker = {
  key: string;
  title: string;
  last_update?: string;
  markets?: { key: string; outcomes?: OddsOutcome[] }[];
};
type OddsEventWithOdds = OddsEvent & { bookmakers?: OddsBookmaker[] };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// The Odds API rejects fractional seconds in commenceTime* params.
const isoNoMs = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export function nflWeekWindow(season: number, nflWeek: number): { from: string; to: string } | null {
  const anchor = NFL_WEEK1_TUESDAY[season];
  if (!anchor) return null;
  const start = new Date(new Date(anchor).getTime() + (nflWeek - 1) * 7 * 86400000);
  const end = new Date(start.getTime() + 7 * 86400000);
  return { from: isoNoMs(start), to: isoNoMs(end) };
}

// Home team's spread from the preferred bookmaker that has one.
export function pickHomeSpread(
  ev: OddsEventWithOdds
): { spread: number | null; book: string | null } {
  const books = ev.bookmakers ?? [];
  const ordered = [
    ...BOOK_PREFERENCE.map((k) => books.find((b) => b.key === k)).filter(Boolean),
    ...books.filter((b) => !BOOK_PREFERENCE.includes(b.key)),
  ] as OddsBookmaker[];
  for (const b of ordered) {
    const outcomes = b.markets?.find((m) => m.key === "spreads")?.outcomes ?? [];
    const home = outcomes.find((o) => o.name === ev.home_team);
    if (home && typeof home.point === "number") return { spread: home.point, book: b.key };
  }
  return { spread: null, book: null };
}

Deno.serve(async (req) => {
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // --- Auth: cron secret OR signed-in admin -------------------------------
  let authorized = false;
  const providedSecret = req.headers.get("x-cron-secret");
  if (providedSecret) {
    const { data: expected } = await supabase.rpc("get_pickem_grade_cron_secret");
    authorized = !!expected && providedSecret === expected;
  } else {
    const authHeader = req.headers.get("Authorization");
    if (authHeader) {
      const userClient = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: isAdmin } = await userClient.rpc("is_admin");
      authorized = isAdmin === true;
    }
  }
  if (!authorized) return json({ error: "Unauthorized" }, 401);

  const ODDS_API_KEY = Deno.env.get("ODDS_API_KEY");
  if (!ODDS_API_KEY) return json({ error: "ODDS_API_KEY secret is not set on this project" }, 500);

  const body = await req.json().catch(() => ({}));
  const scheduleId: string | undefined = body.schedule_id;
  const dryRun: boolean = body.dry_run === true;
  const triggeredBy: string | null = body.triggered_by ?? null;
  if (!scheduleId) return json({ error: "schedule_id is required" }, 400);

  const { data: week, error: weekErr } = await supabase
    .from("schedule")
    .select("id, season, week_number, label, nfl_week")
    .eq("id", scheduleId)
    .single();
  if (weekErr || !week) return json({ error: "Schedule week not found" }, 404);
  if (!week.nfl_week) {
    return json({ error: `Week ${week.week_number} has no nfl_week set — nothing to import` }, 400);
  }
  const window = nflWeekWindow(week.season, week.nfl_week);
  if (!window) {
    return json({ error: `No NFL Week 1 anchor configured for season ${week.season}` }, 500);
  }

  let syncLogId: string | null = null;
  if (!dryRun) {
    const { data } = await supabase
      .from("sync_logs")
      .insert({ source: "odds_api_nfl", status: "running", triggered_by: triggeredBy })
      .select("id")
      .single();
    syncLogId = data?.id ?? null;
  }
  const finish = async (update: Record<string, unknown>) => {
    if (!syncLogId) return;
    await supabase.from("sync_logs").update(update).eq("id", syncLogId);
  };

  try {
    const range = `commenceTimeFrom=${window.from}&commenceTimeTo=${window.to}`;

    // 1. Events (free) — the authoritative slate for the window.
    const evRes = await fetch(`${ODDS_BASE}/events?apiKey=${ODDS_API_KEY}&${range}`);
    if (!evRes.ok) throw new Error(`Odds API /events failed: ${evRes.status} ${await evRes.text()}`);
    const events = (await evRes.json()) as OddsEvent[];

    // 2. Spreads (1 credit). Non-fatal: games still import without lines.
    const oddsById = new Map<string, OddsEventWithOdds>();
    let oddsError: string | null = null;
    let creditsRemaining: string | null = null;
    let creditsUsed: string | null = null;
    try {
      const oddsRes = await fetch(
        `${ODDS_BASE}/odds?apiKey=${ODDS_API_KEY}&regions=us&markets=spreads&oddsFormat=american&${range}`
      );
      creditsRemaining = oddsRes.headers.get("x-requests-remaining");
      creditsUsed = oddsRes.headers.get("x-requests-used");
      if (!oddsRes.ok) throw new Error(`Odds API /odds failed: ${oddsRes.status} ${await oddsRes.text()}`);
      for (const e of (await oddsRes.json()) as OddsEventWithOdds[]) oddsById.set(e.id, e);
    } catch (err) {
      oddsError = (err as Error).message;
      console.error("[nfl-sync]", oddsError);
    }

    // 3. Team lookup by full name.
    const { data: teams, error: teamErr } = await supabase
      .from("master_teams")
      .select("id, school_name")
      .eq("league", "nfl");
    if (teamErr) throw new Error(`Failed to load NFL teams: ${teamErr.message}`);
    const teamIdByName = new Map((teams ?? []).map((t) => [t.school_name as string, t.id as string]));

    const now = Date.now();
    const parsed = events.map((e) => {
      const withOdds = oddsById.get(e.id);
      const { spread, book } = withOdds ? pickHomeSpread(withOdds) : { spread: null, book: null };
      return {
        odds_api_event_id: e.id,
        name: `${e.away_team} @ ${e.home_team}`,
        kickoff_time: e.commence_time,
        started: new Date(e.commence_time).getTime() <= now,
        home_team: e.home_team,
        away_team: e.away_team,
        home_team_id: teamIdByName.get(e.home_team) ?? null,
        away_team_id: teamIdByName.get(e.away_team) ?? null,
        home_spread: spread,
        spread_book: book,
      };
    });

    if (dryRun) {
      return json({
        dry_run: true,
        schedule: week,
        window,
        events_returned: events.length,
        odds_events_returned: oddsById.size,
        credits_remaining: creditsRemaining,
        credits_used: creditsUsed,
        odds_error: oddsError,
        parsed,
      });
    }

    let gamesSynced = 0;
    let spreadsWritten = 0;
    const skipped: { game: string; reason: string }[] = [];
    const noSpread: string[] = [];

    for (const g of parsed) {
      if (!g.home_team_id || !g.away_team_id) {
        skipped.push({ game: g.name, reason: "team name not found in master_teams (league nfl)" });
        continue;
      }
      // status / scores are owned by pickem-grade once a game kicks off; this
      // import only creates rows and refreshes kickoff + pre-game spread.
      const row: Record<string, unknown> = {
        odds_api_event_id: g.odds_api_event_id,
        league: "nfl",
        schedule_id: week.id,
        home_team_id: g.home_team_id,
        away_team_id: g.away_team_id,
        kickoff_time: g.kickoff_time,
      };
      if (!g.started && g.home_spread !== null) {
        row.home_spread = g.home_spread;
        spreadsWritten++;
      } else if (!g.started) {
        noSpread.push(g.name);
      }
      const { error } = await supabase.from("games").upsert(row, { onConflict: "odds_api_event_id" });
      if (error) throw new Error(`games upsert failed for ${g.name}: ${error.message}`);
      gamesSynced++;
    }

    await finish({
      status: skipped.length > 0 ? "error" : "success",
      completed_at: new Date().toISOString(),
      games_updated: gamesSynced,
      ...(skipped.length > 0 ? { error_message: `${skipped.length} game(s) skipped: unmatched team` } : {}),
    });

    return json({
      schedule_id: week.id,
      nfl_week: week.nfl_week,
      eventsReturned: events.length,
      gamesSynced,
      spreadsWritten,
      noSpread,
      skipped,
      creditsRemaining,
      ...(oddsError ? { oddsError } : {}),
    });
  } catch (err) {
    await finish({
      status: "error",
      completed_at: new Date().toISOString(),
      error_message: (err as Error).message,
    });
    return json({ error: (err as Error).message }, 500);
  }
});
