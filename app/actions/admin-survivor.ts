"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { computeEliminations, buildTeamResultMap, type SurvivorPick, type GameResult } from "@/lib/survivorElimination";
import { requireAdmin } from "@/lib/adminAuth";
import { logAdminAction } from "@/lib/adminActions";

export async function commitWeekResults(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const scheduleId = formData.get("scheduleId") as string;
  if (!scheduleId) {
    redirect("/admin/survivor/results?error=" + encodeURIComponent("Missing week reference"));
  }

  const { data: week, error: weekErr } = await supabase
    .from("schedule")
    .select("week_number")
    .eq("id", scheduleId)
    .eq("league", "cfb")
    .single();
  if (weekErr || !week) {
    redirect("/admin/survivor/results?error=" + encodeURIComponent("Could not load that week"));
  }
  const weekNumber = week!.week_number;

  const { data: games, error: gamesErr } = await supabase
    .from("games")
    .select("id, status, home_team_id, away_team_id, home_score, away_score")
    .eq("schedule_id", scheduleId);
  if (gamesErr) {
    redirect("/admin/survivor/results?error=" + encodeURIComponent(gamesErr.message));
  }

  const settledGames: GameResult[] = [];

  for (const game of games ?? []) {
    let status = game.status;
    let homeScore = game.home_score;
    let awayScore = game.away_score;

    // Only apply the admin's manual winner selection to games that aren't
    // already final — a synced/real result is never overwritten by this
    // form, even if a stray submission includes it.
    if (status !== "final") {
      const submittedWinner = formData.get(`game_${game.id}`) as string | null;
      if (submittedWinner === game.home_team_id || submittedWinner === game.away_team_id) {
        status = "final";
        const homeWon = submittedWinner === game.home_team_id;
        // Nominal placeholder score — Survivor only cares who won. The next
        // CFBD sync overwrites this with the real score on its normal upsert.
        homeScore = homeWon ? 1 : 0;
        awayScore = homeWon ? 0 : 1;

        const { error: updateErr } = await supabase
          .from("games")
          .update({ status, home_score: homeScore, away_score: awayScore })
          .eq("id", game.id);
        if (updateErr) {
          redirect("/admin/survivor/results?error=" + encodeURIComponent(updateErr.message));
        }
      }
    }

    settledGames.push({
      id: game.id,
      status,
      homeScore,
      awayScore,
      homeTeamId: game.home_team_id,
      awayTeamId: game.away_team_id,
    });
  }

  // Overrides are already baked into settledGames' status/scores above, so
  // this reuses the exact same map-building logic as the preview with no
  // further overrides to apply.
  const teamResult = buildTeamResultMap(settledGames, new Map());

  const { data: pickRows, error: picksErr } = await supabase
    .from("survivor_picks")
    .select(
      `entry_id, team_id, bonus_team_id, is_bonus_week,
       entry:survivor_entries!survivor_picks_entry_id_fkey(id, entry_name, entry_number, status)`
    )
    .eq("schedule_id", scheduleId);
  if (picksErr) {
    redirect("/admin/survivor/results?error=" + encodeURIComponent(picksErr.message));
  }

  const picks: SurvivorPick[] = (pickRows ?? [])
    .filter((p) => {
      const entry = p.entry as unknown as { status: string } | null;
      return entry?.status === "active";
    })
    .map((p) => {
      const entry = p.entry as unknown as { id: string; entry_name: string | null; entry_number: number };
      return {
        entryId: entry.id,
        entryName: entry.entry_name || `Entry ${entry.entry_number}`,
        isBonusWeek: p.is_bonus_week,
        teamId: p.team_id,
        bonusTeamId: p.bonus_team_id,
      };
    });

  const { eliminations } = computeEliminations(picks, teamResult, weekNumber);

  let eliminatedCount = 0;
  for (const elim of eliminations) {
    const { error: updateErr } = await supabase
      .from("survivor_entries")
      .update({ status: "eliminated", eliminated_week_number: weekNumber })
      .eq("id", elim.entryId)
      .eq("status", "active"); // guard against double-processing a re-submit

    if (updateErr) {
      console.error(`[commitWeekResults] Failed to eliminate ${elim.entryId}:`, updateErr.message);
      continue;
    }

    eliminatedCount++;
    await logAdminAction(
      supabase,
      user.id,
      "eliminate_entry",
      "survivor_entries",
      elim.entryId,
      { status: "active" },
      { status: "eliminated", eliminated_week_number: weekNumber },
      elim.reason
    );
  }

  revalidatePath("/admin/survivor/results");
  revalidatePath("/admin/survivor/entries");
  revalidatePath("/admin");
  redirect(`/admin/survivor/results?committed=${eliminatedCount}`);
}

