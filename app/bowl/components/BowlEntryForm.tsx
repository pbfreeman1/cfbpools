"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  favoriteLine,
  favoriteTeamId,
  groupByDay,
  isLocked,
  isPickable,
  pickOutcome,
  spreadFor,
  type BowlGame,
  type BowlTeam,
} from "@/lib/bowl";
import { formatTimeOnly, formatDeadline } from "@/lib/formatDate";
import { checkBowlEntryNameAvailable, createBowlEntry, saveBowlEntry } from "@/app/actions/bowl";
import { BowlLogo, OutcomeChip, RoundBadge, StatusTag, TeamLogo } from "./BowlBits";

type Filter = "all" | "todo" | "bowl" | "cfp";
type NameCheck = "idle" | "checking" | "available" | "taken";

export type BowlEntryFormProps = {
  mode: "new" | "edit";
  season: number;
  games: BowlGame[];
  entryId?: string;
  initialName?: string;
  initialTiebreaker?: number | null;
  initialPicks?: Record<string, string>;
  // Past the entry deadline: name + tiebreaker are read-only.
  nameLocked: boolean;
  deadline: string | null;
  entryFee: number;
  venmoHandle: string;
  cfpLinesNote: string | null;
  // Admin editing someone else's entry: every game stays editable.
  adminOverride?: boolean;
  backHref?: string;
};

