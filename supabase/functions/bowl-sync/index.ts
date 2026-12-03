// Bowl Pick'em data sync — CFBD postseason import + live scores.
//
// Two modes, one function:
//
//   { mode: "import", season }  — admin-triggered from /admin/bowl. Pulls
//     CFBD /games?seasonType=postseason and matches each FBS bowl/CFP game
//     to a bowl_games row: by cfbd_game_id first, then by bowl name (seeded
//     rows), then — for the generic CFP placeholders ("CFP First Round" ×4,
//     "CFP Quarterfinal" ×3) — by round + nearest kickoff. Matched rows get
//     teams + kickoff + venue; unmatched CFBD games are inserted. Then
//     /lines (consensus, else first book) fills home_spread wherever
//     spread_locked is false. Never touches included / picks_open / logos /
//     TV, and only renames a row while it's still source = 'seed', so admin
//     edits survive re-imports.
//
//   { mode: "live" } (default) — pg_cron every 5 min. Cheap gate: included
//     games whose kickoff has passed and aren't final/cancelled. /scoreboard
//     for live status + points; games it reports completed (or can't find)
//     get their authoritative final from /games?seasonType=postseason, same
//     two-read split as pickem-grade. Scoring is derived in SQL from these
//     scores, so there's no grading step.
//
// Auth (verify_jwt = false): either the x-cron-secret header matching the
// shared Vault secret (same one pickem-grade uses), or a logged-in admin's
// JWT (checked with is_admin() under that JWT).

import { createClient } from "npm:@supabase/supabase-js@2";

const CFBD_BASE = "https://api.collegefootballdata.com";

type Json = Record<string, unknown>;

