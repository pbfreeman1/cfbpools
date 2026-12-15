// datetime-local <-> absolute timestamp helpers, in Eastern wall-clock time.
// (Same logic as the tiebreaker survey's deadline field.)

const ZONE = "America/New_York";

function easternParts(instant: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return get;
}

// ISO timestamp -> "YYYY-MM-DDTHH:mm" Eastern, for a datetime-local default.
export function toEasternLocalInput(iso: string): string {
  const get = easternParts(new Date(iso).getTime());
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

// "2026-12-18T12:00" (Eastern wall clock) -> ISO string. DST-aware.
export function easternLocalToIso(local: string): string | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offsetMinutes = (instant: number) => {
    const get = easternParts(instant);
    const wall = Date.UTC(
      Number(get("year")),
      Number(get("month")) - 1,
      Number(get("day")),
      Number(get("hour")),
      Number(get("minute"))
    );
    return (wall - instant) / 60000;
  };
  const guess = asUtc - offsetMinutes(asUtc) * 60000;
  const exact = asUtc - offsetMinutes(guess) * 60000;
  return new Date(exact).toISOString();
}

// "2026-12-18" calendar date of an instant, in Eastern time.
export function easternDate(iso: string): string {
  const get = easternParts(new Date(iso).getTime());
  return `${get("year")}-${get("month")}-${get("day")}`;
}
