export const SEASON = 2026;
export const ENTRY_DEADLINE = new Date("2026-09-05T12:00:00-04:00"); // Sept 5, 12pm Eastern

// Survivor: 13 pick weeks, then the SEC Championship (schedule week 14),
// where each surviving entry is auto-assigned its one unused team. An entry
// whose leftover team isn't playing in the title game is eliminated before
// it, with eliminated_week_number = SEC_CHAMP_WEEK.
export const SEC_CHAMP_WEEK = 14;

export function survivorWeekLabel(week: number, style: "short" | "long" = "short"): string {
  if (week === SEC_CHAMP_WEEK) return style === "long" ? "SEC Championship" : "SEC Champ";
  return style === "long" ? `Week ${week}` : `Wk ${week}`;
}
