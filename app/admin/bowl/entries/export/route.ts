import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchAll } from "@/lib/supabase/fetchAll";
import { getBowlGames, getBowlSettings } from "@/lib/bowlData";
import { pickOutcome } from "@/lib/bowl";

function csv(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// One row per entry with every pick as a column (bowl order) — the same
// shape as a pool spreadsheet, for payment matching / offline backup.
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const settings = await getBowlSettings(supabase);
  const [games, entries, picks] = await Promise.all([
    getBowlGames(supabase, settings.season),
    fetchAll<{
      id: string;
      rownum: number | null;
      entry_name: string;
      entrant_email: string | null;
      tiebreaker: number | null;
      paid: boolean;
      is_ecount_eligible: boolean;
      source: string;
      created_at: string;
      user: { first_name: string | null; last_name: string | null; email: string | null } | null;
    }>((from, to) =>
      supabase
        .from("bowl_entries")
        .select(
          "id, rownum, entry_name, entrant_email, tiebreaker, paid, is_ecount_eligible, source, created_at, user:profiles!bowl_entries_user_id_fkey(first_name, last_name, email)"
        )
        .eq("season", settings.season)
        .order("rownum")
        .order("id")
        .range(from, to)
    ),
    fetchAll<{ entry_id: string; game_id: string; team_id: string }>((from, to) =>
      supabase.from("bowl_picks").select("entry_id, game_id, team_id").order("id").range(from, to)
    ),
  ]);

  const pickMap = new Map(picks.map((p) => [`${p.entry_id}:${p.game_id}`, p.team_id]));
  const header = [
    "Row",
    "Entry Name",
    "First Name",
    "Last Name",
    "Email",
    "Paid",
    "eCount",
    "Source",
    "Created",
    "Tiebreaker",
    "Points",
    ...games.map((g) => g.bowlName),
  ];
  const lines = entries.map((e) => {
    let points = 0;
    const cells = games.map((g) => {
      const t = pickMap.get(`${e.id}:${g.id}`);
      if (!t) return "";
      if (pickOutcome(g, t) === "correct") points += g.points;
      return (g.home?.id === t ? g.home?.name : g.away?.name) ?? "";
    });
    return [
      e.rownum,
      e.entry_name,
      e.user?.first_name ?? "",
      e.user?.last_name ?? "",
      e.user?.email ?? e.entrant_email ?? "",
      e.paid ? "yes" : "no",
      e.is_ecount_eligible ? "yes" : "no",
      e.source,
      e.created_at,
      e.tiebreaker ?? "",
      points,
      ...cells,
    ];
  });

  const body = [header, ...lines].map((r) => r.map(csv).join(",")).join("\n");
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="bowl-pickem-${settings.season}-entries.csv"`,
    },
  });
}
