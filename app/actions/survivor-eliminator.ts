"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/adminAuth";
import { logAdminAction } from "@/lib/adminActions";
import { DEFAULT_CFP_PLACEHOLDERS, DEFAULT_SLATES } from "@/lib/survivorEliminator";
import { easternDate, easternLocalToIso, toEasternLocalInput } from "@/lib/easternTime";

const PLAYER_PATH = "/survivor/eliminator";
const ADMIN_PATH = "/admin/survivor/eliminator";

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

function done(path: string, message: string): never {
  revalidatePath(PLAYER_PATH);
  revalidatePath(ADMIN_PATH);
  revalidatePath("/survivor");
  redirect(`${path}?saved=${encodeURIComponent(message)}`);
}

// "gameId:teamId" values from the pick form (radio for 1-pick slates,
// checkboxes / repeated selects for 2-pick slates). Blank values dropped.
function parseChoices(values: FormDataEntryValue[]): { game_id: string; team_id: string }[] {
  const out: { game_id: string; team_id: string }[] = [];
  for (const v of values) {
    const [gameId, teamId] = String(v || "").split(":");
    if (gameId && teamId) out.push({ game_id: gameId, team_id: teamId });
  }
  return out;
}

// ------------------------------------------------------------------ player

// Open slate, alive entry, slate lock, pick count, SEC team in a slate game,
// and ownership are all enforced by save_survivor_elim_picks() +
// validate_survivor_elim_pick() + RLS — the checks here only turn common
// mistakes into friendly messages.
export async function saveEliminatorPick(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const entryId = String(formData.get("entryId") || "");
  const slateId = String(formData.get("slateId") || "");
  const required = Number(formData.get("required") || 1);
  const choices = parseChoices(formData.getAll("choice"));
  if (!entryId || !slateId) fail(PLAYER_PATH, "Missing entry or slate");
  if (choices.length !== required) {
    fail(PLAYER_PATH, required === 1 ? "Choose a team first" : `Choose exactly ${required} teams`);
  }

  const { error } = await supabase.rpc("save_survivor_elim_picks", {
    p_entry_id: entryId,
    p_slate_id: slateId,
    p_choices: choices,
  });
  if (error) fail(PLAYER_PATH, error.message);

  done(PLAYER_PATH, "Saved. You can change it until the slate's first game kicks off.");
}

// ------------------------------------------------------------------- admin

export async function updateEliminatorSettings(formData: FormData) {
  const { supabase } = await requireAdmin();
  const amount = Number(formData.get("guaranteed") || 0);
  if (!Number.isFinite(amount) || amount < 0) fail(ADMIN_PATH, "Invalid guaranteed amount");
  const { error } = await supabase
    .from("app_settings")
    .update({
      survivor_elim_guaranteed_amount: Math.round(amount),
      survivor_elim_no_team_reuse: formData.get("noReuse") === "on",
    })
    .eq("id", true);
  if (error) fail(ADMIN_PATH, error.message);
  done(ADMIN_PATH, "Settings saved");
}

// Adds every Survivor entry still alive (status = 'active') that isn't
// already in the Eliminator.
export async function seedEliminatorParticipants(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const season = Number(formData.get("season"));
  const [{ data: alive }, { data: existing }] = await Promise.all([
    supabase.from("survivor_entries").select("id").eq("status", "active"),
    supabase.from("survivor_elim_participants").select("entry_id"),
  ]);
  const have = new Set((existing ?? []).map((r) => r.entry_id as string));
  const rows = (alive ?? []).filter((e) => !have.has(e.id)).map((e) => ({ entry_id: e.id, season }));
  if (rows.length === 0) done(ADMIN_PATH, "Everyone alive is already in the Eliminator");
  const { error } = await supabase.from("survivor_elim_participants").insert(rows);
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(
    supabase,
    user.id,
    "elim_seed_participants",
    "survivor_elim_participants",
    user.id,
    {},
    { added: rows.length },
    `Added ${rows.length} alive Survivor entries to the Bowl Eliminator`
  );
  done(ADMIN_PATH, `Added ${rows.length} entries`);
}

export async function setParticipantElimination(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const entryId = String(formData.get("entryId") || "");
  const slateRaw = String(formData.get("slate") || "");
  const note = String(formData.get("note") || "").trim() || null;
  const slate = slateRaw ? Number(slateRaw) : null;

  const { data: before } = await supabase
    .from("survivor_elim_participants")
    .select("eliminated_override_slate, override_note")
    .eq("entry_id", entryId)
    .single();
  const { error } = await supabase
    .from("survivor_elim_participants")
    .update({ eliminated_override_slate: slate, override_note: slate ? note : null })
    .eq("entry_id", entryId);
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(
    supabase,
    user.id,
    slate ? "elim_eliminate_entry" : "elim_clear_elimination",
    "survivor_elim_participants",
    entryId,
    before ?? {},
    { eliminated_override_slate: slate, override_note: note },
    note ?? ""
  );
  done(ADMIN_PATH, slate ? `Entry eliminated in Slate ${slate}` : "Manual elimination cleared");
}