export async function reinstateEntry(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  if (!entryId) {
    redirect("/admin/survivor/results?error=" + encodeURIComponent("Missing entry id"));
  }

  const { data: entry, error: fetchErr } = await supabase
    .from("survivor_entries")
    .select("status, eliminated_week_number")
    .eq("id", entryId)
    .single();
  if (fetchErr || !entry) {
    redirect("/admin/survivor/results?error=" + encodeURIComponent("Entry not found"));
  }

  const { error: updateErr } = await supabase
    .from("survivor_entries")
    .update({ status: "active", eliminated_week_number: null })
    .eq("id", entryId);
  if (updateErr) {
    redirect("/admin/survivor/results?error=" + encodeURIComponent(updateErr.message));
  }

  await logAdminAction(
    supabase,
    user.id,
    "reinstate_entry",
    "survivor_entries",
    entryId,
    { status: entry!.status, eliminated_week_number: entry!.eliminated_week_number },
    { status: "active", eliminated_week_number: null },
    "Manually reinstated by admin"
  );

  revalidatePath("/admin/survivor/results");
  revalidatePath("/admin/survivor/entries");
  revalidatePath("/admin");
  redirect("/admin/survivor/results?reinstated=1");
}

export async function createEntryAdmin(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const targetUserId = formData.get("userId") as string;
  const entryName = (formData.get("entryName") as string) || null;
  if (!targetUserId) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent("Pick a user"));
  }

  const { data: existing, error: existingErr } = await supabase
    .from("survivor_entries")
    .select("entry_number")
    .eq("user_id", targetUserId);
  if (existingErr) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent(existingErr.message));
  }
  if ((existing?.length ?? 0) >= 2) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent("That user already has 2 entries"));
  }
  const entryNumber = existing?.some((e) => e.entry_number === 1) ? 2 : 1;

  const { data: created, error } = await supabase
    .from("survivor_entries")
    .insert({ user_id: targetUserId, entry_number: entryNumber, entry_name: entryName })
    .select("id")
    .single();
  if (error) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent(error.message));
  }

  await logAdminAction(
    supabase,
    user.id,
    "create_entry",
    "survivor_entries",
    created!.id,
    {},
    { user_id: targetUserId, entry_number: entryNumber, entry_name: entryName },
    "Manually created by admin (deadline not enforced for admin overrides)"
  );

  revalidatePath("/admin/survivor/entries");
  revalidatePath("/admin");
  redirect("/admin/survivor/entries?created=1");
}

export async function updateEntryAdmin(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  const entryName = (formData.get("entryName") as string) || null;
  const status = formData.get("status") as string;
  const eliminatedWeekRaw = formData.get("eliminatedWeekNumber") as string;
  const eliminatedWeekNumber =
    status === "eliminated" && eliminatedWeekRaw ? Number(eliminatedWeekRaw) : null;

  const { data: before, error: fetchErr } = await supabase
    .from("survivor_entries")
    .select("entry_name, status, eliminated_week_number")
    .eq("id", entryId)
    .single();
  if (fetchErr || !before) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent("Entry not found"));
  }

  const { error } = await supabase
    .from("survivor_entries")
    .update({ entry_name: entryName, status, eliminated_week_number: eliminatedWeekNumber })
    .eq("id", entryId);
  if (error) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent(error.message));
  }

  await logAdminAction(
    supabase,
    user.id,
    "edit_entry",
    "survivor_entries",
    entryId,
    before!,
    { entry_name: entryName, status, eliminated_week_number: eliminatedWeekNumber },
    "Manually edited by admin"
  );

  revalidatePath("/admin/survivor/entries");
  revalidatePath("/admin/survivor/results");
  revalidatePath("/admin/survivor/bonus");
  revalidatePath("/admin");
  redirect("/admin/survivor/entries?updated=1");
}

