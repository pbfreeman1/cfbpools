"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/adminAuth";
import { logAdminAction } from "@/lib/adminActions";
import { DEFAULT_SLATES } from "@/lib/survivorEliminator";
import { easternDate, easternLocalToIso } from "@/lib/easternTime";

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

// "gameId:teamId" from the pick form's radio value.
function parseChoice(v: FormDataEntryValue | null): { gameId: string; teamId: string } | null {
  const [gameId, teamId] = String(v || "").split(":");
  return gameId && teamId ? { gameId, teamId } : null;
}

// ------------------------------------------------------------------ player

// Open slate, alive entry, kickoff lock, SEC team in a slate game, and
// ownership are all enforced by validate_survivor_elim_pick() + RLS — the
// checks here only turn common mistakes into friendly messages.
export async function saveEliminatorPick(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const entryId = String(formData.get("entryId") || "");
  const slateId = String(formData.get("slateId") || "");
  const choice = parseChoice(formData.get("choice"));
  if (!entryId || !slateId) fail(PLAYER_PATH, "Missing entry or slate");
  if (!choice) fail(PLAYER_PATH, "Choose a team first");

  const { error } = await supabase.from("survivor_elim_picks").upsert(
    {
      entry_id: entryId,
      user_id: user.id,
      slate_id: slateId,
      bowl_game_id: choice.gameId,
      team_id: choice.teamId,
    },
    { onConflict: "entry_id,slate_id" }
  );
  if (error) fail(PLAYER_PATH, error.message);
  done(PLAYER_PATH, "Pick saved. You can change it until that game kicks off.");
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
    .insert(DEFAULT_SLATES.map((s) => ({ season, slate_number: s.number, label: s.label })))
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
  done(ADMIN_PATH, `Created ${DEFAULT_SLATES.length} slates with ${links.length} games`);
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
  if (!label) fail(ADMIN_PATH, "Slate name can't be blank");
  if (lockLocal && !lockAt) fail(ADMIN_PATH, "Invalid lock time");
  const { error } = await supabase
    .from("survivor_elim_slates")
    .update({ label, lock_at: lockAt, picks_open: formData.get("picksOpen") === "on" })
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
// but still has to be an SEC team in a game in that slate.
export async function adminSetEliminatorPick(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const entryId = String(formData.get("entryId") || "");
  const slateId = String(formData.get("slateId") || "");
  const choice = parseChoice(formData.get("choice"));
  if (!choice) fail(ADMIN_PATH, "Choose a team");

  const [{ data: entry }, { data: before }] = await Promise.all([
    supabase.from("survivor_entries").select("user_id").eq("id", entryId).single(),
    supabase
      .from("survivor_elim_picks")
      .select("id, team_id, bowl_game_id")
      .eq("entry_id", entryId)
      .eq("slate_id", slateId)
      .maybeSingle(),
  ]);
  if (!entry) fail(ADMIN_PATH, "Entry not found");

  const { data: saved, error } = await supabase
    .from("survivor_elim_picks")
    .upsert(
      {
        entry_id: entryId,
        user_id: entry.user_id,
        slate_id: slateId,
        bowl_game_id: choice.gameId,
        team_id: choice.teamId,
      },
      { onConflict: "entry_id,slate_id" }
    )
    .select("id")
    .single();
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(
    supabase,
    user.id,
    "elim_admin_set_pick",
    "survivor_elim_picks",
    saved.id,
    before ?? {},
    { team_id: choice.teamId, bowl_game_id: choice.gameId },
    String(formData.get("note") || "")
  );
  done(ADMIN_PATH, "Pick saved");
}

export async function adminClearEliminatorPick(formData: FormData) {
  const { supabase, user } = await requireAdmin();
  const pickId = String(formData.get("pickId") || "");
  const { data: before } = await supabase
    .from("survivor_elim_picks")
    .select("entry_id, slate_id, team_id, bowl_game_id, result_override")
    .eq("id", pickId)
    .single();
  const { error } = await supabase.from("survivor_elim_picks").delete().eq("id", pickId);
  if (error) fail(ADMIN_PATH, error.message);
  await logAdminAction(supabase, user.id, "elim_admin_clear_pick", "survivor_elim_picks", pickId, before ?? {}, {}, "");
  done(ADMIN_PATH, "Pick cleared");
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
