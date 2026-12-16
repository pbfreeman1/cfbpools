"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { fetchBowlLeaderboard, searchBowlLeaderboardRows, getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { spreadFor, type BowlLeaderboardRow } from "@/lib/bowl";
import {
  adminEmail,
  adminNewBowlEntryEmail,
  bowlEntryConfirmationEmail,
  sendEmail,
  type BowlEmailPick,
} from "@/lib/email";
import { formatKickoff, formatMonthDay } from "@/lib/formatDate";

export type PickInput = { gameId: string; teamId: string };

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; field?: "entryName" | "tiebreaker" };

function friendlyError(error: { code?: string; message?: string } | null): string {
  if (!error) return "Something went wrong — please try again.";
  if (error.code === "23505") return "That entry name is already taken — try a different one.";
  if (error.code === "23514") return "Check your entry name (1–40 characters) and tiebreaker (0–200).";
  return error.message ?? "Something went wrong — please try again.";
}

export async function checkBowlEntryNameAvailable(season: number, name: string): Promise<boolean> {
  const trimmed = name.trim();
  if (!trimmed) return true;
  const supabase = await createClient();
  const { data } = await supabase.rpc("bowl_entry_name_available", {
    p_season: season,
    p_entry_name: trimmed,
  });
  return data !== false;
}

export async function createBowlEntry(input: {
  entryName: string;
  tiebreaker: number | null;
  picks: PickInput[];
}): Promise<Result<{ entryId: string }>> {
  const name = input.entryName.trim();
  if (!name) return { ok: false, error: "Give your entry a name.", field: "entryName" };
  if (input.tiebreaker === null || !Number.isInteger(input.tiebreaker) || input.tiebreaker < 0 || input.tiebreaker > 200) {
    return { ok: false, error: "Enter a tiebreaker between 0 and 200.", field: "tiebreaker" };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "You must be logged in to create an entry." };

  const { data, error } = await supabase.rpc("create_bowl_entry", {
    p_entry_name: name,
    p_tiebreaker: input.tiebreaker,
    p_picks: input.picks.map((p) => ({ game_id: p.gameId, team_id: p.teamId })),
  });
  if (error || !data) {
    const msg = friendlyError(error);
    return { ok: false, error: msg, field: error?.code === "23505" ? "entryName" : undefined };
  }

  const entryId = data as string;
  revalidatePath("/bowl");
  revalidatePath("/bowl/leaderboard");
  await sendBowlEntryEmails(entryId, { isNew: true });
  return { ok: true, entryId };
}

export async function saveBowlEntry(input: {
  entryId: string;
  picks: PickInput[];
  tiebreaker?: number | null;
  entryName?: string | null;
  // false for admin edits on someone else's entry — no "picks updated" email.
  notify?: boolean;
}): Promise<Result<{ changed: number }>> {
  const supabase = await createClient();
  if (input.tiebreaker !== undefined && input.tiebreaker !== null) {
    if (!Number.isInteger(input.tiebreaker) || input.tiebreaker < 0 || input.tiebreaker > 200) {
      return { ok: false, error: "Enter a tiebreaker between 0 and 200.", field: "tiebreaker" };
    }
  }
  const { data, error } = await supabase.rpc("save_bowl_picks", {
    p_entry_id: input.entryId,
    p_picks: input.picks.map((p) => ({ game_id: p.gameId, team_id: p.teamId })),
    p_tiebreaker: input.tiebreaker ?? null,
    p_entry_name: input.entryName?.trim() || null,
  });
  if (error) {
    return { ok: false, error: friendlyError(error), field: error.code === "23505" ? "entryName" : undefined };
  }
  revalidatePath("/bowl");
  const changed = (data as number) ?? 0;
  if (changed > 0 && input.notify !== false) await sendBowlEntryEmails(input.entryId, { isNew: false });
  return { ok: true, changed };
}

export async function getBowlLeaderboard(season: number): Promise<BowlLeaderboardRow[] | null> {
  const supabase = await createClient();
  return fetchBowlLeaderboard(supabase, season);
}

export async function searchBowlLeaderboard(
  season: number,
  query: string
): Promise<BowlLeaderboardRow[] | null> {
  const q = query.trim().slice(0, 60);
  if (!q) return [];
  const supabase = await createClient();
  return searchBowlLeaderboardRows(supabase, season, q);
}

/** gameId -> teamId for one entry. Other people's entries: started games only. */
export async function getBowlEntryPicks(entryId: string): Promise<Record<string, string> | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_bowl_entry_picks", { p_entry_id: entryId });
  if (error || !data) return null;
  const map: Record<string, string> = {};
  for (const r of data as { game_id: string; team_id: string }[]) map[r.game_id] = r.team_id;
  return map;
}

// Never throws — email can't break the entry it's attached to.
async function sendBowlEntryEmails(entryId: string, { isNew }: { isNew: boolean }) {
  try {
    const supabase = await createClient();
    const { data: entry } = await supabase
      .from("bowl_entries")
      .select("id, entry_name, tiebreaker, user_id, season")
      .eq("id", entryId)
      .maybeSingle();
    if (!entry?.user_id) return;

    const [settings, games, { data: pickRows }, { data: profile }] = await Promise.all([
      getBowlSettings(supabase),
      getBowlGames(supabase, entry.season as number),
      supabase.from("bowl_picks").select("game_id, team_id").eq("entry_id", entryId),
      supabase
        .from("profiles")
        .select("first_name, last_name, email")
        .eq("id", entry.user_id)
        .single(),
    ]);
    if (!profile?.email) return;

    const pickByGame = new Map((pickRows ?? []).map((p) => [p.game_id as string, p.team_id as string]));
    const picks: BowlEmailPick[] = games
      .filter((g) => pickByGame.has(g.id))
      .map((g) => {
        const teamId = pickByGame.get(g.id)!;
        const team = g.home?.id === teamId ? g.home : g.away;
        const spread = g.isAts ? spreadFor(g, teamId) : null;
        return {
          bowlName: g.bowlName,
          dateLabel: formatMonthDay(g.kickoffTime),
          pickLabel: `${team?.name ?? "—"}${spread ? ` ${spread}` : ""}`,
          points: g.points,
        };
      });

    await sendEmail({
      to: profile.email as string,
      subject: isNew
        ? `You're in — Bowl Pick'em (${entry.entry_name})`
        : `Bowl Pick'em picks updated (${entry.entry_name})`,
      html: bowlEntryConfirmationEmail({
        firstName: (profile.first_name as string) || "there",
        entryName: entry.entry_name as string,
        isNew,
        tiebreaker: entry.tiebreaker as number | null,
        picks,
        entryFee: settings.entryFee,
        venmoHandle: settings.venmoHandle,
      }),
      stream: "picks",
    });

    const admin = adminEmail();
    if (isNew && admin) {
      const { data: summary } = await supabase.rpc("get_bowl_pool_summary", {
        p_season: entry.season,
      });
      const ecount = (Array.isArray(summary) ? summary[0]?.ecount : summary?.ecount) ?? 0;
      await sendEmail({
        to: admin,
        subject: `New Bowl Pick'em entry #${ecount} — "${entry.entry_name}"`,
        html: adminNewBowlEntryEmail({
          name: `${profile.first_name ?? ""} ${profile.last_name ?? ""}`.trim(),
          email: profile.email as string,
          entryName: entry.entry_name as string,
          entryCount: ecount,
          createdAt: formatKickoff(new Date()),
        }),
        stream: "picks",
      });
    }
  } catch (err) {
    console.error("[sendBowlEntryEmails] failed:", err);
  }
}
