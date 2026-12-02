// Grades Pick'em picks once a pickem_selected game goes final, and keeps
// games.home_score/away_score genuinely LIVE while a game is in progress.
//
// v4 (Dec 2026): adds an NFL pass. Games with league = 'nfl' are polled from
// The Odds API /scores endpoint (keyed on games.odds_api_event_id) instead of
// CFBD; the CFB path below is byte-for-byte the v3 logic, just skipped when
// no CFB game needs checking (so an NFL-only week never calls CFBD). Final
// NFL results go through the same grade_pickem_game() as CFB.
//
// v2 change (fixing the "in-progress games show nothing" bug found during
// Week 1 live testing): switched from CFBD's /games endpoint to /scoreboard
// for the live-polling pass. /games only ever returns final box-score points
// once completed=true — it does NOT carry live in-game scores, so on the
// previous version this function correctly flipped games.status to
// 'in_progress' at kickoff but then had nothing to write for home_score/
// away_score until the game ended, which is why the leaderboard and
// expandable picks (both of which require non-null scores to show a live
// state) showed nothing for hours during live games.
//
// /scoreboard returns real-time points via homeTeam.points / awayTeam.points
// while a game is status: "in_progress", plus period/clock/situation if we
// ever want to surface those. It's keyed by the same CFBD game id we already
// store as games.cfbd_game_id, so no new mapping is needed.
//
// Requires a CFBD Patreon Tier 1+ subscription on the account behind
// CFBD_API_KEY — /scoreboard 401s on the free tier. Confirmed working in
// dev on 2026-09-03 after upgrading to Tier 2.
//
// Decisions made explicitly, not guessed at mid-build:
//
// - is_final / live estimates: while a game is in_progress, this function
//   updates games.status/home_score/away_score with real live values from
//   /scoreboard. result stays NULL on pickem_picks (shown as "pending"/
//   live-in-progress on the leaderboard, computed on the fly by
//   pickem_pick_outcome() from the live score) until the game is truly
//   final, at which point result and is_final=true are written together,
//   once, in the same batched UPDATE via grade_pickem_game(). A pick's
//   final win/loss is never written off of a /scoreboard read — only off
//   the completed/final read from /games — so a live score swing right at
//   the buzzer can never get baked in as someone's permanent result by this
//   function reading the wrong field.
//
// - Two CFBD calls, two purposes, not merged: /scoreboard is polled for any
//   candidate game not yet final, to get current status + live points.
//   /games is polled (as before) only for games /scoreboard reports as
//   completed, to fetch the authoritative final box score before grading.
//   This keeps "what's the live score right now" and "what's the official
//   final result" as two distinct reads rather than trusting /scoreboard's
//   final numbers directly — /games is the source of truth cfbd-sync
//   already uses everywhere else in this codebase, so grading stays
//   consistent with that rather than introducing a second source of truth
//   for final scores.
//
// - NFL: The Odds API /scores has one read for both live and final, with an
//   explicit `completed` flag; a game is only marked final (and graded) when
//   completed === true and both scores are present. Credits: 1 per call
//   without daysFrom (live + upcoming only), 2 with daysFrom=1 (also returns
//   recently completed games). daysFrom is only added once some live NFL
//   candidate kicked off 2.5h+ ago, i.e. could have finished — so the
//   cheaper call covers the first ~2.5 hours of every window.
//
// - The "no-op cheaply if nothing's status = 'in_progress'" cheap gate:
//   taken completely literally, this would never do anything — nothing else
//   in this codebase ever writes games.status = 'in_progress' (cfbd-sync
//   only ever writes 'scheduled' or 'final'), so a gate that only looks for
//   rows already marked in_progress could never discover a game that just
//   kicked off; it'd be a permanent no-op. This function is the one place
//   that discovers and writes that transition, so the cheap gate instead
//   checks "pickem_selected games whose kickoff has passed and aren't in a
//   terminal status" — the same "is there live work to do" question in
//   spirit, but functionally correct. See `candidates` below. It also
//   separately (and cheaply) checks for already-final games with ungraded
//   picks, so a failed grading pass on a prior run gets retried instead of
//   silently stuck forever.
//
// - No `?? g.home_score` fallback on live score writes: the old version's
//   `live.homePoints ?? g.home_score` meant a genuine 0 was indistinguishable
//   from "CFBD didn't send anything," and if /scoreboard ever omitted a
//   field mid-response the write would silently no-op instead of updating.
//   /scoreboard's homeTeam.points/awayTeam.points are always present for an
//   in_progress or completed game (0 is a real, intended value at kickoff),
//   so we write it directly. A genuinely absent scoreboard entry (game not
//   yet found in /scoreboard's response at all) is handled separately — see
//   `live` lookup below — by skipping that game entirely this cycle, not by
//   silently keeping stale data disguised as "no change."
//
// Auth: verify_jwt is disabled on this function, since the pg_cron job that
// invokes it on a schedule has no user session to attach a JWT to. Instead
// it requires an `x-cron-secret` header matching a value stored in Supabase
// Vault (see the migration) — the cron job reads that same value at call
// time, so there's exactly one copy of the secret to keep in sync, not two.