export async function removeParticipant(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const entryId = String(formData.get("entryId") || "");
  const { error } = await supabase.from("survivor_elim_participants").delete().eq("entry_id", entryId);
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(
    supabase,
    user.id,
    "elim_remove_participant",
    "survivor_elim_participants",
    entryId,
    {},
    {},
    "Removed from the Bowl Eliminator (and its picks)"
  );
  done(ADMIN_PATH, "Entry removed from the Eliminator");
}

// Creates the default slates and assigns every bowl game with an SEC team
// whose Eastern kickoff date falls in each window. Games without teams yet
// (CFP quarterfinals and later) are added by hand once teams are set.
export async function createDefaultSlates(formData: FormData) {
  const { supabase } = await requireAdmin();
  const season = Number(formData.get("season"));

  const { data: existing } = await supabase
    .from("survivor_elim_slates")
    .select("slate_number")
    .eq("season", season);
  if ((existing ?? []).length > 0) fail(ADMIN_PATH, "Slates already exist for this season");

  const { data: created, error } = await supabase
    .from("survivor_elim_slates")
    .insert(
      DEFAULT_SLATES.map((s) => ({
        season,
        slate_number: s.number,
        label: s.label,
        picks_required: s.picksRequired,
      }))
    )
    .select("id, slate_number");
  if (error) fail(ADMIN_PATH, error.message);

  const { data: games } = await supabase
    .from("bowl_games")
    .select(
      `id, kickoff_time,
       home_team:master_teams!bowl_games_home_team_id_fkey(conference),
       away_team:master_teams!bowl_games_away_team_id_fkey(conference)`
    )
    .eq("season", season)
    .eq("included", true);

  const idByNumber = new Map((created ?? []).map((s) => [s.slate_number as number, s.id as string]));
  const links: { slate_id: string; bowl_game_id: string }[] = [];
  for (const g of (games ?? []) as unknown as {
    id: string;
    kickoff_time: string;
    home_team: { conference: string | null } | null;
    away_team: { conference: string | null } | null;
  }[]) {
    if (g.home_team?.conference !== "SEC" && g.away_team?.conference !== "SEC") continue;
    const day = easternDate(g.kickoff_time);
    const slate = DEFAULT_SLATES.find((s) => day >= s.from && day <= s.to);
    const slateId = slate && idByNumber.get(slate.number);
    if (slateId) links.push({ slate_id: slateId, bowl_game_id: g.id });
  }
  if (links.length) {
    const { error: linkError } = await supabase.from("survivor_elim_slate_games").insert(links);
    if (linkError) fail(ADMIN_PATH, linkError.message);
  }
  const placeholders = await linkCfpPlaceholders(supabase, season);
  done(
    ADMIN_PATH,
    `Created ${DEFAULT_SLATES.length} slates with ${links.length} games` +
      (placeholders.linked ? ` + ${placeholders.linked} CFP quarterfinal placeholders` : "")
  );
}

type AdminClient = Awaited<ReturnType<typeof requireAdmin>>["supabase"];