export async function toggleDuesPaid(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  const nextValue = formData.get("nextValue") === "true";

  const { error } = await supabase
    .from("survivor_entries")
    .update({ dues_paid: nextValue, dues_paid_at: nextValue ? new Date().toISOString() : null })
    .eq("id", entryId);
  if (error) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent(error.message));
  }

  await logAdminAction(
    supabase,
    user.id,
    "toggle_dues_paid",
    "survivor_entries",
    entryId,
    { dues_paid: !nextValue },
    { dues_paid: nextValue },
    nextValue ? "Marked dues paid" : "Marked dues unpaid"
  );

  revalidatePath("/admin/survivor/entries");
  redirect("/admin/survivor/entries");
}

// ---------------------------------------------------------------------------
// Per-week pick editing (full season, no lock restriction)
//
// These call the admin-gated SECURITY DEFINER RPCs
// (admin_set_survivor_pick / admin_delete_survivor_pick /
// admin_set_survivor_bonus_pick / admin_delete_survivor_bonus_pick), each of
// which sets `app.bypass_survivor_locks` so the kickoff/elimination guards in
// validate_survivor_pick() are skipped. The SEC-team, has-a-game, no-reuse
// and 2-bonus-cap checks are NOT bypassed — a violation surfaces as the
// Postgres error message on the redirect.
//
// A pick row's is_bonus_week flag is derived: a DB trigger sets it whenever a
// survivor_bonus_picks row exists for that entry+week. So a week that is
// currently a bonus week must be edited through the *bonus* RPCs — routing it
// through admin_set/delete_survivor_pick would leave the survivor_bonus_picks
// row orphaned and the two tables out of sync. The helpers below detect an
// existing bonus row first and delete it (which re-syncs survivor_picks back
// to a plain regular pick via the unsync trigger) before touching the
// regular pick.

const survivorEntryDetailPath = (entryId: string) => `/admin/survivor/entries/${entryId}`;

async function snapshotSurvivorWeek(
  supabase: Awaited<ReturnType<typeof requireAdmin>>["supabase"],
  entryId: string,
  scheduleId: string
) {
  const [{ data: pick }, { data: bonus }] = await Promise.all([
    supabase
      .from("survivor_picks")
      .select("*")
      .eq("entry_id", entryId)
      .eq("schedule_id", scheduleId)
      .maybeSingle(),
    supabase
      .from("survivor_bonus_picks")
      .select("*")
      .eq("entry_id", entryId)
      .eq("schedule_id", scheduleId)
      .maybeSingle(),
  ]);
  return { pick: pick ?? null, bonus: bonus ?? null };
}

export async function adminSetSurvivorPick(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  const scheduleId = formData.get("scheduleId") as string;
  const teamId = formData.get("teamId") as string;
  const detailPath = survivorEntryDetailPath(entryId);

  if (!entryId || !scheduleId || !teamId) {
    redirect(`${detailPath}?error=` + encodeURIComponent("Missing pick reference"));
  }

  const before = await snapshotSurvivorWeek(supabase, entryId, scheduleId);

  // Currently a bonus week -> drop the bonus row first so the regular-pick
  // RPC isn't fighting the sync triggers / leaving an orphan.
  if (before.bonus) {
    const { error: delErr } = await supabase.rpc("admin_delete_survivor_bonus_pick", {
      p_entry_id: entryId,
      p_schedule_id: scheduleId,
    });
    if (delErr) {
      redirect(`${detailPath}?error=` + encodeURIComponent(delErr.message));
    }
  }

  const { error } = await supabase.rpc("admin_set_survivor_pick", {
    p_entry_id: entryId,
    p_schedule_id: scheduleId,
    p_team_id: teamId,
  });
  if (error) {
    redirect(`${detailPath}?error=` + encodeURIComponent(error.message));
  }

  await logAdminAction(
    supabase,
    user.id,
    "admin_set_survivor_pick",
    "survivor_picks",
    entryId,
    { schedule_id: scheduleId, ...before },
    { schedule_id: scheduleId, team_id: teamId, is_bonus_week: false },
    "Survivor entries — regular pick set by admin (lock bypassed)"
  );

  revalidatePath(detailPath);
  revalidatePath("/admin/survivor/entries");
  redirect(`${detailPath}?saved=1`);
}

