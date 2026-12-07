"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin } from "@/lib/adminAuth";
import {
  TIEBREAKER_OPTION_CODES,
  GUARANTEED_AMOUNTS,
  type TiebreakerOptionCode,
} from "@/lib/survivorTiebreaker";

const VOTE_PATH = "/survivor/tiebreaker";

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

// Ownership, alive status, open/deadline and value checks are all enforced
// again by validate_survivor_tiebreaker_vote() + table CHECKs + RLS — these
// app-side checks just turn the common mistakes into friendly messages.
export async function submitTiebreakerVote(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const entryId = String(formData.get("entryId") || "");
  const split = String(formData.get("split") || "");
  const ranks = [formData.get("rank_1"), formData.get("rank_2"), formData.get("rank_3")].map((r) =>
    String(r || "")
  );
  const amount = Number(formData.get("amount"));

  if (!entryId) fail(VOTE_PATH, "Missing entry");
  if (split !== "yes" && split !== "no") fail(VOTE_PATH, "Answer Question 1 (split the pot)");
  if (ranks.some((r) => !TIEBREAKER_OPTION_CODES.includes(r as TiebreakerOptionCode))) {
    fail(VOTE_PATH, "Pick a 1st, 2nd and 3rd choice in Question 2");
  }
  if (new Set(ranks).size !== 3) {
    fail(VOTE_PATH, "Your 1st, 2nd and 3rd choices must all be different");
  }
  if (!(GUARANTEED_AMOUNTS as readonly number[]).includes(amount)) {
    fail(VOTE_PATH, "Answer Question 3 (guaranteed payout amount)");
  }

  const { error } = await supabase.from("survivor_tiebreaker_votes").upsert(
    {
      entry_id: entryId,
      user_id: user.id,
      split_pot: split === "yes",
      rank_1: ranks[0],
      rank_2: ranks[1],
      rank_3: ranks[2],
      guaranteed_amount: amount,
    },
    { onConflict: "entry_id" }
  );
  if (error) fail(VOTE_PATH, error.message);

  revalidatePath(VOTE_PATH);
  revalidatePath("/survivor");
  redirect(`${VOTE_PATH}?saved=1`);
}

// Admin: open/close the survey and set its deadline. The deadline is entered
// as an Eastern wall-clock time (datetime-local input) and converted to an
// absolute timestamp here.
export async function updateTiebreakerSettings(formData: FormData) {
  // updated_at / updated_by are set by trg_app_settings_meta, same as the
  // Season settings page; no admin_actions row (app_settings has no uuid id).
  const { supabase } = await requireAdmin();
  const path = "/admin/survivor/tiebreaker";

  const open = formData.get("open") === "on";
  const deadlineLocal = String(formData.get("deadline") || "");
  const deadline = deadlineLocal ? easternLocalToIso(deadlineLocal) : null;
  if (deadlineLocal && !deadline) fail(path, "Invalid deadline");

  const { error } = await supabase
    .from("app_settings")
    .update({ survivor_tiebreaker_open: open, survivor_tiebreaker_deadline: deadline })
    .eq("id", true);
  if (error) fail(path, error.message);

  revalidatePath(path);
  revalidatePath(VOTE_PATH);
  revalidatePath("/survivor");
  redirect(`${path}?saved=1`);
}

// "2026-12-10T23:59" (America/New_York wall clock) -> ISO string. DST-aware:
// finds the zone's offset at that instant via Intl rather than assuming EST.
function easternLocalToIso(local: string): string | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offsetMinutes = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(new Date(instant));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    return (wall - instant) / 60000;
  };
  const guess = asUtc - offsetMinutes(asUtc) * 60000;
  const exact = asUtc - offsetMinutes(guess) * 60000;
  return new Date(exact).toISOString();
}