// Puts each DEFAULT_CFP_PLACEHOLDERS quarterfinal into the slate whose
// DEFAULT_SLATES window holds its date, with its placeholder label and SEC
// team(s). Idempotent: a game already in a slate just gets its label
// refreshed (and stays in whatever slate the admin put it in).
async function linkCfpPlaceholders(
  supabase: AdminClient,
  season: number
): Promise<{ linked: number; updated: number; missing: string[] }> {
  const result = { linked: 0, updated: 0, missing: [] as string[] };

  const [{ data: slateRows }, { data: qfRows }, { data: teamRows }, { data: linkRows }] = await Promise.all([
    supabase.from("survivor_elim_slates").select("id, slate_number").eq("season", season),
    supabase.from("bowl_games").select("id, kickoff_time").eq("season", season).eq("round", "cfp_qf"),
    supabase
      .from("master_teams")
      .select("id, school_name")
      .eq("conference", "SEC")
      .in("school_name", [...new Set(DEFAULT_CFP_PLACEHOLDERS.flatMap((p) => p.secTeams))]),
    supabase.from("survivor_elim_slate_games").select("slate_id, bowl_game_id"),
  ]);
  const slateByNumber = new Map((slateRows ?? []).map((s) => [s.slate_number as number, s.id as string]));
  const teamIdByName = new Map((teamRows ?? []).map((t) => [t.school_name as string, t.id as string]));
  const linkedGameIds = new Set((linkRows ?? []).map((l) => l.bowl_game_id as string));

  for (const p of DEFAULT_CFP_PLACEHOLDERS) {
    const game = (qfRows ?? []).find((g) => toEasternLocalInput(g.kickoff_time as string) === p.kickoffEastern);
    const day = p.kickoffEastern.slice(0, 10);
    const slateNumber = DEFAULT_SLATES.find((s) => day >= s.from && day <= s.to)?.number;
    const slateId = slateNumber ? slateByNumber.get(slateNumber) : undefined;
    if (!game || !slateId) {
      result.missing.push(p.bowlName);
      continue;
    }
    const fields = {
      placeholder_label: p.label,
      placeholder_team_ids: p.secTeams.map((n) => teamIdByName.get(n)).filter((id): id is string => !!id),
    };
    if (linkedGameIds.has(game.id as string)) {
      const { error } = await supabase
        .from("survivor_elim_slate_games")
        .update(fields)
        .eq("bowl_game_id", game.id as string);
      if (error) fail(ADMIN_PATH, error.message);
      result.updated++;
    } else {
      const { error } = await supabase
        .from("survivor_elim_slate_games")
        .insert({ slate_id: slateId, bowl_game_id: game.id as string, ...fields });
      if (error) fail(ADMIN_PATH, error.message);
      result.linked++;
    }
  }
  return result;
}

export async function addCfpPlaceholders(formData: FormData) {
  const { supabase } = await requireAdmin();
  const season = Number(formData.get("season"));
  const r = await linkCfpPlaceholders(supabase, season);
  const parts = [
    r.linked && `${r.linked} added`,
    r.updated && `${r.updated} updated`,
    r.missing.length && `not found: ${r.missing.join(", ")}`,
  ].filter(Boolean);
  if (!r.linked && !r.updated) fail(ADMIN_PATH, `No CFP quarterfinal placeholders added (${parts.join("; ")})`);
  done(ADMIN_PATH, `CFP quarterfinal placeholders: ${parts.join("; ")}`);
}

export async function saveSlateGamePlaceholder(formData: FormData) {
  const { supabase } = await requireAdmin();
  const gameId = String(formData.get("gameId") || "");
  const label = String(formData.get("placeholderLabel") || "").trim();
  if (label.length > 200) fail(ADMIN_PATH, "Placeholder label is too long (200 characters max)");
  const { error } = await supabase
    .from("survivor_elim_slate_games")
    .update({ placeholder_label: label || null })
    .eq("bowl_game_id", gameId);
  if (error) fail(ADMIN_PATH, error.message);
  done(ADMIN_PATH, label ? "Placeholder saved" : "Placeholder cleared");
}

export async function addSlate(formData: FormData) {
  const { supabase } = await requireAdmin();
  const season = Number(formData.get("season"));
  const { data: existing } = await supabase
    .from("survivor_elim_slates")
    .select("slate_number")
    .eq("season", season)
    .order("slate_number", { ascending: false })
    .limit(1);
  const next = ((existing?.[0]?.slate_number as number | undefined) ?? 0) + 1;
  const { error } = await supabase
    .from("survivor_elim_slates")
    .insert({ season, slate_number: next, label: `Slate ${next}` });
  if (error) fail(ADMIN_PATH, error.message);
  done(ADMIN_PATH, `Slate ${next} added`);
}

export async function saveSlate(formData: FormData) {
  const { supabase } = await requireAdmin();
  const slateId = String(formData.get("slateId") || "");
  const label = String(formData.get("label") || "").trim();
  const lockLocal = String(formData.get("lockAt") || "");
  const lockAt = lockLocal ? easternLocalToIso(lockLocal) : null;
  const picksRequired = Number(formData.get("picksRequired") || 1);
  if (!label) fail(ADMIN_PATH, "Slate name can't be blank");
  if (lockLocal && !lockAt) fail(ADMIN_PATH, "Invalid lock time");
  if (![1, 2, 3].includes(picksRequired)) fail(ADMIN_PATH, "Picks per slate must be 1–3");
  const { error } = await supabase
    .from("survivor_elim_slates")
    .update({
      label,
      lock_at: lockAt,
      picks_required: picksRequired,
      picks_open: formData.get("picksOpen") === "on",
    })
    .eq("id", slateId);
  if (error) fail(ADMIN_PATH, error.message);
  done(ADMIN_PATH, `${label} saved`);
}