export async function adminSetSurvivorBonusPick(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  const scheduleId = formData.get("scheduleId") as string;
  const teamAId = formData.get("teamAId") as string;
  const teamBId = formData.get("teamBId") as string;
  const detailPath = survivorEntryDetailPath(entryId);

  if (!entryId || !scheduleId || !teamAId || !teamBId) {
    redirect(
      `${detailPath}?error=` +
        encodeURIComponent("A bonus week needs both the regular team and the bonus team")
    );
  }
  if (teamAId === teamBId) {
    redirect(`${detailPath}?error=` + encodeURIComponent("A bonus week needs two different teams"));
  }

  const before = await snapshotSurvivorWeek(supabase, entryId, scheduleId);

  const { error } = await supabase.rpc("admin_set_survivor_bonus_pick", {
    p_entry_id: entryId,
    p_schedule_id: scheduleId,
    p_team_a_id: teamAId,
    p_team_b_id: teamBId,
  });
  if (error) {
    redirect(`${detailPath}?error=` + encodeURIComponent(error.message));
  }

  await logAdminAction(
    supabase,
    user.id,
    "admin_set_survivor_bonus_pick",
    "survivor_bonus_picks",
    entryId,
    { schedule_id: scheduleId, ...before },
    { schedule_id: scheduleId, team_a_id: teamAId, team_b_id: teamBId },
    "Survivor entries — bonus pick set by admin (lock bypassed)"
  );

  revalidatePath(detailPath);
  revalidatePath("/admin/survivor/entries");
  revalidatePath("/admin/survivor/bonus");
  redirect(`${detailPath}?saved=1`);
}

export async function adminDeleteSurvivorPick(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  const scheduleId = formData.get("scheduleId") as string;
  const detailPath = survivorEntryDetailPath(entryId);

  if (!entryId || !scheduleId) {
    redirect(`${detailPath}?error=` + encodeURIComponent("Missing pick reference"));
  }

  const before = await snapshotSurvivorWeek(supabase, entryId, scheduleId);

  if (before.bonus) {
    const { error: bonusErr } = await supabase.rpc("admin_delete_survivor_bonus_pick", {
      p_entry_id: entryId,
      p_schedule_id: scheduleId,
    });
    if (bonusErr) {
      redirect(`${detailPath}?error=` + encodeURIComponent(bonusErr.message));
    }
  }

  // The unsync trigger only flips is_bonus_week back off — the regular
  // survivor_picks row (now team_a) still needs removing for a full clear.
  if (before.pick) {
    const { error } = await supabase.rpc("admin_delete_survivor_pick", {
      p_entry_id: entryId,
      p_schedule_id: scheduleId,
    });
    if (error) {
      redirect(`${detailPath}?error=` + encodeURIComponent(error.message));
    }
  }

  await logAdminAction(
    supabase,
    user.id,
    "admin_clear_survivor_pick",
    "survivor_picks",
    entryId,
    { schedule_id: scheduleId, ...before },
    {},
    "Survivor entries — pick cleared by admin (lock bypassed)"
  );

  revalidatePath(detailPath);
  revalidatePath("/admin/survivor/entries");
  revalidatePath("/admin/survivor/bonus");
  redirect(`${detailPath}?cleared=1`);
}