import { createClient } from "npm:@supabase/supabase-js@2";

const CFBD_BASE = "https://api.collegefootballdata.com";
const ODDS_SCORES_URL = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl/scores";
const NFL_MAY_BE_FINAL_AFTER_MS = 2.5 * 60 * 60 * 1000;

function cfbdHeaders(apiKey: string) {
  return {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
  };
}

async function startSyncLog(supabase: ReturnType<typeof createClient>): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from("sync_logs")
      .insert({ source: "pickem_grade", status: "running" })
      .select("id")
      .single();
    if (error) throw error;
    return data.id as string;
  } catch (err) {
    console.error("[pickem-grade] Failed to create sync_logs row:", err);
    return null;
  }
}

async function finishSyncLog(
  supabase: ReturnType<typeof createClient>,
  syncLogId: string | null,
  update: Record<string, unknown>
) {
  if (!syncLogId) return;
  try {
    const { error } = await supabase.from("sync_logs").update(update).eq("id", syncLogId);
    if (error) throw error;
  } catch (err) {
    console.error("[pickem-grade] Failed to update sync_logs row:", err);
  }
}

type CandidateGame = {
  id: string;
  league: string;
  cfbd_game_id: number | null;
  odds_api_event_id: string | null;
  kickoff_time: string;
  schedule_id: string;
  status: string;
  home_score: number | null;
  away_score: number | null;
};

type ScoreboardEntry = {
  id: number;
  status: string; // "scheduled" | "in_progress" | "completed"
  homeTeam: { points: number | null };
  awayTeam: { points: number | null };
};

type CfbdFinalGame = {
  id: number;
  completed: boolean;
  homePoints: number | null;
  awayPoints: number | null;
};

type OddsScoreEvent = {
  id: string;
  completed: boolean;
  home_team: string;
  away_team: string;
  scores: { name: string; score: string }[] | null;
};

// Pure mapping from one Odds API /scores event to the games-row update it
// implies. Exported for testing.
export function nflScoreUpdate(ev: OddsScoreEvent): {
  status: "in_progress" | "final";
  home_score: number | null;
  away_score: number | null;
} {
  const find = (team: string) => {
    const s = ev.scores?.find((x) => x.name === team)?.score;
    const n = s == null || s === "" ? NaN : Number(s);
    return Number.isFinite(n) ? n : null;
  };
  const home = find(ev.home_team);
  const away = find(ev.away_team);
  const final = ev.completed === true && home !== null && away !== null;
  return { status: final ? "final" : "in_progress", home_score: home, away_score: away };
}

