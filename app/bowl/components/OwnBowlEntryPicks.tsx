"use client";

import { useState } from "react";
import { pickOutcome, spreadFor, type BowlGame } from "@/lib/bowl";
import { formatMonthDay } from "@/lib/formatDate";
import { BowlLogo, OutcomeChip, TeamLogo } from "./BowlBits";

/** "My picks" toggle + bottom sheet on the bowl home entry cards. */
export default function OwnBowlEntryPicks({
  games,
  picks,
}: {
  games: BowlGame[];
  picks: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const picked = games.filter((g) => picks[g.id]);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md border border-edge px-3 py-2 text-sm font-semibold text-ink hover:bg-surface-hover"
      >
        My picks
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={() => setOpen(false)}>
          <div
            className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-edge bg-surface p-4 sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="font-display text-lg font-bold uppercase tracking-wide text-ink">
                My picks <span className="text-sm text-muted">({picked.length})</span>
              </p>
              <button type="button" onClick={() => setOpen(false)} className="text-sm font-semibold text-bowl-300">
                Close
              </button>
            </div>
            {picked.length === 0 ? (
              <p className="text-sm text-muted">No picks yet.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {picked.map((g) => {
                  const team = g.home?.id === picks[g.id] ? g.home : g.away;
                  return (
                    <li key={g.id} className="flex items-center gap-2 rounded-md bg-app px-2 py-1.5">
                      <BowlLogo game={g} size={26} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] text-muted">
                          {g.bowlName} · {formatMonthDay(g.kickoffTime)}
                        </p>
                        <p className="flex items-center gap-1.5 truncate text-xs font-semibold text-ink">
                          <TeamLogo team={team ?? null} size={16} />
                          {team?.name}
                          {g.isAts && <span className="font-data text-gold-300">{spreadFor(g, picks[g.id])}</span>}
                        </p>
                      </div>
                      <OutcomeChip outcome={pickOutcome(g, picks[g.id])} points={g.points} />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </>
  );
}
