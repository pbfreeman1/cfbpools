"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAuth";

export async function triggerSync(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  // Callable from any admin page (system page, Pickem week setup, etc.) — the
  // caller passes a hidden `returnTo` so the confirmation lands back where
  // the sync was kicked off from, defaulting to the system page.
  const returnTo = (formData.get("returnTo") as string) || "/admin/system";
  const sep = returnTo.includes("?") ? "&" : "?";

  // Optional week scope — only passed when the caller (the Pickem week-setup
  // page) includes a hidden `week` field. /admin/system's full-season "Sync
  // now" button never sends this, so it keeps syncing every week unchanged.
  const weekRaw = formData.get("week") as string | null;
  const week = weekRaw ? Number(weekRaw) : undefined;

  const { data: appSettings } = await supabase
    .from("app_settings")
    .select("current_season")
    .single();

  const { data, error } = await supabase.functions.invoke("cfbd-sync", {
    body: { year: appSettings?.current_season, triggered_by: user.id, ...(week ? { week } : {}) },
  });

  revalidatePath("/admin/system");
  revalidatePath("/admin/pickem/week");
  revalidatePath("/admin");

  if (error) {
    redirect(`${returnTo}${sep}error=` + encodeURIComponent(error.message));
  }
  if (data?.error) {
    redirect(`${returnTo}${sep}error=` + encodeURIComponent(data.error));
  }

  redirect(
    `${returnTo}${sep}synced=` +
      encodeURIComponent(
        `${data?.gamesSynced ?? 0} games, ${data?.teamsSynced ?? 0} teams, ${data?.linesSynced ?? 0} lines`
      )
  );
}

// supabase-js turns any non-2xx edge-function response into a generic
// FunctionsHttpError ("non-2xx status code") and throws the body away, but
// both sync functions report their real problem as a JSON `{ error }` body —
// so read it back off the attached Response. Returns `{ data }` on success,
// `{ failure }` otherwise.
type AdminClient = Awaited<ReturnType<typeof requireAdmin>>["supabase"];

async function invokeEdgeFunction(
  supabase: AdminClient,
  name: string,
  body: Record<string, unknown>
): Promise<{ data?: Record<string, unknown>; failure?: string }> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let detail = error.message as string;
    const res = (error as { context?: unknown }).context;
    if (res instanceof Response) {
      const parsed = await res
        .clone()
        .json()
        .catch(() => null);
      if (parsed?.error) detail = String(parsed.error);
    }
    return { failure: detail };
  }
  if (data?.error) return { failure: String(data.error) };
  return { data: (data ?? {}) as Record<string, unknown> };
}

// Week-scoped import for /admin/pickem/week, which can need CFB games
// (CFBD), NFL games (The Odds API), or both on a mixed week like CFB Week 14
// / NFL Week 13. `triggerSync` above stays the /admin/system full-season
// button and is deliberately untouched.
export async function triggerPickemImport(formData: FormData) {
  const { supabase, user } = await requireAdmin();

  const scheduleId = (formData.get("scheduleId") as string) || "";
  const league = (formData.get("league") as string) || "both";
  const returnTo = `/admin/pickem/week?schedule_id=${scheduleId}`;

  if (!scheduleId) {
    redirect(`${returnTo}&error=` + encodeURIComponent("No week selected"));
  }

  const { data: week } = await supabase
    .from("schedule")
    .select("season, week_number, nfl_week")
    .eq("id", scheduleId)
    .single();

  const runCfb = league === "cfb" || league === "both";
  const runNfl = league === "nfl" || league === "both";

  // One summary line per league that ran. A failure on either side becomes a
  // line in the same summary rather than an early redirect, so "both" always
  // reports what the other half did.
  const parts: string[] = [];

  if (runCfb) {
    const { data, failure } = await invokeEdgeFunction(supabase, "cfbd-sync", {
      year: week?.season,
      triggered_by: user.id,
      ...(week?.week_number ? { week: week.week_number } : {}),
    });
    parts.push(
      failure
        ? `CFB failed (${failure})`
        : `CFB: ${data?.gamesSynced ?? 0} games, ${data?.linesSynced ?? 0} lines`
    );
  }

  if (runNfl) {
    const { data, failure } = await invokeEdgeFunction(supabase, "nfl-sync", {
      schedule_id: scheduleId,
      triggered_by: user.id,
    });
    if (failure) {
      parts.push(`NFL failed (${failure})`);
    } else {
      const bits = [
        `NFL: ${data?.gamesSynced ?? 0} games, ${data?.spreadsWritten ?? 0} spreads`,
      ];
      const credits = data?.creditsRemaining;
      if (credits) bits.push(`${String(credits)} Odds API credits left`);
      const noSpread = (data?.noSpread ?? []) as string[];
      if (noSpread.length > 0) bits.push(`no line yet: ${noSpread.join(", ")}`);
      const skipped = (data?.skipped ?? []) as { game: string; reason: string }[];
      if (skipped.length > 0) bits.push(`skipped: ${skipped.map((s) => s.game).join(", ")}`);
      if (data?.oddsError) bits.push(`odds warning: ${String(data.oddsError)}`);
      parts.push(bits.join(" — "));
    }
  }

  revalidatePath("/admin/pickem/week");
  revalidatePath("/admin/system");
  revalidatePath("/admin");

  redirect(`${returnTo}&synced=` + encodeURIComponent(parts.join(" | ")));
}