Deno.serve(async (req) => {
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // Real auth check — see header comment. get_pickem_grade_cron_secret() is
  // service_role-only (grants revoked from public/anon/authenticated), so
  // this RPC itself can't be used to fish for the secret.
  const { data: expectedSecret, error: secretErr } = await supabase.rpc(
    "get_pickem_grade_cron_secret"
  );
  if (secretErr || !expectedSecret) {
    console.error("[pickem-grade] Could not load cron secret:", secretErr?.message);
    return new Response(JSON.stringify({ error: "Server misconfigured" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
  const providedSecret = req.headers.get("x-cron-secret");
  if (providedSecret !== expectedSecret) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const syncLogId = await startSyncLog(supabase);

  try {
    const nowIso = new Date().toISOString();

    // Cheap gate — see header comment for why this checks kickoff time
    // rather than status = 'in_progress' literally.
    const { data: candidatesData, error: candErr } = await supabase
      .from("games")
      .select(
        "id, league, cfbd_game_id, odds_api_event_id, kickoff_time, schedule_id, status, home_score, away_score"
      )
      .eq("pickem_selected", true)
      .lte("kickoff_time", nowIso)
      .not("status", "in", "(cancelled,postponed)");
    if (candErr) throw new Error(`Failed to load candidate games: ${candErr.message}`);
    const candidates = (candidatesData ?? []) as CandidateGame[];

    const needsCfbdCheck = candidates.filter((g) => g.status !== "final" && g.league !== "nfl");
    const needsNflCheck = candidates.filter((g) => g.status !== "final" && g.league === "nfl");
    const alreadyFinal = candidates.filter((g) => g.status === "final");

    let needsRegradeIds: string[] = [];
    if (alreadyFinal.length > 0) {
      const finalIds = alreadyFinal.map((g) => g.id);
      const ungradedSet = new Set<string>();
      for (let i = 0; i < finalIds.length; i += 50) {
        const { data: ungraded, error: ungradedErr } = await supabase
          .from("pickem_picks")
          .select("game_id")
          .in("game_id", finalIds.slice(i, i + 50))
          .is("result", null);
        if (ungradedErr) {
          throw new Error(`Failed to check for ungraded picks: ${ungradedErr.message}`);
        }
        for (const p of ungraded ?? []) ungradedSet.add(p.game_id as string);
      }
      needsRegradeIds = [...ungradedSet];
    }

    if (needsCfbdCheck.length === 0 && needsNflCheck.length === 0 && needsRegradeIds.length === 0) {
      await finishSyncLog(supabase, syncLogId, {
        status: "success",
        completed_at: new Date().toISOString(),
        games_updated: 0,
      });
      return new Response(JSON.stringify({ noop: true, reason: "nothing live or ungraded" }), {
        headers: { "Content-Type": "application/json" },
      });
    }

    let statusUpdates = 0;
    const newlyFinalIds: string[] = [];

    if (needsCfbdCheck.length > 0) {
      const CFBD_API_KEY = Deno.env.get("CFBD_API_KEY");
      if (!CFBD_API_KEY) {
        throw new Error("CFBD_API_KEY secret is not set on this project");
      }

      // --- Pass 1: live status + live scores via /scoreboard -----------------
      // /scoreboard is a single call covering every FBS game currently
      // scheduled/live/completed today — no year/week params needed, unlike
      // /games. We only use it to (a) detect status transitions and (b) write
      // live in-progress scores. Final scores for grading still come from
      // /games in pass 2 below, not from here.
      const scoreboardRes = await fetch(`${CFBD_BASE}/scoreboard?classification=fbs`, {
        headers: cfbdHeaders(CFBD_API_KEY),
      });
      if (!scoreboardRes.ok) {
        throw new Error(
          `CFBD /scoreboard failed: ${scoreboardRes.status} ${await scoreboardRes.text()}`
        );
      }
      const scoreboard = (await scoreboardRes.json()) as ScoreboardEntry[];
      const scoreboardById = new Map(scoreboard.map((g) => [g.id, g]));

      const newlyCompletedIds: string[] = []; // games /scoreboard says are done — need /games for final box score
      const stillNeedsCfbdGamesCheck: CandidateGame[] = []; // fallback: not found on /scoreboard at all

      for (const g of needsCfbdCheck) {
        if (!g.cfbd_game_id) continue;
        const live = g.cfbd_game_id ? scoreboardById.get(g.cfbd_game_id) : undefined;

        if (!live) {
          // Not on today's scoreboard yet (e.g. CFBD hasn't posted it, or it's
          // a future-day game outside /scoreboard's default window). Fall back
          // to the old /games-based check for this game only, same as before.
          stillNeedsCfbdGamesCheck.push(g);
          continue;
        }

        if (live.status === "completed") {
          // Don't grade off /scoreboard's numbers — flag for the authoritative
          // /games final-score pass below, same as the old completed-game path.
          newlyCompletedIds.push(g.id);
          continue;
        }

        // scheduled or in_progress: write live status + live points directly.
        // No `?? g.home_score` fallback — see header comment.
        const newStatus = live.status === "in_progress" ? "in_progress" : "scheduled";
        const newHomeScore = live.homeTeam?.points ?? null;
        const newAwayScore = live.awayTeam?.points ?? null;

        if (newStatus === g.status && newHomeScore === g.home_score && newAwayScore === g.away_score) {
          continue; // nothing actually changed — skip the write
        }

        const { error: updErr } = await supabase
          .from("games")
          .update({ status: newStatus, home_score: newHomeScore, away_score: newAwayScore })
          .eq("id", g.id);
        if (updErr) {
          console.error(`[pickem-grade] Failed to update game ${g.id}: ${updErr.message}`);
          continue;
        }
        statusUpdates++;
      }

      // --- Pass 2: authoritative final scores via /games, for grading only ---
      // Covers: games /scoreboard just reported as completed, plus any game
      // /scoreboard didn't have at all (stillNeedsCfbdGamesCheck) — the same
      // fallback path the previous version always used.
      const gamesNeedingFinalCheck = [
        ...stillNeedsCfbdGamesCheck,
        ...needsCfbdCheck.filter((g) => newlyCompletedIds.includes(g.id)),
      ];

      if (gamesNeedingFinalCheck.length > 0) {
        const weekIdsNeeded = [...new Set(gamesNeedingFinalCheck.map((g) => g.schedule_id))];
        const { data: scheduleRows, error: schedErr } = await supabase
          .from("schedule")
          .select("id, season, week_number")
          .in("id", weekIdsNeeded);
        if (schedErr) throw new Error(`Failed to load schedule rows: ${schedErr.message}`);
        const scheduleById = new Map((scheduleRows ?? []).map((s) => [s.id, s]));

        const cfbdGameById = new Map<number, CfbdFinalGame>();
        for (const scheduleId of weekIdsNeeded) {
          const week = scheduleById.get(scheduleId);
          if (!week) continue;
          const res = await fetch(
            `${CFBD_BASE}/games?year=${week.season}&week=${week.week_number}&seasonType=regular&classification=fbs`,
            { headers: cfbdHeaders(CFBD_API_KEY) }
          );
          if (!res.ok) {
            console.error(
              `[pickem-grade] CFBD /games failed for week ${week.week_number}: ${res.status} ${await res.text()}`
            );
            continue; // non-fatal — this week's games just don't get updated this run, retried next cycle
          }
          const gamesJson = await res.json();
          for (const g of gamesJson) {
            cfbdGameById.set(g.id, {
              id: g.id,
              completed: Boolean(g.completed),
              homePoints: g.homePoints ?? null,
              awayPoints: g.awayPoints ?? null,
            });
          }
        }

        for (const g of gamesNeedingFinalCheck) {
          const final = g.cfbd_game_id ? cfbdGameById.get(g.cfbd_game_id) : undefined;
          if (!final) continue; // CFBD hasn't posted this game's final yet this run — retried next cycle

          const newStatus = final.completed ? "final" : "in_progress";
          const newHomeScore = final.homePoints ?? g.home_score;
          const newAwayScore = final.awayPoints ?? g.away_score;

          if (
            newStatus === g.status &&
            newHomeScore === g.home_score &&
            newAwayScore === g.away_score
          ) {
            continue;
          }

          const { error: updErr } = await supabase
            .from("games")
            .update({ status: newStatus, home_score: newHomeScore, away_score: newAwayScore })
            .eq("id", g.id);
          if (updErr) {
            console.error(`[pickem-grade] Failed to update game ${g.id}: ${updErr.message}`);
            continue;
          }
          statusUpdates++;

          if (newStatus === "final" && newHomeScore !== null && newAwayScore !== null) {
            newlyFinalIds.push(g.id);
          }
        }
      }
    }

    // --- NFL pass: live + final via The Odds API /scores --------------------
    let nflCreditsRemaining: string | null = null;
    let nflError: string | null = null;
    const nflWithIds = needsNflCheck.filter((g) => g.odds_api_event_id);
    if (nflWithIds.length > 0) {
      try {
        const ODDS_API_KEY = Deno.env.get("ODDS_API_KEY");
        if (!ODDS_API_KEY) throw new Error("ODDS_API_KEY secret is not set on this project");

        const now = Date.now();
        const mayBeFinal = nflWithIds.some(
          (g) => now - new Date(g.kickoff_time).getTime() >= NFL_MAY_BE_FINAL_AFTER_MS
        );
        const ids = nflWithIds.map((g) => g.odds_api_event_id).join(",");
        const url =
          `${ODDS_SCORES_URL}?apiKey=${ODDS_API_KEY}&eventIds=${encodeURIComponent(ids)}` +
          (mayBeFinal ? "&daysFrom=1" : "");
        const res = await fetch(url);
        nflCreditsRemaining = res.headers.get("x-requests-remaining");
        if (!res.ok) throw new Error(`Odds API /scores failed: ${res.status} ${await res.text()}`);
        const events = (await res.json()) as OddsScoreEvent[];
        const byId = new Map(events.map((e) => [e.id, e]));

        for (const g of nflWithIds) {
          const ev = byId.get(g.odds_api_event_id!);
          if (!ev) continue; // not in this response window yet — retried next cycle
          const upd = nflScoreUpdate(ev);
          if (upd.status === g.status && upd.home_score === g.home_score && upd.away_score === g.away_score) {
            continue;
          }
          const { error: updErr } = await supabase.from("games").update(upd).eq("id", g.id);
          if (updErr) {
            console.error(`[pickem-grade] Failed to update NFL game ${g.id}: ${updErr.message}`);
            continue;
          }
          statusUpdates++;
          if (upd.status === "final") newlyFinalIds.push(g.id);
        }
      } catch (err) {
        // Non-fatal for CFB grading in the same run; retried next cycle.
        nflError = (err as Error).message;
        console.error("[pickem-grade] NFL pass failed:", nflError);
      }
    }

    const gameIdsToGrade = [...new Set([...newlyFinalIds, ...needsRegradeIds])];

    let picksGraded = 0;
    let gradingErrors = 0;
    for (const gameId of gameIdsToGrade) {
      const { data: updatedCount, error: gradeErr } = await supabase.rpc("grade_pickem_game", {
        p_game_id: gameId,
      });
      if (gradeErr) {
        gradingErrors++;
        console.error(`[pickem-grade] Failed to grade game ${gameId}: ${gradeErr.message}`);
        continue;
      }
      picksGraded += (updatedCount as number) ?? 0;
    }

    const errors = [
      ...(gradingErrors > 0 ? [`${gradingErrors} game(s) failed to grade`] : []),
      ...(nflError ? [`NFL: ${nflError}`] : []),
    ];
    await finishSyncLog(supabase, syncLogId, {
      status: errors.length > 0 ? "error" : "success",
      completed_at: new Date().toISOString(),
      games_updated: statusUpdates,
      ...(errors.length > 0 ? { error_message: errors.join("; ") } : {}),
    });

    return new Response(
      JSON.stringify({
        candidates: candidates.length,
        nflCandidates: needsNflCheck.length,
        statusUpdates,
        gamesGraded: gameIdsToGrade.length - gradingErrors,
        picksGraded,
        gradingErrors,
        ...(nflCreditsRemaining !== null ? { nflCreditsRemaining } : {}),
        ...(nflError ? { nflError } : {}),
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    await finishSyncLog(supabase, syncLogId, {
      status: "error",
      completed_at: new Date().toISOString(),
      error_message: (err as Error).message,
    });

    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
