"use client";

import { useState } from "react";
import { submitTiebreakerVote } from "@/app/actions/survivor-tiebreaker";
import {
  TIEBREAKER_OPTIONS,
  FORMAT_PRIMERS,
  GUARANTEED_AMOUNTS,
  guaranteedRemaining,
  usd,
  type PotFigures,
} from "@/lib/survivorTiebreaker";

export type ExistingVote = {
  split_pot: boolean;
  rank_1: string;
  rank_2: string;
  rank_3: string;
  guaranteed_amount: number;
};

const RANK_LABELS = ["1st choice (3 pts)", "2nd choice (2 pts)", "3rd choice (1 pt)"];

export default function TiebreakerVoteForm({
  entryId,
  figures,
  existing,
  readOnly,
}: {
  entryId: string;
  figures: PotFigures;
  existing: ExistingVote | null;
  readOnly: boolean;
}) {
  const [ranks, setRanks] = useState<string[]>([
    existing?.rank_1 ?? "",
    existing?.rank_2 ?? "",
    existing?.rank_3 ?? "",
  ]);

  const setRank = (i: number, value: string) =>
    setRanks((prev) => prev.map((r, j) => (j === i ? value : r)));

  const sectionCls = "rounded-lg border border-edge bg-surface p-4";
  const qTitle = "mb-1 font-display text-base font-bold uppercase tracking-wide text-ink";
  const radioRow =
    "flex cursor-pointer items-start gap-3 rounded-md border border-edge px-3 py-2.5 text-sm text-ink transition hover:bg-surface-hover has-[:checked]:border-gold-500 has-[:checked]:bg-gold-500/10";

  return (
    <form action={submitTiebreakerVote} className="flex flex-col gap-4">
      <input type="hidden" name="entryId" value={entryId} />
      <fieldset disabled={readOnly} className="flex flex-col gap-4 disabled:opacity-80">
        {/* Q1 */}
        <section className={sectionCls}>
          <h3 className={qTitle}>Question 1 — Split the pot?</h3>
          <p className="mb-3 text-sm text-muted">
            Split the {usd(figures.pot, true)} pot evenly among the {figures.alive} remaining
            entries ({usd(figures.splitEach, true)} each) and end the pool now.{" "}
            <span className="text-ink">
              This must be unanimous — a single &ldquo;No,&rdquo; or an entry that doesn&apos;t
              vote by the deadline, means we play the tiebreaker that wins Question 2.
            </span>
          </p>
          <div className="flex flex-col gap-2">
            <label className={radioRow}>
              <input
                type="radio"
                name="split"
                value="yes"
                required
                defaultChecked={existing?.split_pot === true}
                className="mt-0.5 accent-gold-500"
              />
              <span>Yes, split the pot</span>
            </label>
            <label className={radioRow}>
              <input
                type="radio"
                name="split"
                value="no"
                required
                defaultChecked={existing?.split_pot === false}
                className="mt-0.5 accent-gold-500"
              />
              <span>No, play a tiebreaker</span>
            </label>
          </div>
        </section>

        {/* Q2 */}
        <section className={sectionCls}>
          <h3 className={qTitle}>Question 2 — Rank your top 3 tiebreakers</h3>
          <p className="mb-3 text-sm text-muted">
            Used if the pot isn&apos;t split. Your 1st choice gets 3 points, 2nd gets 2, 3rd gets 1.
            Most points wins.
          </p>
          <div className="mb-4 rounded-md border border-gold-500/40 bg-gold-500/5 px-3 py-2.5">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gold-400">
              The two games
            </p>
            {FORMAT_PRIMERS.map((p) => (
              <p key={p.name} className="mb-1.5 text-sm text-muted last:mb-0">
                <span className="font-semibold text-ink">{p.name}:</span> {p.summary}
              </p>
            ))}
            <p className="mt-2 text-xs text-muted">
              Each game can pay out three ways: winner take all, a guaranteed payout to everyone
              first, or (Pick&apos;em only) tiered payouts to the top 3. Tap any option below for the
              full details, or{" "}
              <a href="#formats" className="font-medium text-gold-400 hover:underline">
                see all the rules and bowl matchups
              </a>
              .
            </p>
          </div>
          <ul className="mb-4 flex flex-col gap-2">
            {TIEBREAKER_OPTIONS.map((o) => (
              <li key={o.code} className="rounded-md border border-edge">
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-3 px-3 py-2 [&::-webkit-details-marker]:hidden">
                    <span>
                      <span className="block text-sm font-semibold text-ink">{o.label}</span>
                      <span className="block text-xs text-muted">{o.describe(figures)}</span>
                    </span>
                    <span className="mt-0.5 flex-shrink-0 whitespace-nowrap text-xs font-medium text-gold-400">
                      <span className="group-open:hidden">More details &#9662;</span>
                      <span className="hidden group-open:inline">Hide &#9652;</span>
                    </span>
                  </summary>
                  <ul className="list-disc border-t border-edge px-3 py-2.5 pl-8 text-xs leading-relaxed text-muted">
                    {o.details(figures).map((line) => (
                      <li key={line} className="mb-1 last:mb-0">
                        {line}
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-3">
            {RANK_LABELS.map((label, i) => (
              <label key={label} className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-ink">{label}</span>
                <select
                  name={`rank_${i + 1}`}
                  required
                  value={ranks[i]}
                  onChange={(e) => setRank(i, e.target.value)}
                  className="rounded-md border border-edge bg-app px-3 py-2 text-sm text-ink"
                >
                  <option value="" disabled>
                    Select…
                  </option>
                  {TIEBREAKER_OPTIONS.map((o) => (
                    <option
                      key={o.code}
                      value={o.code}
                      disabled={ranks.some((r, j) => j !== i && r === o.code)}
                    >
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </section>

        {/* Q3 */}
        <section className={sectionCls}>
          <h3 className={qTitle}>Question 3 — Guaranteed payout amount</h3>
          <p className="mb-3 text-sm text-muted">
            Only used if a &ldquo;Guaranteed payout&rdquo; option wins Question 2. Every remaining
            entry gets this amount now, and the tiebreaker is played for what&apos;s left.
          </p>
          <div className="flex flex-col gap-2">
            {GUARANTEED_AMOUNTS.map((amt) => (
              <label key={amt} className={radioRow}>
                <input
                  type="radio"
                  name="amount"
                  value={amt}
                  required
                  defaultChecked={existing?.guaranteed_amount === amt}
                  className="mt-0.5 accent-gold-500"
                />
                <span>
                  <span className="font-semibold">{usd(amt)} per entry</span>
                  <span className="block text-xs text-muted">
                    {usd(amt * figures.alive)} paid out now &middot;{" "}
                    {usd(guaranteedRemaining(figures, amt), true)} left for the tiebreaker
                  </span>
                </span>
              </label>
            ))}
          </div>
        </section>

        {!readOnly && (
          <button
            type="submit"
            className="rounded-md bg-gold-500 px-4 py-3 text-center text-sm font-bold uppercase tracking-wide text-app transition hover:bg-gold-600"
          >
            {existing ? "Update my vote" : "Submit my vote"}
          </button>
        )}
      </fieldset>
    </form>
  );
}
