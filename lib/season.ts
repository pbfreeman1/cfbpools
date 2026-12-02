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

// A schedule row's display name. CFB weeks read as "Week N" (CFBD's own
// numbering, which Survivor also uses); NFL-only Pick'em weeks carry their
// real name in `label` ("NFL Week 14") since their `week_number` is just a
// sequence continuation past CFBD's last regular-season week.
export type WeekLabelRef = {
  week_number: number;
  label?: string | null;
  league?: string | null;
};

export function weekLabel(w: WeekLabelRef): string {
  if (w.league === "nfl" && w.label) return w.label;
  return `Week ${w.week_number}`;
}

// Same, plus the week's label as a subtitle where there is one — "Week 14 —
// Conference Championships". NFL-only weeks already *are* their label, so
// they're never doubled up.
export function weekLabelWithDetail(w: WeekLabelRef): string {
  const base = weekLabel(w);
  if (w.league === "nfl" || !w.label) return base;
  return `${base} — ${w.label}`;
}
