// Every date/time in this app must render in Eastern Time, regardless of
// what timezone the process rendering it happens to run in — Server
// Components run on Vercel's infrastructure (typically UTC), not in Brent's
// browser, so a bare `.toLocaleString()` silently shows UTC instead of ET.
// `timeZone: "America/New_York"` is DST-aware (EDT in season, EST after),
// so no manual DST handling is needed — always route through this file
// rather than calling `.toLocaleString()`/`.toLocaleDateString()`/
// `.toLocaleTimeString()` directly.

const ET_TIME_ZONE = "America/New_York";

function toDate(input: string | Date): Date {
  return typeof input === "string" ? new Date(input) : input;
}

function formatEastern(input: string | Date, options: Intl.DateTimeFormatOptions): string {
  return toDate(input).toLocaleString("en-US", { ...options, timeZone: ET_TIME_ZONE });
}

/** "Sep 5, 2026, 7:00 PM ET" — the default for any standalone point-in-time display (game kickoffs, admin log/audit timestamps, email send times). */
export function formatKickoff(input: string | Date): string {
  return (
    formatEastern(input, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }) + " ET"
  );
}

/** "9/5/2026" — calendar date only, no time. */
export function formatShortDate(input: string | Date): string {
  return formatEastern(input, { month: "numeric", day: "numeric", year: "numeric" });
}

/** "7:00 PM ET" — time only, no date. */
export function formatTimeOnly(input: string | Date): string {
  return formatEastern(input, { hour: "numeric", minute: "2-digit" }) + " ET";
}

/** "Fri, 7:00 PM ET" — weekday + time, no date (compact schedule strips). */
export function formatWeekdayTime(input: string | Date): string {
  return formatEastern(input, { weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET";
}

/** "Fri, Sep 5, 7:00 PM ET" — weekday + short date + time, no year (schedule rows). */
export function formatScheduleRow(input: string | Date): string {
  return (
    formatEastern(input, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }) + " ET"
  );
}

/** "Saturday, September 5" — full weekday + long month + day, no year, no time. */
export function formatLongDate(input: string | Date): string {
  return formatEastern(input, { weekday: "long", month: "long", day: "numeric" });
}

/** "Sep 5" — short month + day, no year, no time. */
export function formatMonthDay(input: string | Date): string {
  return formatEastern(input, { month: "short", day: "numeric" });
}

/** "2026-09-05" — the Eastern calendar day, for grouping games by day. */
export function etDateKey(input: string | Date): string {
  return toDate(input).toLocaleDateString("en-CA", { timeZone: ET_TIME_ZONE });
}

/** "Sep 5, 7:00 PM ET" — short month + day + time, no year (compact deadline callouts). */
export function formatDeadline(input: string | Date): string {
  return (
    formatEastern(input, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) +
    " ET"
  );
}

/** ISO -> "2026-12-15T17:30" in Eastern Time, for <input type="datetime-local">. */
export function toEtInputValue(input: string | Date): string {
  const d = toDate(input);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: ET_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** "2026-12-15T17:30" entered as Eastern Time -> ISO UTC string (DST-aware). */
export function fromEtInputValue(local: string): string | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  // Treat the wall time as UTC, then shift by however far ET was from UTC
  // at that instant (checked twice to settle across a DST boundary).
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const shown = toEtInputValue(new Date(guess));
    const [sy, smo, sd, sh, smi] = shown.match(/\d+/g)!.map(Number);
    const diff = Date.UTC(sy, smo - 1, sd, sh, smi) - Date.UTC(y, mo - 1, d, h, mi);
    guess -= diff;
  }
  return new Date(guess).toISOString();
}