export default function BowlEntryForm(props: BowlEntryFormProps) {
  const {
    mode,
    season,
    games,
    entryId,
    nameLocked,
    deadline,
    entryFee,
    venmoHandle,
    cfpLinesNote,
    adminOverride = false,
    backHref = "/bowl",
  } = props;

  const [name, setName] = useState(props.initialName ?? "");
  const [nameCheck, setNameCheck] = useState<NameCheck>("idle");
  const [tiebreaker, setTiebreaker] = useState(
    props.initialTiebreaker === null || props.initialTiebreaker === undefined
      ? ""
      : String(props.initialTiebreaker)
  );
  const [savedPicks, setSavedPicks] = useState<Record<string, string>>(props.initialPicks ?? {});
  const [picks, setPicks] = useState<Record<string, string>>(props.initialPicks ?? {});
  const [savedName, setSavedName] = useState(props.initialName ?? "");
  const [savedTb, setSavedTb] = useState(tiebreaker);
  const [filter, setFilter] = useState<Filter>("all");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: "entryName" | "tiebreaker"; msg: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [confirmFill, setConfirmFill] = useState(false);

  // Clock for lock state — refreshed every 30s so a game that kicks off
  // while the page is open greys out without a reload. The DB trigger is
  // the real enforcement either way.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const canPick = (g: BowlGame) =>
    adminOverride ? g.included && Boolean(g.home && g.away) : isPickable(g, now);

  const openGames = useMemo(() => games.filter(canPick), [games, now, adminOverride]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedOpen = openGames.filter((g) => picks[g.id]).length;
  const remaining = openGames.length - pickedOpen;
  const firstUnpicked = openGames.find((g) => !picks[g.id]);

  const changedPickIds = useMemo(
    () => Object.keys(picks).filter((id) => picks[id] && picks[id] !== savedPicks[id]),
    [picks, savedPicks]
  );
  const nameDirty = mode === "edit" && name.trim() !== savedName.trim();
  const tbDirty = mode === "edit" && tiebreaker !== savedTb;
  const dirty = changedPickIds.length > 0 || nameDirty || tbDirty;

  useEffect(() => {
    if (!dirty || createdId) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, createdId]);

  // Debounced live name check (unique index is the real backstop).
  useEffect(() => {
    const trimmed = name.trim();
    if (fieldError?.field === "entryName") setFieldError(null);
    if (!trimmed || (mode === "edit" && trimmed.toLowerCase() === savedName.trim().toLowerCase())) {
      setNameCheck("idle");
      return;
    }
    setNameCheck("checking");
    let cancelled = false;
    const t = setTimeout(async () => {
      const ok = await checkBowlEntryNameAvailable(season, trimmed);
      if (!cancelled) setNameCheck(ok ? "available" : "taken");
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [name, season, mode, savedName]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = useMemo(() => {
    const filtered = games.filter((g) => {
      if (filter === "todo") return canPick(g) && !picks[g.id];
      if (filter === "bowl") return g.round === "bowl";
      if (filter === "cfp") return g.round !== "bowl";
      return true;
    });
    return groupByDay(filtered);
  }, [games, filter, picks, now]); // eslint-disable-line react-hooks/exhaustive-deps

  const cfpCount = games.filter((g) => g.round !== "bowl").length;
  const favoritesAvailable = openGames.filter((g) => !picks[g.id] && favoriteTeamId(g)).length;

  function choose(game: BowlGame, teamId: string) {
    if (!canPick(game)) return;
    setPicks((p) => ({ ...p, [game.id]: teamId }));
    setError(null);
  }

  function fillFavorites() {
    if (!confirmFill) {
      setConfirmFill(true);
      setTimeout(() => setConfirmFill(false), 4000);
      return;
    }
    setConfirmFill(false);
    setPicks((p) => {
      const next = { ...p };
      for (const g of openGames) {
        const fav = favoriteTeamId(g);
        if (!next[g.id] && fav) next[g.id] = fav;
      }
      return next;
    });
  }

  function jumpToNext() {
    if (!firstUnpicked) return;
    if (filter !== "all" && filter !== "todo") setFilter("all");
    requestAnimationFrame(() =>
      document.getElementById(`g-${firstUnpicked.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" })
    );
  }

  const tbNumber = tiebreaker.trim() === "" ? null : Number(tiebreaker);
  const tbValid = tbNumber !== null && Number.isInteger(tbNumber) && tbNumber >= 0 && tbNumber <= 200;

  let blocker: string | null = null;
  if (mode === "new") {
    if (!name.trim()) blocker = "Name your entry";
    else if (nameCheck === "taken") blocker = "Entry name is taken";
    else if (!tbValid) blocker = "Add your tiebreaker";
    else if (remaining > 0) blocker = `${remaining} game${remaining === 1 ? "" : "s"} left to pick`;
  } else {
    if (!dirty) blocker = "No changes yet";
    else if (nameCheck === "taken") blocker = "Entry name is taken";
    else if (tbDirty && !tbValid) blocker = "Tiebreaker must be 0–200";
  }

  async function submit() {
    setSaving(true);
    setError(null);
    setFieldError(null);
    if (mode === "new") {
      const res = await createBowlEntry({
        entryName: name,
        tiebreaker: tbNumber,
        picks: openGames.filter((g) => picks[g.id]).map((g) => ({ gameId: g.id, teamId: picks[g.id] })),
      });
      setSaving(false);
      if (!res.ok) {
        if (res.field) setFieldError({ field: res.field, msg: res.error });
        else setError(res.error);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setSavedPicks(picks);
      setCreatedId(res.entryId);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const res = await saveBowlEntry({
      entryId: entryId!,
      picks: changedPickIds.map((id) => ({ gameId: id, teamId: picks[id] })),
      tiebreaker: tbDirty ? tbNumber : null,
      entryName: nameDirty ? name : null,
      notify: !adminOverride,
    });
    setSaving(false);
    if (!res.ok) {
      if (res.field) setFieldError({ field: res.field, msg: res.error });
      else setError(res.error);
      return;
    }
    setSavedPicks(picks);
    setSavedName(name);
    setSavedTb(tiebreaker);
    const parts = [];
    if (res.changed > 0) parts.push(`${res.changed} pick${res.changed === 1 ? "" : "s"}`);
    if (nameDirty) parts.push("name");
    if (tbDirty) parts.push("tiebreaker");
    setToast(`Saved ${parts.join(", ") || "changes"}`);
    setTimeout(() => setToast(null), 3500);
  }

  if (createdId) {
    return (
      <div className="rounded-xl border border-alive/40 bg-alive/5 p-6 text-center">
        <p className="font-display text-2xl font-bold uppercase tracking-wide text-alive">You&apos;re in!</p>
        <p className="mt-2 text-sm text-muted">
          <span className="font-semibold text-ink">{name.trim()}</span> is entered with {pickedOpen} picks
          and a tiebreaker of {tbNumber}. A confirmation email is on its way.
        </p>
        <div className="mx-auto mt-5 max-w-sm rounded-lg border border-bowl-500/40 bg-bowl-500/10 px-4 py-3 text-left">
          <p className="font-display text-sm font-bold uppercase tracking-wide text-bowl-300">Finish up: pay your entry</p>
          <p className="mt-1 text-sm text-ink">
            Send <span className="font-semibold">${entryFee}</span> on Venmo to{" "}
            <span className="font-semibold">{venmoHandle}</span> with your entry name in the note.
          </p>
        </div>
        <p className="mt-4 text-xs text-muted">
          You can change any pick until that game kicks off. CFP quarterfinal, semifinal and title-game
          picks open one round at a time — you&apos;ll get an email when each round is ready.
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Link href="/bowl" className="rounded-md bg-bowl-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-bowl-600">
            Bowl Pick&apos;em home
          </Link>
          <Link
            href={`/bowl/entries/${createdId}`}
            className="rounded-md border border-edge px-5 py-2.5 text-sm font-semibold text-ink hover:bg-surface-hover"
          >
            Review my picks
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-36">
      {/* Entry details */}
      <section className="mb-4 grid gap-3 rounded-xl border border-edge bg-surface p-4 sm:grid-cols-[1fr_180px]">
        <div>
          <label htmlFor="entryName" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
            Entry name
          </label>
          <input
            id="entryName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            disabled={nameLocked && !adminOverride}
            placeholder="e.g. Brent's Bowl Bonanza"
            className="w-full rounded-md border border-edge bg-app px-3 py-2.5 text-base text-ink placeholder:text-muted focus:border-bowl-500 focus:outline-none focus:ring-1 focus:ring-bowl-500 disabled:opacity-60"
          />
          <p
            className={`mt-1 min-h-[1rem] text-xs ${
              fieldError?.field === "entryName" || nameCheck === "taken"
                ? "text-dead"
                : nameCheck === "available"
                  ? "text-alive"
                  : "text-muted"
            }`}
          >
            {fieldError?.field === "entryName"
              ? fieldError.msg
              : nameCheck === "checking"
                ? "Checking…"
                : nameCheck === "available"
                  ? "Available"
                  : nameCheck === "taken"
                    ? "That name is already taken"
                    : nameLocked && !adminOverride
                      ? "Names lock at the entry deadline"
                      : "Shown on the public leaderboard"}
          </p>
        </div>
        <div>
          <label htmlFor="tiebreaker" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">
            Tiebreaker
          </label>
          <input
            id="tiebreaker"
            inputMode="numeric"
            pattern="[0-9]*"
            value={tiebreaker}
            onChange={(e) => setTiebreaker(e.target.value.replace(/[^0-9]/g, "").slice(0, 3))}
            disabled={nameLocked && !adminOverride}
            placeholder="e.g. 52"
            className="w-full rounded-md border border-edge bg-app px-3 py-2.5 font-data text-base text-ink placeholder:text-muted focus:border-bowl-500 focus:outline-none focus:ring-1 focus:ring-bowl-500 disabled:opacity-60"
          />
          <p className={`mt-1 text-xs ${fieldError?.field === "tiebreaker" ? "text-dead" : "text-muted"}`}>
            {fieldError?.field === "tiebreaker" ? fieldError.msg : "Total points in the National Championship"}
          </p>
        </div>
      </section>

      {/* How scoring works — compact, always visible */}
      <section className="mb-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded-lg border border-bowl-500/30 bg-bowl-500/5 px-3 py-2">
          <p className="font-semibold text-bowl-300">Bowl games</p>
          <p className="text-muted">Pick the straight-up winner · 1 pt</p>
        </div>
        <div className="rounded-lg border border-gold-500/30 bg-gold-500/5 px-3 py-2">
          <p className="font-semibold text-gold-300">CFP games</p>
          <p className="text-muted">Pick against the spread</p>
        </div>
        <div className="rounded-lg border border-edge bg-surface px-3 py-2">
          <p className="font-semibold text-ink">CFP points</p>
          <p className="text-muted">R1 2 · QF 3 · SF 4 · Title 5</p>
        </div>
        <div className="rounded-lg border border-edge bg-surface px-3 py-2">
          <p className="font-semibold text-ink">Locks</p>
          <p className="text-muted">Each pick locks at its kickoff</p>
        </div>
      </section>
      {cfpLinesNote && (
        <p className="mb-4 rounded-md border border-gold-500/30 bg-gold-500/5 px-3 py-2 text-xs text-gold-300">
          {cfpLinesNote}
        </p>
      )}
      {mode === "new" && deadline && (
        <p className="mb-4 text-xs text-muted">
          Entries close <span className="font-semibold text-ink">{formatDeadline(deadline)}</span>. Games that have
          already kicked off can&apos;t be picked and count as a loss. Every remaining open game must be picked to
          submit.
        </p>
      )}

      {/* Sticky progress + filters */}
      <div className="sticky top-0 z-20 -mx-6 mb-4 border-b border-edge bg-app/95 px-6 py-3 backdrop-blur">
        <div className="mb-2 flex items-center justify-between gap-3">
          <p className="text-sm text-ink">
            <span className="font-data text-lg font-bold text-bowl-300">{pickedOpen}</span>
            <span className="text-muted"> / {openGames.length} open games picked</span>
          </p>
          {firstUnpicked ? (
            <button
              type="button"
              onClick={jumpToNext}
              className="rounded-md border border-bowl-500/50 px-2.5 py-1 text-xs font-semibold text-bowl-300 hover:bg-bowl-500/10"
            >
              Next unpicked ↓
            </button>
          ) : openGames.length > 0 ? (
            <span className="text-xs font-semibold text-alive">All open games picked ✓</span>
          ) : null}
        </div>
        <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-edge">
          <div
            className="h-full rounded-full bg-bowl-500 transition-all"
            style={{ width: `${openGames.length ? (pickedOpen / openGames.length) * 100 : 0}%` }}
          />
        </div>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {(
            [
              ["all", `All (${games.length})`],
              ["todo", `To pick (${remaining})`],
              ["bowl", "Bowls"],
              ["cfp", `Playoff (${cfpCount})`],
            ] as [Filter, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition ${
                filter === key ? "bg-bowl-500 text-white" : "border border-edge text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
          {favoritesAvailable > 0 && (
            <button
              type="button"
              onClick={fillFavorites}
              className={`ml-auto whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition ${
                confirmFill ? "bg-gold-500 text-app" : "border border-edge text-muted hover:text-ink"
              }`}
              title="Fills every unpicked open game with the Vegas favorite"
            >
              {confirmFill ? `Tap to fill ${favoritesAvailable}` : "Fill rest with favorites"}
            </button>
          )}
        </div>
      </div>

      {error && <p className="mb-4 rounded-md bg-dead/10 px-3 py-2 text-sm text-dead">{error}</p>}

      {days.length === 0 ? (
        <p className="rounded-lg border border-edge bg-surface p-6 text-center text-sm text-muted">
          {filter === "todo" ? "Nothing left to pick right now. 🎉" : "No games to show."}
        </p>
      ) : (
        <div className="flex flex-col gap-6">
          {days.map((day) => (
            <section key={day.key}>
              <h2 className="mb-2 font-display text-sm font-semibold uppercase tracking-wide text-muted">
                {day.label}
              </h2>
              <div className="flex flex-col gap-3">
                {day.games.map((g) => (
                  <PickCard
                    key={g.id}
                    game={g}
                    now={now}
                    pickable={canPick(g)}
                    selected={picks[g.id]}
                    changed={Boolean(picks[g.id] && picks[g.id] !== savedPicks[g.id] && mode === "edit")}
                    onChoose={(teamId) => choose(g, teamId)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Sticky action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-edge bg-surface/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{name.trim() || "New entry"}</p>
            <p className={`truncate text-xs ${toast ? "text-alive" : "text-muted"}`}>
              {toast ??
                (mode === "edit" && dirty
                  ? `${changedPickIds.length} unsaved pick change${changedPickIds.length === 1 ? "" : "s"}${
                      remaining > 0 ? ` · ${remaining} open game${remaining === 1 ? "" : "s"} unpicked` : ""
                    }`
                  : blocker ?? "Ready to submit")}
            </p>
          </div>
          {mode === "edit" && (
            <Link href={backHref} className="hidden rounded-md border border-edge px-4 py-2.5 text-sm font-semibold text-ink hover:bg-surface-hover sm:block">
              Done
            </Link>
          )}
          <button
            type="button"
            onClick={submit}
            disabled={saving || Boolean(blocker)}
            className="flex-shrink-0 rounded-md bg-bowl-500 px-5 py-2.5 text-sm font-bold uppercase tracking-wide text-white shadow-lg shadow-bowl-500/20 transition hover:bg-bowl-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? "Saving…" : mode === "new" ? "Submit entry" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

function PickCard({
  game,
  now,
  pickable,
  selected,
  changed,
  onChoose,
}: {
  game: BowlGame;
  now: number;
  pickable: boolean;
  selected: string | undefined;
  changed: boolean;
  onChoose: (teamId: string) => void;
}) {
  const locked = isLocked(game, now);
  const tbd = !game.home || !game.away;
  const outcome = pickOutcome(game, selected);
  const started = game.homeScore !== null && game.awayScore !== null && game.status !== "scheduled";
  const needsPick = pickable && !selected;

  let note: string;
  if (tbd) note = "Matchup TBD — picks open once the teams are set";
  else if (!game.picksOpen && !locked) note = "Picks for this round open after the previous round";
  else if (locked) note = selected ? "Locked" : "Kicked off — no pick (counts as a loss)";
  else if (game.isAts) note = "Pick against the spread";
  else {
    const fav = favoriteLine(game);
    note = fav ? `Pick the winner · Line: ${fav}` : "Pick the straight-up winner";
  }

  const meta = [formatTimeOnly(game.kickoffTime), game.tv, game.venue ?? game.city].filter(Boolean).join(" · ");

  return (
    <article
      id={`g-${game.id}`}
      className={`scroll-mt-40 rounded-xl border bg-surface p-3 transition ${
        needsPick ? "border-bowl-500/50" : changed ? "border-gold-500/50" : "border-edge"
      } ${!pickable && !selected ? "opacity-70" : ""}`}
    >
      <header className="mb-2.5 flex items-start gap-3">
        <BowlLogo game={game} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-display text-base font-bold leading-tight text-ink">{game.bowlName}</h3>
            <div className="flex flex-shrink-0 items-center gap-1">
              <StatusTag game={game} />
              {changed && (
                <span className="rounded bg-gold-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-gold-300">
                  Unsaved
                </span>
              )}
            </div>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <RoundBadge game={game} />
            <span className="truncate text-[11px] text-muted">{meta}</span>
          </div>
        </div>
      </header>

      {tbd ? (
        <div className="grid grid-cols-2 gap-2">
          {[game.away, game.home].map((t, i) => (
            <div key={i} className="flex items-center gap-2 rounded-lg border border-dashed border-edge px-3 py-3 text-sm text-muted">
              <TeamLogo team={t} size={24} />
              <span className="truncate">{t?.name ?? "TBD"}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          {[game.away!, game.home!].map((team) => (
            <TeamRow
              key={team.id}
              game={game}
              team={team}
              selected={selected === team.id}
              disabled={!pickable}
              showScore={started}
              onClick={() => onChoose(team.id)}
            />
          ))}
        </div>
      )}

      <footer className="mt-2 flex items-center justify-between gap-2">
        <p className={`text-[11px] ${needsPick ? "font-semibold text-bowl-300" : "text-muted"}`}>
          {needsPick ? `Pick needed · ${note}` : note}
        </p>
        <OutcomeChip outcome={outcome} points={game.points} />
      </footer>
    </article>
  );
}

function TeamRow({
  game,
  team,
  selected,
  disabled,
  showScore,
  onClick,
}: {
  game: BowlGame;
  team: BowlTeam;
  selected: boolean;
  disabled: boolean;
  showScore: boolean;
  onClick: () => void;
}) {
  const isHome = game.home?.id === team.id;
  const seed = isHome ? game.homeSeed : game.awaySeed;
  const spread = spreadFor(game, team.id);
  const score = isHome ? game.homeScore : game.awayScore;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={`flex min-h-[52px] w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition ${
        selected
          ? "border-bowl-500 bg-bowl-500/15 ring-1 ring-bowl-500"
          : disabled
            ? "border-edge"
            : "border-edge hover:border-bowl-500/50 hover:bg-surface-hover active:scale-[0.99]"
      } ${disabled ? "cursor-default" : ""}`}
    >
      <span
        className={`flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${
          selected ? "border-bowl-400 bg-bowl-500 text-white" : "border-edge text-transparent"
        }`}
        aria-hidden="true"
      >
        ✓
      </span>
      <TeamLogo team={team} size={30} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          {seed && <span className="font-data text-[11px] font-semibold text-muted">#{seed}</span>}
          <span className={`truncate text-sm ${selected ? "font-bold text-ink" : "font-medium text-ink"}`}>
            <span className="sm:hidden">{team.school}</span>
            <span className="hidden sm:inline">{team.fullName}</span>
          </span>
        </span>
      </span>
      {showScore ? (
        <span className="font-data text-lg font-bold text-ink">{score}</span>
      ) : (
        // Straight-up games show the line once in the card footer instead,
        // so a number beside a team never implies the pick is ATS.
        game.isAts &&
        spread && <span className="flex-shrink-0 font-data text-sm font-bold text-gold-300">{spread}</span>
      )}
    </button>
  );
}
