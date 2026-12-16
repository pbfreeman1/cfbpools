import { createServiceClient } from "@/lib/supabase/service";
import { fetchAll } from "@/lib/supabase/fetchAll";

// Node runtime (service-role supabase-js client); never statically cached.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Read-only export of a season's Bowl Pick'em entries, for the payment-
 * verification Google Sheet (Apps Script). Same auth as
 * /api/admin/pickem-entries: `Authorization: Bearer $PAYMENT_EXPORT_TOKEN`.
 *
 * GET /api/admin/bowl-entries?season=2026
 *
 * Returns every entry for the season EXCEPT entries with no resolvable email
 * (profile email, else entrant_email), sorted by first name, last name, row #.
 */

type EntryRow = {
  id: string;
  entry_name: string;
  entrant_email: string | null;
  rownum: number | null;
  is_ecount_eligible: boolean;
  paid: boolean;
  source: string;
  created_at: string;
  user: { first_name: string | null; last_name: string | null; email: string | null } | null;
};

export async function GET(req: Request) {
  const token = process.env.PAYMENT_EXPORT_TOKEN;
  const authHeader = req.headers.get("authorization");
  if (!token || authHeader !== `Bearer ${token}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const season = Number(new URL(req.url).searchParams.get("season"));
  if (!Number.isInteger(season)) {
    return Response.json({ error: "season (integer) is required" }, { status: 400 });
  }

  const supabase = createServiceClient();

  // Paged — PostgREST silently truncates at 1,000 rows.
  const entries = await fetchAll<EntryRow>((from, to) =>
    supabase
      .from("bowl_entries")
      .select(
        `id, entry_name, entrant_email, rownum, is_ecount_eligible, paid, source, created_at,
         user:profiles!bowl_entries_user_id_fkey(first_name, last_name, email)`
      )
      .eq("season", season)
      .order("id")
      .range(from, to)
  );

  const out = entries
    .map((e) => ({
      first_name: (e.user?.first_name ?? "").trim(),
      last_name: (e.user?.last_name ?? "").trim(),
      email: (e.user?.email ?? e.entrant_email ?? "").trim(),
      entry_name: (e.entry_name ?? "").trim(),
      rownum: e.rownum,
      is_ecount_eligible: e.is_ecount_eligible,
      paid: e.paid,
      source: e.source,
      created_at: e.created_at,
    }))
    .filter((e) => e.email !== ""); // drop test entries (no email)

  out.sort(
    (a, b) =>
      a.first_name.localeCompare(b.first_name, undefined, { sensitivity: "base" }) ||
      a.last_name.localeCompare(b.last_name, undefined, { sensitivity: "base" }) ||
      (a.rownum ?? 0) - (b.rownum ?? 0)
  );

  return Response.json({ season, count: out.length, entries: out });
}