export async function deleteEntryAdmin(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  if (!entryId) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent("Missing entry id"));
  }

  const [{ data: entry }, { data: picks }, { data: bonusPicks }] = await Promise.all([
    supabase.from("survivor_entries").select("*").eq("id", entryId).single(),
    supabase.from("survivor_picks").select("*").eq("entry_id", entryId),
    supabase.from("survivor_bonus_picks").select("*").eq("entry_id", entryId),
  ]);
  if (!entry) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent("Entry not found"));
  }

  // A full snapshot goes into admin_actions BEFORE the delete — the
  // survivor_picks_log / survivor_bonus_picks_log history rows also survive
  // (no FK to entry_id), but the live pick rows themselves won't.
  //
  // The delete itself goes through admin_delete_survivor_entry() — a
  // SECURITY DEFINER RPC that checks is_admin(), sets a transaction-local
  // flag the BEFORE DELETE lock guards on survivor_picks /
  // survivor_bonus_picks skip for this one path, then cascades. A plain
  // survivor_entries.delete() here trips those guards for every entry with
  // a kicked-off pick (i.e. all of them once Week 1 is played) and rolls
  // back — which used to look like a silent no-op in the UI.
  const { error } = await supabase.rpc("admin_delete_survivor_entry", { p_entry_id: entryId });
  if (error) {
    redirect("/admin/survivor/entries?error=" + encodeURIComponent(error.message));
  }

  // Confirm the row is actually gone rather than trusting a clean RPC return.
  const { data: stillThere } = await supabase
    .from("survivor_entries")
    .select("id")
    .eq("id", entryId)
    .maybeSingle();
  if (stillThere) {
    redirect(
      "/admin/survivor/entries?error=" +
        encodeURIComponent("Delete did not take effect — entry still exists.")
    );
  }

  await logAdminAction(
    supabase,
    user.id,
    "delete_entry",
    "survivor_entries",
    entryId,
    { entry, picks: picks ?? [], bonusPicks: bonusPicks ?? [] },
    {},
    `Deleted by admin — cascaded ${picks?.length ?? 0} pick(s), ${bonusPicks?.length ?? 0} bonus pick(s)`
  );

  revalidatePath("/admin/survivor/entries");
  revalidatePath("/admin/survivor/bonus");
  revalidatePath("/admin");
  redirect("/admin/survivor/entries?deleted=1");
}

// ---------------------------------------------------------------------------
// Missing-picks fill-in (/admin/survivor/missing-picks)
//
// The page only ever offers entries with no existing pick for the selected
// week, so unlike adminSetSurvivorPick above there's never an existing bonus
// row to unwind first — this always creates a plain regular pick. Goes
// through the same admin_set_survivor_pick RPC (bypasses the kickoff lock,
// still enforces SEC-team/no-reuse/has-a-game via validate_survivor_pick()).

export async function adminSetMissingSurvivorPick(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const entryId = formData.get("entryId") as string;
  const scheduleId = formData.get("scheduleId") as string;
  const teamId = formData.get("teamId") as string;
  const backHref = `/admin/survivor/missing-picks?schedule_id=${scheduleId}`;

  if (!entryId || !scheduleId || !teamId) {
    redirect(`${backHref}&error=` + encodeURIComponent("Missing pick reference"));
  }

  const { error } = await supabase.rpc("admin_set_survivor_pick", {
    p_entry_id: entryId,
    p_schedule_id: scheduleId,
    p_team_id: teamId,
  });
  if (error) {
    redirect(`${backHref}&error=` + encodeURIComponent(error.message));
  }

  await logAdminAction(
    supabase,
    user.id,
    "admin_set_survivor_pick",
    "survivor_picks",
    entryId,
    { schedule_id: scheduleId },
    { schedule_id: scheduleId, team_id: teamId, is_bonus_week: false },
    "Survivor entries — missing pick filled in by admin"
  );

  revalidatePath("/admin/survivor/missing-picks");
  revalidatePath("/admin/survivor/entries");
  redirect(`${backHref}&saved=1`);
}
