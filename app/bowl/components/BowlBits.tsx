// Small presentational pieces shared by every Bowl Pick'em page. Plain (not
// "use client") so server and client parents can both render them.

import Link from "next/link";
import type { BowlGame, BowlTeam, PickOutcome } from "@/lib/bowl";

/** Bowl logo, or a monogram tile in the bowl accent when none is uploaded. */
export function BowlLogo({
  game,
  size = 40,
}: {
  game: Pick<BowlGame, "logoUrl" | "bowlName" | "round">;
  size?: number;
}) {
  if (game.logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={game.logoUrl}
        alt=""
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="flex-shrink-0 rounded-md bg-white/95 object-contain p-0.5"
      />
    );
  }
  const initials = game.bowlName
    .replace(/\b(bowl|game|the|cfp)\b/gi, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "B";
  const cfp = game.round !== "bowl";
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      className={`flex flex-shrink-0 items-center justify-center rounded-md font-display font-bold ${
        cfp ? "bg-gold-500/15 text-gold-400 ring-1 ring-gold-500/40" : "bg-bowl-500/15 text-bowl-300 ring-1 ring-bowl-500/40"
      }`}
    >
      {cfp ? "CFP" : initials}
    </span>
  );
}

export function TeamLogo({ team, size = 24 }: { team: BowlTeam | null; size?: number }) {
  if (!team?.logoUrl) {
    return (
      <span
        aria-hidden="true"
        style={{ width: size, height: size }}
        className="flex flex-shrink-0 items-center justify-center rounded-full bg-edge text-[10px] font-bold text-muted"
      >
        {team ? team.name.slice(0, 2).toUpperCase() : "?"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={team.logoUrl}
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="flex-shrink-0 object-contain"
    />
  );
}

/** "CFP QF · 3 pts · ATS" or "1 pt · Straight up". */
export function RoundBadge({ game, compact = false }: { game: BowlGame; compact?: boolean }) {
  const cfp = game.round !== "bowl";
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        cfp ? "bg-gold-500/15 text-gold-300" : "bg-bowl-500/15 text-bowl-300"
      }`}
    >
      {cfp && <span>{game.roundShort}</span>}
      {cfp && <span aria-hidden="true">·</span>}
      <span>
        {game.points} pt{game.points === 1 ? "" : "s"}
      </span>
      {!compact && (
        <>
          <span aria-hidden="true">·</span>
          <span>{game.isAts ? "ATS" : "Straight up"}</span>
        </>
      )}
    </span>
  );
}

export function OutcomeChip({ outcome, points }: { outcome: PickOutcome; points?: number }) {
  if (!outcome) return null;
  const map: Record<NonNullable<PickOutcome>, { label: string; cls: string }> = {
    correct: { label: points ? `✓ +${points}` : "✓", cls: "bg-alive/15 text-alive" },
    incorrect: { label: "✗", cls: "bg-dead/15 text-dead" },
    push: { label: "Push", cls: "bg-edge text-muted" },
    leading: { label: "Live ▲", cls: "bg-alive/10 text-alive/80 italic" },
    trailing: { label: "Live ▼", cls: "bg-dead/10 text-dead/80 italic" },
    tied: { label: "Live =", cls: "bg-edge text-muted italic" },
  };
  const m = map[outcome];
  return (
    <span
      className={`inline-flex flex-shrink-0 items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${m.cls}`}
    >
      {m.label}
    </span>
  );
}

export function StatusTag({ game }: { game: BowlGame }) {
  switch (game.status) {
    case "in_progress":
      return (
        <span className="inline-flex items-center gap-1 rounded bg-dead/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-dead">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-dead" />
          Live
        </span>
      );
    case "final":
      return (
        <span className="rounded bg-edge px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted">
          Final
        </span>
      );
    case "cancelled":
    case "postponed":
      return (
        <span className="rounded bg-dead/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-dead">
          {game.status}
        </span>
      );
    default:
      return null;
  }
}

/** Pool sub-navigation shared by the user-facing bowl pages. */
export function BowlTabs({ active }: { active: "home" | "leaderboard" | "games" | "rules" }) {
  const tabs = [
    { key: "home", href: "/bowl", label: "Home" },
    { key: "leaderboard", href: "/bowl/leaderboard", label: "Leaderboard" },
    { key: "games", href: "/bowl/games", label: "Games" },
    { key: "rules", href: "/bowl/rules", label: "Rules" },
  ] as const;
  return (
    <nav className="no-scrollbar -mx-1 mb-6 flex gap-1 overflow-x-auto rounded-lg border border-edge bg-surface p-1">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-center text-sm font-semibold transition ${
            active === t.key ? "bg-bowl-500 text-white" : "text-muted hover:bg-surface-hover hover:text-ink"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function BowlHeader({
  title,
  subtitle,
  eyebrow = "Bowl Pick'em",
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
}) {
  return (
    <div className="mb-4">
      <p className="font-display text-xs font-semibold uppercase tracking-[0.2em] text-bowl-400">
        {eyebrow}
      </p>
      <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-ink sm:text-4xl">
        {title}
      </h1>
      {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
    </div>
  );
}
