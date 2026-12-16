"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAuth";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { logAdminAction } from "@/lib/adminActions";
import { fromEtInputValue } from "@/lib/formatDate";
import { bowlBroadcastEmail, sendBulkEmails } from "@/lib/email";
import { getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { isPickable } from "@/lib/bowl";

const ROUNDS = ["bowl", "cfp_r1", "cfp_qf", "cfp_sf", "cfp_final"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function str(fd: FormData, key: string): string {
  return ((fd.get(key) as string | null) ?? "").trim();
}
function optStr(fd: FormData, key: string): string | null {
  return str(fd, key) || null;
}
function optInt(fd: FormData, key: string): number | null {
  const v = str(fd, key);
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}
function optNum(fd: FormData, key: string): number | null {
  const v = str(fd, key);
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function bool(fd: FormData, key: string): boolean {
  const v = fd.get(key);
  return v === "on" || v === "true" || v === "1";
}
function back(path: string, kind: "saved" | "error", msg: string): never {
  const sep = path.includes("?") ? "&" : "?";
  redirect(`${path}${sep}${kind}=${encodeURIComponent(msg)}`);
}
function revalidateBowl() {
  for (const p of ["/bowl", "/bowl/leaderboard", "/bowl/games", "/bowl/rules", "/admin/bowl", "/admin/bowl/games", "/admin/bowl/entries", "/"]) {
    revalidatePath(p);
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function updateBowlSettings(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const { data: before } = await supabase.from("bowl_settings").select("*").single();
  const deadlineLocal = str(fd, "entry_deadline_override");
  const update = {
    season: optInt(fd, "season") ?? before?.season,
    signups_open: bool(fd, "signups_open"),
    entry_deadline_override: deadlineLocal ? fromEtInputValue(deadlineLocal) : null,
    max_entries_per_user: optInt(fd, "max_entries_per_user") ?? 3,
    entry_fee: optNum(fd, "entry_fee") ?? 25,
    venmo_handle: str(fd, "venmo_handle") || "@brentfreeman1",
    payout_note: optStr(fd, "payout_note"),
    cfp_lines_note: optStr(fd, "cfp_lines_note"),
    announcement: optStr(fd, "announcement"),
  };
  const { error } = await supabase.from("bowl_settings").update(update).eq("id", true);
  if (error) back("/admin/bowl", "error", error.message);
  await logAdminAction(supabase, user.id, "update_bowl_settings", "bowl_settings", "singleton", before ?? {}, update, "Bowl Pick'em settings");
  revalidateBowl();
  back("/admin/bowl", "saved", "Settings saved");
}

export async function updateBowlRoundPoints(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  for (const round of ROUNDS) {
    const pts = optInt(fd, `points_${round}`);
    if (pts === null) continue;
    const { error } = await supabase.from("bowl_rounds").update({ points: pts }).eq("round", round);
    if (error) back("/admin/bowl", "error", error.message);
  }
  await logAdminAction(supabase, user.id, "update_bowl_round_points", "bowl_rounds", "all", {}, Object.fromEntries(fd), "Bowl round points");
  revalidateBowl();
  back("/admin/bowl", "saved", "Round points saved");
}

// ---------------------------------------------------------------------------
// CFBD sync
// ---------------------------------------------------------------------------

type AdminClient = Awaited<ReturnType<typeof requireAdmin>>["supabase"];

async function invokeBowlSync(supabase: AdminClient, body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("bowl-sync", { body });
  if (error) {
    let detail = error.message as string;
    const res = (error as { context?: unknown }).context;
    if (res instanceof Response) {
      const parsed = await res.clone().json().catch(() => null);
      if (parsed?.error) detail = String(parsed.error);
    }
    return { failure: detail };
  }
  if (data?.error) return { failure: String(data.error) };
  return { data: (data ?? {}) as Record<string, unknown> };
}

export async function runBowlImport(fd: FormData) {
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const returnTo = str(fd, "returnTo") || "/admin/bowl";
  const { data, failure } = await invokeBowlSync(supabase, { mode: "import", season: settings.season });
  revalidateBowl();
  if (failure) back(returnTo, "error", `Import failed: ${failure}`);
  const unmatched = (data?.unmatchedSeeds as string[] | undefined) ?? [];
  const unknown = (data?.unknownTeams as string[] | undefined) ?? [];
  const parts = [
    `CFBD games: ${data?.cfbdGames ?? 0}`,
    `matched ${data?.matched ?? 0}`,
    `added ${data?.inserted ?? 0}`,
    `lines ${data?.linesUpdated ?? 0}`,
    ...(unmatched.length ? [`still unmatched: ${unmatched.join(", ")}`] : []),
    ...(unknown.length ? [`teams not in master_teams: ${unknown.join(", ")}`] : []),
    ...(data?.linesError ? [`lines error: ${data.linesError}`] : []),
  ];
  back(returnTo, "saved", parts.join(" · "));
}

export async function runBowlLiveSync(fd: FormData) {
  const { supabase } = await requireAdmin();
  const returnTo = str(fd, "returnTo") || "/admin/bowl";
  const { data, failure } = await invokeBowlSync(supabase, { mode: "live" });
  revalidateBowl();
  if (failure) back(returnTo, "error", `Score sync failed: ${failure}`);
  back(
    returnTo,
    "saved",
    data?.noop ? "No games in progress — nothing to update" : `Scores: ${data?.updates ?? 0} live updates, ${data?.finals ?? 0} finals`
  );
}

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

export async function saveBowlGame(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const id = str(fd, "id");
  const returnTo = str(fd, "returnTo") || "/admin/bowl/games";
  const kickoff = fromEtInputValue(str(fd, "kickoff_time"));
  if (!str(fd, "bowl_name")) back(returnTo, "error", "Bowl name is required");
  if (!kickoff) back(returnTo, "error", "Kickoff date/time is required");
  const round = str(fd, "round");
  if (!ROUNDS.includes(round)) back(returnTo, "error", "Pick a round");

  const homeScore = optInt(fd, "home_score");
  const awayScore = optInt(fd, "away_score");
  const row = {
    bowl_name: str(fd, "bowl_name"),
    full_name: optStr(fd, "full_name"),
    logo_url: optStr(fd, "logo_url"),
    round,
    kickoff_time: kickoff,
    venue: optStr(fd, "venue"),
    city: optStr(fd, "city"),
    tv_network: optStr(fd, "tv_network"),
    home_team_id: optStr(fd, "home_team_id"),
    away_team_id: optStr(fd, "away_team_id"),
    home_seed: optInt(fd, "home_seed"),
    away_seed: optInt(fd, "away_seed"),
    home_spread: optNum(fd, "home_spread"),
    spread_locked: bool(fd, "spread_locked"),
    status: str(fd, "status") || "scheduled",
    home_score: homeScore,
    away_score: awayScore,
    included: bool(fd, "included"),
    picks_open: bool(fd, "picks_open"),
  };
  if (row.home_team_id && row.home_team_id === row.away_team_id) back(returnTo, "error", "Home and away can't be the same team");

  if (id) {
    const { data: before } = await supabase.from("bowl_games").select("*").eq("id", id).single();
    const { error } = await supabase.from("bowl_games").update(row).eq("id", id);
    if (error) back(returnTo, "error", error.message);
    await logAdminAction(supabase, user.id, "update_bowl_game", "bowl_games", id, before ?? {}, row, `Bowl game — ${row.bowl_name}`);
  } else {
    const settings = await getBowlSettings(supabase);
    const { data, error } = await supabase
      .from("bowl_games")
      .insert({ ...row, season: settings.season, source: "manual" })
      .select("id")
      .single();
    if (error) back(returnTo, "error", error.message);
    await logAdminAction(supabase, user.id, "create_bowl_game", "bowl_games", data!.id, {}, row, `Bowl game added — ${row.bowl_name}`);
  }
  revalidateBowl();
  back(returnTo, "saved", `${row.bowl_name} saved`);
}

export async function uploadBowlLogo(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const id = str(fd, "id");
  const returnTo = str(fd, "returnTo") || "/admin/bowl/games";
  const file = fd.get("logo") as File | null;
  if (!id || !file || file.size === 0) back(returnTo, "error", "Choose an image file first");
  if (file!.size > 2 * 1024 * 1024) back(returnTo, "error", "Logo must be under 2 MB");
  if (!/^image\/(png|jpe?g|webp|svg\+xml|gif)$/.test(file!.type)) back(returnTo, "error", "Logo must be PNG, JPG, WebP, SVG or GIF");
  const ext = file!.name.split(".").pop()?.toLowerCase() || "png";
  const path = `${id}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("bowl-logos").upload(path, file!, {
    contentType: file!.type,
    upsert: true,
  });
  if (error) back(returnTo, "error", `Upload failed: ${error.message}`);
  const { data } = supabase.storage.from("bowl-logos").getPublicUrl(path);
  const { error: upErr } = await supabase.from("bowl_games").update({ logo_url: data.publicUrl }).eq("id", id);
  if (upErr) back(returnTo, "error", upErr.message);
  await logAdminAction(supabase, user.id, "upload_bowl_logo", "bowl_games", id, {}, { logo_url: data.publicUrl }, "Bowl logo uploaded");
  revalidateBowl();
  back(returnTo, "saved", "Logo uploaded");
}

export async function deleteBowlGame(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const id = str(fd, "id");
  const { data: before } = await supabase.from("bowl_games").select("*").eq("id", id).single();
  const { count } = await supabase.from("bowl_picks").select("id", { count: "exact", head: true }).eq("game_id", id);
  if ((count ?? 0) > 0 && str(fd, "confirm") !== "DELETE") {
    back("/admin/bowl/games", "error", `${before?.bowl_name} has ${count} picks — type DELETE to confirm, or uncheck "Included" instead`);
  }
  const { error } = await supabase.from("bowl_games").delete().eq("id", id);
  if (error) back("/admin/bowl/games", "error", error.message);
  await logAdminAction(supabase, user.id, "delete_bowl_game", "bowl_games", id, before ?? {}, {}, `Bowl game deleted (${count ?? 0} picks removed)`);
  revalidateBowl();
  back("/admin/bowl/games", "saved", `${before?.bowl_name ?? "Game"} deleted`);
}

/** Open/close picks for every game in a round at once ("open the quarterfinals"). */
export async function setBowlRoundOpen(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const round = str(fd, "round");
  const open = bool(fd, "open");
  const settings = await getBowlSettings(supabase);
  if (!ROUNDS.includes(round)) back("/admin/bowl/games", "error", "Unknown round");
  const { error } = await supabase
    .from("bowl_games")
    .update({ picks_open: open })
    .eq("season", settings.season)
    .eq("round", round);
  if (error) back("/admin/bowl/games", "error", error.message);
  await logAdminAction(supabase, user.id, "set_bowl_round_open", "bowl_games", round, {}, { picks_open: open }, `Bowl round ${round} ${open ? "opened" : "closed"}`);
  revalidateBowl();
  back("/admin/bowl/games", "saved", `${round} picks ${open ? "opened" : "closed"}`);
}

/** Freeze (or unfreeze) the lines for a round so CFBD imports stop moving them. */
export async function setBowlRoundSpreadLock(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const round = str(fd, "round");
  const locked = bool(fd, "locked");
  const settings = await getBowlSettings(supabase);
  const { error } = await supabase
    .from("bowl_games")
    .update({ spread_locked: locked })
    .eq("season", settings.season)
    .eq("round", round);
  if (error) back("/admin/bowl/games", "error", error.message);
  await logAdminAction(supabase, user.id, "set_bowl_round_spread_lock", "bowl_games", round, {}, { spread_locked: locked }, `Bowl ${round} lines ${locked ? "locked" : "unlocked"}`);
  revalidateBowl();
  back("/admin/bowl/games", "saved", `${round} lines ${locked ? "locked" : "unlocked"}`);
}

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

export async function updateBowlEntryAdmin(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const id = str(fd, "id");
  const returnTo = str(fd, "returnTo") || `/admin/bowl/entries/${id}`;
  const { data: before } = await supabase.from("bowl_entries").select("*").eq("id", id).single();
  const update = {
    entry_name: str(fd, "entry_name"),
    tiebreaker: optInt(fd, "tiebreaker"),
    paid: bool(fd, "paid"),
    is_ecount_eligible: bool(fd, "is_ecount_eligible"),
    admin_note: optStr(fd, "admin_note"),
    entrant_email: optStr(fd, "entrant_email"),
  };
  const { error } = await supabase.from("bowl_entries").update(update).eq("id", id);
  if (error) back(returnTo, "error", error.code === "23505" ? "That entry name is taken" : error.message);
  await logAdminAction(supabase, user.id, "update_bowl_entry", "bowl_entries", id, before ?? {}, update, `Bowl entry — ${update.entry_name}`);
  revalidateBowl();
  back(returnTo, "saved", "Entry saved");
}

export async function toggleBowlEntryFlag(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const id = str(fd, "id");
  const field = str(fd, "field");
  const returnTo = str(fd, "returnTo") || "/admin/bowl/entries";
  if (field !== "paid" && field !== "is_ecount_eligible") back(returnTo, "error", "Unknown field");
  const { data: before } = await supabase.from("bowl_entries").select("entry_name, paid, is_ecount_eligible").eq("id", id).single();
  const next = !(before as Record<string, unknown> | null)?.[field];
  const { error } = await supabase.from("bowl_entries").update({ [field]: next }).eq("id", id);
  if (error) back(returnTo, "error", error.message);
  await logAdminAction(supabase, user.id, `toggle_bowl_entry_${field}`, "bowl_entries", id, before ?? {}, { [field]: next }, `Bowl entry ${before?.entry_name}`);
  revalidateBowl();
  back(returnTo, "saved", `${before?.entry_name}: ${field === "paid" ? (next ? "marked paid" : "marked unpaid") : next ? "counts toward eCount" : "excluded from eCount"}`);
}

export async function deleteBowlEntryAdmin(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const id = str(fd, "id");
  const { data: before } = await supabase.from("bowl_entries").select("*").eq("id", id).single();
  const { error } = await supabase.from("bowl_entries").delete().eq("id", id);
  if (error) back("/admin/bowl/entries", "error", error.message);
  await logAdminAction(supabase, user.id, "delete_bowl_entry", "bowl_entries", id, before ?? {}, {}, `Bowl entry deleted — ${before?.entry_name}`);
  revalidateBowl();
  back("/admin/bowl/entries", "saved", `Deleted ${before?.entry_name ?? "entry"}`);
}

/**
 * Admin-created entry: for someone who paid but won't sign up, or a house
 * entry. Optionally linked to an existing account by email. Picks are then
 * made on the entry's admin page.
 */
export async function createBowlEntryAdmin(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const name = str(fd, "entry_name");
  const email = str(fd, "email").toLowerCase();
  if (!name) back("/admin/bowl/entries/new", "error", "Entry name is required");
  if (email && !EMAIL_RE.test(email)) back("/admin/bowl/entries/new", "error", "Enter a valid email");

  let userId: string | null = null;
  if (email && bool(fd, "link_account")) {
    const { data: profile } = await supabase.from("profiles").select("id").ilike("email", email).maybeSingle();
    if (!profile) back("/admin/bowl/entries/new", "error", `No account found for ${email} — uncheck "Link to account" to create it unlinked`);
    userId = profile!.id as string;
  }
  const { data, error } = await supabase
    .from("bowl_entries")
    .insert({
      season: settings.season,
      user_id: userId,
      entrant_email: email || null,
      entry_name: name,
      tiebreaker: optInt(fd, "tiebreaker"),
      source: "admin",
      paid: bool(fd, "paid"),
      admin_note: optStr(fd, "admin_note"),
    })
    .select("id")
    .single();
  if (error) back("/admin/bowl/entries/new", "error", error.code === "23505" ? "That entry name is taken" : error.message);
  await logAdminAction(supabase, user.id, "create_bowl_entry", "bowl_entries", data!.id, {}, { name, email, userId }, "Admin-created bowl entry");
  revalidateBowl();
  redirect(`/admin/bowl/entries/${data!.id}?saved=${encodeURIComponent("Entry created — make its picks below")}`);
}

// ---------------------------------------------------------------------------
// Exclusions (mirror Pick'em's)
// ---------------------------------------------------------------------------

const EXCL = "/admin/bowl/exclusions";

export async function addBowlExclusion(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const kind = str(fd, "kind");
  const note = optStr(fd, "note");
  if (kind === "rownum") {
    const rownum = Number(str(fd, "value"));
    if (!Number.isInteger(rownum) || rownum < 0) back(EXCL, "error", "Row number must be a whole number");
    const { error } = await supabase.from("bowl_rownum_exclusions").insert({ rownum, note });
    if (error) back(EXCL, "error", error.code === "23505" ? "Already excluded" : error.message);
    await logAdminAction(supabase, user.id, "add_bowl_rownum_exclusion", "bowl_rownum_exclusions", String(rownum), {}, { rownum, note }, "Bowl exclusion added");
  } else {
    const email = str(fd, "value").toLowerCase();
    if (!EMAIL_RE.test(email)) back(EXCL, "error", "Enter a valid email");
    const { error } = await supabase.from("bowl_admin_emails").insert({ email, note });
    if (error) back(EXCL, "error", error.code === "23505" ? "Already excluded" : error.message);
    await logAdminAction(supabase, user.id, "add_bowl_email_exclusion", "bowl_admin_emails", email, {}, { email, note }, "Bowl exclusion added");
  }
  revalidatePath(EXCL);
  back(EXCL, "saved", "Exclusion added — applies to entries created from now on (use the eCount toggle for existing ones)");
}

export async function toggleBowlExclusion(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const kind = str(fd, "kind");
  const value = str(fd, "value");
  const table = kind === "rownum" ? "bowl_rownum_exclusions" : "bowl_admin_emails";
  const key = kind === "rownum" ? "rownum" : "email";
  const keyVal = kind === "rownum" ? Number(value) : value;
  const { data: before } = await supabase.from(table).select("active").eq(key, keyVal).single();
  const next = !before?.active;
  const { error } = await supabase.from(table).update({ active: next }).eq(key, keyVal);
  if (error) back(EXCL, "error", error.message);
  await logAdminAction(supabase, user.id, `toggle_${table}`, table, value, before ?? {}, { active: next }, "Bowl exclusion toggled");
  revalidatePath(EXCL);
  back(EXCL, "saved", "Saved");
}

export async function deleteBowlExclusion(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const kind = str(fd, "kind");
  const value = str(fd, "value");
  const table = kind === "rownum" ? "bowl_rownum_exclusions" : "bowl_admin_emails";
  const key = kind === "rownum" ? "rownum" : "email";
  const { error } = await supabase.from(table).delete().eq(key, kind === "rownum" ? Number(value) : value);
  if (error) back(EXCL, "error", error.message);
  await logAdminAction(supabase, user.id, `delete_${table}`, table, value, {}, {}, "Bowl exclusion deleted");
  revalidatePath(EXCL);
  back(EXCL, "saved", "Deleted");
}

/** Copy the season's eCount-eligible exclusions from Pick'em in one click. */
export async function importPickemExclusions() {
  const { supabase, user } = await requireAdmin();
  const { data: emails } = await supabase.from("pickem_admin_emails").select("email, note").eq("active", true);
  let added = 0;
  for (const e of emails ?? []) {
    const { error } = await supabase
      .from("bowl_admin_emails")
      .insert({ email: (e.email as string).toLowerCase(), note: (e.note as string | null) ?? "Copied from Pick'em" });
    if (!error) added++;
  }
  await logAdminAction(supabase, user.id, "import_pickem_exclusions", "bowl_admin_emails", "bulk", {}, { added }, "Copied Pick'em email exclusions");
  revalidatePath(EXCL);
  back(EXCL, "saved", `Copied ${added} email exclusion${added === 1 ? "" : "s"} from Pick'em`);
}

// ---------------------------------------------------------------------------
// Email tools
// ---------------------------------------------------------------------------

type EntryEmailRow = { id: string; entrant_email: string | null; user: { email: string | null } | null };

async function entrantRows(supabase: AdminClient, season: number) {
  const { data } = await supabase
    .from("bowl_entries")
    .select("id, entrant_email, user:profiles!bowl_entries_user_id_fkey(email)")
    .eq("season", season);
  return (data ?? []) as unknown as EntryEmailRow[];
}

async function missingPickEmails(supabase: AdminClient, season: number): Promise<string[]> {
  const [rows, games, picks] = await Promise.all([
    entrantRows(supabase, season),
    getBowlGames(supabase, season),
    fetchAll<{ entry_id: string; game_id: string }>((from, to) =>
      supabase.from("bowl_picks").select("entry_id, game_id").order("id").range(from, to)
    ),
  ]);
  const now = Date.now();
  const open = games.filter((g) => isPickable(g, now)).map((g) => g.id);
  const have = new Set((picks ?? []).map((p) => `${p.entry_id}:${p.game_id}`));
  return [
    ...new Set(
      rows
        .filter((r) => open.some((gid) => !have.has(`${r.id}:${gid}`)))
        .map((r) => (r.user?.email ?? r.entrant_email ?? "").toLowerCase())
        .filter(Boolean)
    ),
  ];
}

export async function copyBowlEntrantEmails(): Promise<string[]> {
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const rows = await entrantRows(supabase, settings.season);
  return [...new Set(rows.map((r) => (r.user?.email ?? r.entrant_email ?? "").toLowerCase()).filter(Boolean))];
}

export async function copyBowlMissingPickEmails(): Promise<string[]> {
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  return missingPickEmails(supabase, settings.season);
}

export async function copyBowlUnpaidEmails(): Promise<string[]> {
  const { supabase } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const { data } = await supabase
    .from("bowl_entries")
    .select("entrant_email, user:profiles!bowl_entries_user_id_fkey(email)")
    .eq("season", settings.season)
    .eq("paid", false);
  return [
    ...new Set(
      ((data ?? []) as unknown as { entrant_email: string | null; user: { email: string | null } | null }[])
        .map((r) => (r.user?.email ?? r.entrant_email ?? "").toLowerCase())
        .filter(Boolean)
    ),
  ];
}

/** Bulk notice to the field: "next round is open" or "you're missing picks". */
export async function sendBowlNotice(fd: FormData) {
  const { supabase, user } = await requireAdmin();
  const settings = await getBowlSettings(supabase);
  const audience = str(fd, "audience");
  const subject = str(fd, "subject");
  const message = str(fd, "message");
  if (!subject || !message) back("/admin/bowl", "error", "Subject and message are required");
  if (str(fd, "confirm") !== "SEND") back("/admin/bowl", "error", 'Type SEND to confirm the email blast');

  const recipients =
    audience === "missing"
      ? await missingPickEmails(supabase, settings.season)
      : [...new Set((await entrantRows(supabase, settings.season)).map((r) => (r.user?.email ?? r.entrant_email ?? "").toLowerCase()).filter(Boolean))];
  if (recipients.length === 0) back("/admin/bowl", "error", "No recipients for that audience");

  const bodyHtml = message
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`)
    .join("");
  const result = await sendBulkEmails(recipients, (_email, unsubUrl) => ({
    subject,
    html: bowlBroadcastEmail({ heading: subject, bodyHtml, unsubUrl }),
  }));
  await logAdminAction(supabase, user.id, "send_bowl_notice", "bowl_entries", audience || "all", {}, { subject, ...result }, "Bowl email notice");
  if (result.failed > 0) back("/admin/bowl", "error", `Sent ${result.sent}, failed ${result.failed}: ${result.error ?? ""}`);
  back("/admin/bowl", "saved", `Sent to ${result.sent} entrant${result.sent === 1 ? "" : "s"}${result.skipped ? ` (${result.skipped} unsubscribed, skipped)` : ""}`);
}

// ---------------------------------------------------------------------------
// Exclusion-list picks board (/admin/bowl/exclusions) — set one pick on any
// entry at any time. Goes through save_bowl_picks as the signed-in admin, so
// validate_bowl_pick still checks the team is in the game but skips the
// picks_open / kickoff lock (is_admin() bypass). bowl_picks_log records it.
// ---------------------------------------------------------------------------
export async function adminSetBowlPick(input: {
  entryId: string;
  gameId: string;
  teamId: string;
}): Promise<{ ok: true; changed: number } | { ok: false; error: string }> {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase.rpc("save_bowl_picks", {
    p_entry_id: input.entryId,
    p_picks: [{ game_id: input.gameId, team_id: input.teamId }],
    p_tiebreaker: null,
    p_entry_name: null,
  });
  if (error) return { ok: false, error: error.message ?? "Couldn't save that pick." };
  revalidateBowl();
  revalidatePath(EXCL);
  revalidatePath(`/admin/bowl/entries/${input.entryId}`);
  return { ok: true, changed: (data as number) ?? 0 };
}