function json(body: Json, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function cfbdHeaders(apiKey: string) {
  return { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
}

async function cfbd<T>(apiKey: string, path: string): Promise<T> {
  const res = await fetch(`${CFBD_BASE}${path}`, { headers: cfbdHeaders(apiKey) });
  if (!res.ok) throw new Error(`CFBD ${path.split("?")[0]} failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

type Round = "bowl" | "cfp_r1" | "cfp_qf" | "cfp_sf" | "cfp_final";

export function roundFromNotes(notes: string | null | undefined): Round {
  const n = (notes ?? "").toLowerCase();
  if (/national championship/.test(n)) return "cfp_final";
  if (/semifinal/.test(n)) return "cfp_sf";
  if (/quarterfinal/.test(n)) return "cfp_qf";
  if (/first round|playoff first|cfp first/.test(n)) return "cfp_r1";
  return "bowl";
}

// "Vrbo Fiesta Bowl" / "Fiesta Bowl presented by X" -> "fiesta"
const STOP = new Set([
  "bowl", "game", "the", "presented", "by", "college", "football", "playoff", "cfp",
  "quarterfinal", "semifinal", "first", "round", "national", "championship", "at",
]);
export function nameKey(name: string | null | undefined): string[] {
  return (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOP.has(w));
}

// "College Football Playoff Quarterfinal at the Rose Bowl Presented by
// Prudential" -> "Rose Bowl"; "College Football Playoff National Championship
// Presented by AT&T" -> "CFP National Championship".
export function cleanBowlName(notes: string): string {
  let n = notes.trim();
  const at = n.match(/\bat the (.+)$/i);
  if (at) n = at[1];
  n = n.replace(/\s+presented by\s+.*$/i, "").replace(/\s+[-–—]\s+.*$/, "").trim();
  if (/^college football playoff national championship/i.test(n)) return "CFP National Championship";
  if (/^college football playoff first round/i.test(n)) return "CFP First Round";
  return n || notes.trim();
}

// A seeded short name ("Fiesta Bowl" -> ["fiesta"]) matches CFBD notes when
// every one of its key words appears there. Sponsor words on our side are
// avoided by matching against bowl_name (short), not full_name.
function namesMatch(shortName: string, cfbdNotes: string): boolean {
  const ours = nameKey(shortName);
  if (ours.length === 0) return false;
  const theirs = new Set(nameKey(cfbdNotes));
  return ours.every((w) => theirs.has(w));
}

type CfbdGame = {
  id: number;
  season: number;
  startDate: string;
  startTimeTBD?: boolean;
  completed: boolean;
  neutralSite?: boolean;
  venue?: string | null;
  homeId: number;
  homeTeam: string;
  homePoints: number | null;
  awayId: number;
  awayTeam: string;
  awayPoints: number | null;
  notes?: string | null;
  homeClassification?: string | null;
  awayClassification?: string | null;
};

type BowlRow = {
  id: string;
  bowl_name: string;
  round: Round;
  kickoff_time: string;
  cfbd_game_id: number | null;
  source: string;
  spread_locked: boolean;
  home_team_id: string | null;
  away_team_id: string | null;
  status: string;
  home_score: number | null;
  away_score: number | null;
  included: boolean;
};

async function runImport(
  supabase: ReturnType<typeof createClient>,
  apiKey: string,
  season: number
): Promise<Json> {
  const [cfbdGames, teamRows, existingRes] = await Promise.all([
    cfbd<CfbdGame[]>(apiKey, `/games?year=${season}&seasonType=postseason&classification=fbs`),
    supabase.from("master_teams").select("id, cfbd_team_id").not("cfbd_team_id", "is", null),
    supabase
      .from("bowl_games")
      .select(
        "id, bowl_name, round, kickoff_time, cfbd_game_id, source, spread_locked, home_team_id, away_team_id, status, home_score, away_score, included"
      )
      .eq("season", season),
  ]);
  if (teamRows.error) throw new Error(teamRows.error.message);
  if (existingRes.error) throw new Error(existingRes.error.message);

  const teamByCfbd = new Map(
    (teamRows.data ?? []).map((t) => [t.cfbd_team_id as number, t.id as string])
  );
  const rows = (existingRes.data ?? []) as BowlRow[];
  const claimed = new Set<string>();
  const byCfbdId = new Map(rows.filter((r) => r.cfbd_game_id).map((r) => [r.cfbd_game_id!, r]));

  // Only FBS bowls/CFP. CFBD occasionally lists FCS playoff games under
  // postseason even with classification=fbs; drop anything without a note.
  const games = cfbdGames.filter(
    (g) => (g.notes ?? "").trim() !== "" &&
      (g.homeClassification ?? "fbs") === "fbs" &&
      (g.awayClassification ?? "fbs") === "fbs"
  );

  let matched = 0;
  let inserted = 0;
  const unknownTeams: string[] = [];

  // Pass order: exact id, then named matches, then generic CFP slots — so a
  // named seed row ("Fiesta Bowl") is claimed before generic placeholders.
  const pending: CfbdGame[] = [];
  for (const g of games) {
    const row = byCfbdId.get(g.id);
    if (row) {
      claimed.add(row.id);
      await applyMatch(row, g);
    } else {
      pending.push(g);
    }
  }

  const stillPending: CfbdGame[] = [];
  for (const g of pending) {
    // Several seeds can share a key word ("Frisco Bowl" / "Frisco Football
    // Classic") — among name matches, take the nearest kickoff.
    const kick = new Date(g.startDate).getTime();
    const row = rows
      .filter((r) => !claimed.has(r.id) && !r.cfbd_game_id && namesMatch(r.bowl_name, g.notes ?? ""))
      .sort(
        (a, b) =>
          Math.abs(new Date(a.kickoff_time).getTime() - kick) -
          Math.abs(new Date(b.kickoff_time).getTime() - kick)
      )[0];
    if (row) {
      claimed.add(row.id);
      await applyMatch(row, g);
    } else {
      stillPending.push(g);
    }
  }

  for (const g of stillPending) {
    const round = roundFromNotes(g.notes);
    const kick = new Date(g.startDate).getTime();
    const candidates = rows
      .filter((r) => !claimed.has(r.id) && !r.cfbd_game_id && r.round === round)
      .map((r) => ({ r, diff: Math.abs(new Date(r.kickoff_time).getTime() - kick) }))
      .filter((c) => c.diff <= 36 * 3600 * 1000)
      .sort((a, b) => a.diff - b.diff);
    if (candidates[0]) {
      claimed.add(candidates[0].r.id);
      await applyMatch(candidates[0].r, g);
      continue;
    }
    const homeId = teamByCfbd.get(g.homeId) ?? null;
    const awayId = teamByCfbd.get(g.awayId) ?? null;
    if (!homeId && g.homeTeam) unknownTeams.push(g.homeTeam);
    if (!awayId && g.awayTeam) unknownTeams.push(g.awayTeam);
    const { error } = await supabase.from("bowl_games").insert({
      season,
      bowl_name: cleanBowlName(g.notes ?? "Bowl Game"),
      full_name: (g.notes ?? null)?.trim() ?? null,
      round,
      kickoff_time: g.startDate,
      venue: g.venue ?? null,
      home_team_id: homeId,
      away_team_id: awayId,
      cfbd_game_id: g.id,
      status: g.completed ? "final" : "scheduled",
      home_score: g.completed ? g.homePoints : null,
      away_score: g.completed ? g.awayPoints : null,
      picks_open: round === "bowl" || round === "cfp_r1",
      source: "cfbd",
    });
    if (error) throw new Error(`bowl_games insert failed for ${g.notes}: ${error.message}`);
    inserted++;
  }

  async function applyMatch(row: BowlRow, g: CfbdGame) {
    const homeId = teamByCfbd.get(g.homeId) ?? null;
    const awayId = teamByCfbd.get(g.awayId) ?? null;
    if (!homeId && g.homeTeam) unknownTeams.push(g.homeTeam);
    if (!awayId && g.awayTeam) unknownTeams.push(g.awayTeam);
    const update: Json = {
      cfbd_game_id: g.id,
      venue: g.venue ?? undefined,
    };
    // Never null-out a team the admin already set by hand.
    if (homeId) update.home_team_id = homeId;
    if (awayId) update.away_team_id = awayId;
    if (!g.startTimeTBD) update.kickoff_time = g.startDate;
    if (row.source === "seed") {
      // First match of a provisional seed row: CFBD's round wins (a seeded
      // bowl can host a different CFP round than we guessed), generic CFP
      // placeholders take CFBD's bowl name, and named seeds keep theirs.
      update.source = "cfbd";
      const notes = (g.notes ?? "").trim();
      if (notes) {
        const round = roundFromNotes(notes);
        update.round = round;
        if (round !== "bowl" && row.round === "bowl") update.picks_open = false;
        if (/^cfp /i.test(row.bowl_name)) {
          update.full_name = notes;
          update.bowl_name = cleanBowlName(notes);
        }
      }
    }
    if (g.completed && row.status !== "final") {
      update.status = "final";
      update.home_score = g.homePoints;
      update.away_score = g.awayPoints;
    }
    const { error } = await supabase.from("bowl_games").update(update).eq("id", row.id);
    if (error) throw new Error(`bowl_games update failed for ${row.bowl_name}: ${error.message}`);
    matched++;
  }

  // --- Lines ---------------------------------------------------------------
  let linesUpdated = 0;
  let linesError: string | null = null;
  try {
    const lines = await cfbd<
      { id: number; lines?: { provider: string; spread: number | string | null }[] }[]
    >(apiKey, `/lines?year=${season}&seasonType=postseason`);
    const { data: unlocked } = await supabase
      .from("bowl_games")
      .select("id, cfbd_game_id, home_spread")
      .eq("season", season)
      .eq("spread_locked", false)
      .not("cfbd_game_id", "is", null);
    const unlockedByCfbd = new Map((unlocked ?? []).map((r) => [r.cfbd_game_id as number, r]));
    for (const l of lines) {
      const row = unlockedByCfbd.get(l.id);
      if (!row) continue;
      const provider =
        l.lines?.find((x) => x.provider === "consensus" && x.spread != null) ??
        l.lines?.find((x) => x.spread != null);
      const spread = provider ? Number(provider.spread) : NaN;
      if (!Number.isFinite(spread) || Number(row.home_spread) === spread) continue;
      const { error } = await supabase
        .from("bowl_games")
        .update({ home_spread: spread })
        .eq("id", row.id);
      if (!error) linesUpdated++;
    }
  } catch (err) {
    linesError = (err as Error).message;
  }

  const { data: unmatchedSeeds } = await supabase
    .from("bowl_games")
    .select("bowl_name, kickoff_time")
    .eq("season", season)
    .eq("source", "seed")
    .is("cfbd_game_id", null);

  return {
    mode: "import",
    season,
    cfbdGames: games.length,
    matched,
    inserted,
    linesUpdated,
    ...(linesError ? { linesError } : {}),
    unknownTeams: [...new Set(unknownTeams)],
    unmatchedSeeds: (unmatchedSeeds ?? []).map((r) => r.bowl_name),
  };
}

type ScoreboardEntry = {
  id: number;
  status: string;
  homeTeam: { points: number | null };
  awayTeam: { points: number | null };
};

async function runLive(
  supabase: ReturnType<typeof createClient>,
  apiKey: string
): Promise<Json> {
  const { data, error } = await supabase
    .from("bowl_games")
    .select("id, season, cfbd_game_id, status, home_score, away_score")
    .eq("included", true)
    .lte("kickoff_time", new Date().toISOString())
    .not("status", "in", "(final,cancelled)")
    .not("cfbd_game_id", "is", null);
  if (error) throw new Error(error.message);
  const candidates = data ?? [];
  if (candidates.length === 0) return { mode: "live", noop: true };

  const scoreboard = await cfbd<ScoreboardEntry[]>(apiKey, `/scoreboard?classification=fbs`);
  const sbById = new Map(scoreboard.map((s) => [s.id, s]));

  let updates = 0;
  const needFinal: typeof candidates = [];
  for (const g of candidates) {
    const live = sbById.get(g.cfbd_game_id as number);
    if (!live || live.status === "completed") {
      needFinal.push(g);
      continue;
    }
    const status = live.status === "in_progress" ? "in_progress" : "scheduled";
    const hs = live.homeTeam?.points ?? null;
    const as = live.awayTeam?.points ?? null;
    if (status === g.status && hs === g.home_score && as === g.away_score) continue;
    const { error: upErr } = await supabase
      .from("bowl_games")
      .update({ status, home_score: hs, away_score: as })
      .eq("id", g.id);
    if (!upErr) updates++;
  }

  let finals = 0;
  if (needFinal.length > 0) {
    const seasons = [...new Set(needFinal.map((g) => g.season as number))];
    const finalById = new Map<number, CfbdGame>();
    for (const s of seasons) {
      const list = await cfbd<CfbdGame[]>(
        apiKey,
        `/games?year=${s}&seasonType=postseason&classification=fbs`
      );
      list.forEach((g) => finalById.set(g.id, g));
    }
    for (const g of needFinal) {
      const f = finalById.get(g.cfbd_game_id as number);
      if (!f || !f.completed || f.homePoints == null || f.awayPoints == null) continue;
      const { error: upErr } = await supabase
        .from("bowl_games")
        .update({ status: "final", home_score: f.homePoints, away_score: f.awayPoints })
        .eq("id", g.id);
      if (!upErr) finals++;
    }
  }

  return { mode: "live", candidates: candidates.length, updates, finals };
}

Deno.serve(async (req) => {
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // --- Auth: cron secret OR admin JWT ---------------------------------------
  let triggeredBy: string | null = null;
  const providedSecret = req.headers.get("x-cron-secret");
  let authorized = false;
  if (providedSecret) {
    const { data: expected } = await supabase.rpc("get_pickem_grade_cron_secret");
    authorized = Boolean(expected) && providedSecret === expected;
  } else {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (authHeader.startsWith("Bearer ")) {
      const asUser = createClient(SUPABASE_URL, ANON_KEY, {
        global: { headers: { Authorization: authHeader } },
      });
      const [{ data: isAdmin }, { data: userData }] = await Promise.all([
        asUser.rpc("is_admin"),
        asUser.auth.getUser(),
      ]);
      authorized = isAdmin === true;
      triggeredBy = userData?.user?.id ?? null;
    }
  }
  if (!authorized) return json({ error: "Unauthorized" }, 401);

  const body = (await req.json().catch(() => ({}))) as Json;
  const mode = body.mode === "import" ? "import" : "live";

  const { data: logRow } = await supabase
    .from("sync_logs")
    .insert({ source: `bowl_${mode}`, status: "running", triggered_by: triggeredBy })
    .select("id")
    .single();
  const logId = (logRow?.id as string | undefined) ?? null;
  const finish = async (update: Json) => {
    if (!logId) return;
    await supabase.from("sync_logs").update(update).eq("id", logId);
  };

  try {
    const apiKey = Deno.env.get("CFBD_API_KEY");
    if (!apiKey) throw new Error("CFBD_API_KEY secret is not set on this project");

    let result: Json;
    if (mode === "import") {
      const { data: settings } = await supabase.from("bowl_settings").select("season").single();
      const season = Number(body.season ?? settings?.season ?? new Date().getFullYear());
      result = await runImport(supabase, apiKey, season);
    } else {
      result = await runLive(supabase, apiKey);
    }

    await finish({
      status: "success",
      completed_at: new Date().toISOString(),
      games_updated: Number(result.matched ?? 0) + Number(result.inserted ?? 0) +
        Number(result.updates ?? 0) + Number(result.finals ?? 0),
    });
    return json(result);
  } catch (err) {
    await finish({
      status: "error",
      completed_at: new Date().toISOString(),
      error_message: (err as Error).message,
    });
    return json({ error: (err as Error).message }, 500);
  }
});
