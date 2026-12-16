// Shared SEC Bowl Eliminator pieces, used by /survivor/eliminator and the
// Eliminator section on /survivor. Plain (server-renderable) components.
import type { ReactNode } from "react";
import {
  entryStatus,
  reasonLabel,
  slatePlaceholders,
  type BoardEntry,
  type ElimOutcome,
  type ElimSlate,
  type ElimTeam,
} from "@/lib/survivorEliminator";
import { formatScheduleRow } from "@/lib/formatDate";

export function TeamChip({ team }: { team: ElimTeam | undefined }) {
  if (!team) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      {team.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.logoUrl} alt="" className="h-5 w-5 shrink-0 object-contain" />
      )}
      <span>{team.name}</span>
    </span>
  );
}

// Logo over abbreviation, for tight table cells (standings on a phone).
export function TeamMini({ team }: { team: ElimTeam | undefined }) {
  if (!team) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex w-9 flex-col items-center gap-0.5" title={team.name}>
      {team.logoUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={team.logoUrl} alt="" className="h-5 w-5 object-contain" />
      )}
      <span className="max-w-full truncate text-[10px] font-semibold leading-none">{team.name}</span>
    </span>
  );
}

// CFP games in a slate that are still waiting on their teams.
export function PlaceholderGames({ slate }: { slate: ElimSlate }) {
  const games = slatePlaceholders(slate);
  if (games.length === 0) return null;
  return (
    <>
      {games.map((g) => (
        <li key={g.id} className="py-1">
          <span className="flex flex-wrap items-center gap-2">
            {g.placeholderTeams.length > 0 ? (
              g.placeholderTeams.map((t) => <TeamChip key={t.id} team={t} />)
            ) : (
              <span className="text-muted">TBD</span>
            )}
            <span className="rounded bg-gold-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gold-400">
              Placeholder
            </span>
          </span>
          <span className="mt-0.5 block text-xs">
            {g.placeholderLabel} &middot; {formatScheduleRow(g.kickoffTime)}
          </span>
        </li>
      ))}
    </>
  );
}

export function StandingsGrid({
  board,
  slates,
  teams,
  outcome,
}: {
  board: BoardEntry[];
  slates: ElimSlate[];
  teams: Map<string, ElimTeam>;
  outcome: ElimOutcome;
}) {
  const order = (e: BoardEntry) =>
    outcome.winnerIds.has(e.entryId) ? 0 : e.eliminatedSlate === null ? 1 : 2 + (100 - e.eliminatedSlate);
  const rows = [...board].sort((a, b) => order(a) - order(b) || a.entryName.localeCompare(b.entryName));
  // The entry column never shrinks below 5.5rem; slate columns are sized for
  // logo-over-abbreviation chips (one per required pick), so the whole grid
  // fits a 320px-wide phone without scrolling.
  const cols = `minmax(5.5rem,1fr) ${slates
    .map((s) => `${Math.max(1, s.picksRequired) * 2.5 + 0.25}rem`)
    .join(" ")}`;

  return (
    <div className="overflow-x-auto text-sm">
      <div
        className="grid gap-1.5 border-b border-edge pb-1 text-xs font-semibold uppercase tracking-wide text-muted"
        style={{ gridTemplateColumns: cols }}
      >
        <span>Entry</span>
        {slates.map((s) => (
          <span key={s.id} className="text-center">
            S{s.number}
          </span>
        ))}
      </div>
      {rows.map((e) => {
        const st = entryStatus(e, outcome);
        return (
          <div
            key={e.entryId}
            className={`grid items-center gap-1.5 border-b border-edge py-1.5 last:border-b-0 ${e.isOwn ? "bg-gold-500/5" : ""}`}
            style={{ gridTemplateColumns: cols }}
          >
            <span className="min-w-0 pl-1">
              <span className={`block truncate ${st === "eliminated" ? "text-muted line-through" : "text-ink"}`}>
                {st === "winner" && "🏆 "}
                {e.entryName}
              </span>
              <span className="block truncate text-xs text-muted">{e.owner}</span>
              {st === "eliminated" && (
                <span className="block truncate text-xs text-dead">{reasonLabel(e.reason, e.eliminatedSlate)}</span>
              )}
            </span>
            {slates.map((s) => {
              const c = e.cells.get(s.number);
              const out = e.eliminatedSlate !== null && e.eliminatedSlate < s.number;
              let body: ReactNode = <span className="text-muted">—</span>;
              if (out) body = <span> </span>;
              else if (c && c.teamIds.length)
                body = (
                  <span className="flex items-start justify-center gap-1">
                    {c.teamIds.map((t, i) => (
                      <span
                        key={t}
                        className={c.results[i] === "win" ? "text-alive" : c.results[i] === "loss" ? "text-dead" : ""}
                      >
                        <TeamMini team={teams.get(t)} />
                      </span>
                    ))}
                  </span>
                );
              else if (c && c.pickCount >= c.picksRequired) body = <span className="text-base font-bold text-alive" aria-label="Picks in">✓</span>;
              else if (c && c.pickCount > 0) body = <span className="text-xs text-gold-400">{c.pickCount}/{c.picksRequired}</span>;
              else if (e.eliminatedSlate === s.number && e.reason === "missed")
                body = <span className="text-xs text-dead">Missed</span>;
              const tint = c?.results.includes("loss")
                ? "bg-dead/10"
                : c && c.results.length >= c.picksRequired && c.results.every((r) => r === "win")
                  ? "bg-alive/10"
                  : "";
              return (
                <span key={s.id} className={`flex justify-center rounded px-1 py-1 text-xs ${tint}`}>
                  {body}
                </span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