export async function deleteSlate(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const slateId = String(formData.get("slateId") || "");
  const { count } = await supabase
    .from("survivor_elim_picks")
    .select("id", { count: "exact", head: true })
    .eq("slate_id", slateId);
  if ((count ?? 0) > 0) fail(ADMIN_PATH, "That slate already has picks. Clear them first.");
  const { error } = await supabase.from("survivor_elim_slates").delete().eq("id", slateId);
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(supabase, user.id, "elim_delete_slate", "survivor_elim_slates", slateId, {}, {}, "");
  done(ADMIN_PATH, "Slate deleted");
}

export async function addSlateGame(formData: FormData) {
  const { supabase } = await requireAdmin();
  const slateId = String(formData.get("slateId") || "");
  const gameId = String(formData.get("gameId") || "");
  if (!gameId) fail(ADMIN_PATH, "Choose a game");
  const { error } = await supabase
    .from("survivor_elim_slate_games")
    .insert({ slate_id: slateId, bowl_game_id: gameId });
  if (error) fail(ADMIN_PATH, error.code === "23505" ? "That game is already in a slate" : error.message);
  done(ADMIN_PATH, "Game added");
}

export async function removeSlateGame(formData: FormData) {
  const { supabase } = await requireAdmin();
  const slateId = String(formData.get("slateId") || "");
  const gameId = String(formData.get("gameId") || "");
  const { count } = await supabase
    .from("survivor_elim_picks")
    .select("id", { count: "exact", head: true })
    .eq("slate_id", slateId)
    .eq("bowl_game_id", gameId);
  if ((count ?? 0) > 0) fail(ADMIN_PATH, "Entries have picked that game. Move or clear those picks first.");
  const { error } = await supabase
    .from("survivor_elim_slate_games")
    .delete()
    .eq("slate_id", slateId)
    .eq("bowl_game_id", gameId);
  if (error) fail(ADMIN_PATH, error.message);
  done(ADMIN_PATH, "Game removed");
}

// Admin pick entry: bypasses open/lock timing (trigger lets admins through)
// but still has to be the slate's pick count of SEC teams in its games.
// Logged against the entry (target_id), since a slate can hold 2 pick rows.
export async function adminSetEliminatorPick(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const entryId = String(formData.get("entryId") || "");
  const slateId = String(formData.get("slateId") || "");
  const choices = parseChoices(formData.getAll("choice"));
  if (choices.length === 0) fail(ADMIN_PATH, "Choose a team");

  const { data: before } = await supabase
    .from("survivor_elim_picks")
    .select("pick_slot, team_id, bowl_game_id")
    .eq("entry_id", entryId)
    .eq("slate_id", slateId);
  const { error } = await supabase.rpc("save_survivor_elim_picks", {
    p_entry_id: entryId,
    p_slate_id: slateId,
    p_choices: choices,
  });
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(
    supabase,
    user.id,
    "elim_admin_set_pick",
    "survivor_elim_participants",
    entryId,
    { slate_id: slateId, picks: before ?? [] },
    { slate_id: slateId, picks: choices },
    ""
  );
  done(ADMIN_PATH, "Picks saved");
}

export async function adminClearEliminatorPicks(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const entryId = String(formData.get("entryId") || "");
  const slateId = String(formData.get("slateId") || "");
  const { data: before } = await supabase
    .from("survivor_elim_picks")
    .select("pick_slot, team_id, bowl_game_id, result_override")
    .eq("entry_id", entryId)
    .eq("slate_id", slateId);
  const { error } = await supabase
    .from("survivor_elim_picks")
    .delete()
    .eq("entry_id", entryId)
    .eq("slate_id", slateId);
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(
    supabase,
    user.id,
    "elim_admin_clear_picks",
    "survivor_elim_participants",
    entryId,
    { slate_id: slateId, picks: before ?? [] },
    { slate_id: slateId, picks: [] },
    ""
  );
  done(ADMIN_PATH, "Picks cleared");
}

export async function adminSetResultOverride(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const pickId = String(formData.get("pickId") || "");
  const raw = String(formData.get("override") || "");
  const override = raw === "win" || raw === "loss" ? raw : null;
  const { data: before } = await supabase
    .from("survivor_elim_picks")
    .select("result_override")
    .eq("id", pickId)
    .single();
  const { error } = await supabase
    .from("survivor_elim_picks")
    .update({ result_override: override })
    .eq("id", pickId);
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(
    supabase,
    user.id,
    "elim_result_override",
    "survivor_elim_picks",
    pickId,
    before ?? {},
    { result_override: override },
    ""
  );
  done(ADMIN_PATH, override ? `Result forced to ${override}` : "Result override cleared");
}
