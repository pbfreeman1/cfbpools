// Content and math for the end-of-season Survivor tiebreaker survey
// (/survivor/tiebreaker, /admin/survivor/tiebreaker). Season-specific copy
// (bowl slates, matchups) lives here so next year's survey is a one-file edit.
//
// Dollar figures are computed from the live pot and alive-entry count rather
// than hardcoded, using the same pot formula as the /survivor home page
// (total entries × $30, less the 7.5% admin fee).

export const ENTRY_FEE = 30;
export const ADMIN_FEE_RATE = 0.075;

export function payoutPot(totalEntries: number): number {
  return totalEntries * ENTRY_FEE * (1 - ADMIN_FEE_RATE);
}

export function usd(n: number, cents = false): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: cents ? 2 : 0,
  });
}

export const TIEBREAKER_OPTION_CODES = [
  "elim_wta",
  "elim_guaranteed",
  "pickem_wta",
  "pickem_tiered",
  "pickem_guaranteed",
] as const;
export type TiebreakerOptionCode = (typeof TIEBREAKER_OPTION_CODES)[number];

export const GUARANTEED_AMOUNTS = [200, 250, 300] as const;
export type GuaranteedAmount = (typeof GUARANTEED_AMOUNTS)[number];

// Tiered Pick'em payout split for 1st/2nd/3rd.
export const TIERED_SPLIT = [0.5, 0.3, 0.2] as const;

export type PotFigures = {
  pot: number;
  alive: number;
  splitEach: number;
  tiered: [number, number, number];
};

export function potFigures(totalEntries: number, aliveEntries: number): PotFigures {
  const pot = payoutPot(totalEntries);
  return {
    pot,
    alive: aliveEntries,
    splitEach: aliveEntries > 0 ? pot / aliveEntries : 0,
    tiered: [
      Math.floor(pot * TIERED_SPLIT[0]),
      Math.floor(pot * TIERED_SPLIT[1]),
      Math.floor(pot * TIERED_SPLIT[2]),
    ],
  };
}

export function guaranteedRemaining(f: PotFigures, amount: number): number {
  return f.pot - amount * f.alive;
}

export type TiebreakerOption = {
  code: TiebreakerOptionCode;
  label: string;
  short: string; // compact label for admin tables
  describe: (f: PotFigures) => string;
  // Longer plain-English explanation, shown in the option's expandable
  // "More details" panel on /survivor/tiebreaker.
  details: (f: PotFigures) => string[];
};

// One-line primers for the two games, shown above the option list so nobody
// has to know what an "Eliminator" is going in.
export const FORMAT_PRIMERS: { name: string; summary: string }[] = [
  {
    name: "SEC Bowl Eliminator",
    summary:
      "A mini Survivor Pool for bowl season. Bowl games are grouped into 3 slates. Each slate you pick one SEC team to win; if it loses, you're out. Survive all 3 to win.",
  },
  {
    name: "SEC Bowl Pick'em",
    summary:
      "Pick the winner of every bowl/CFP game with an SEC team, all up front. You score a point for each correct pick, and nobody is knocked out. Most points wins.",
  },
];

const amountRange = (f: PotFigures) => {
  const lo = guaranteedRemaining(f, GUARANTEED_AMOUNTS[GUARANTEED_AMOUNTS.length - 1]);
  const hi = guaranteedRemaining(f, GUARANTEED_AMOUNTS[0]);
  return `${usd(lo)}–${usd(hi)}`;
};

const ELIMINATOR_RULES = (f: PotFigures) => [
  "Bowl season is split into 3 slates: Dec 18–19, Dec 29–31, and Jan 1–2 (see the matchups under “How the formats work” below).",
  "Before each slate, pick ONE SEC team to win its bowl or CFP game. Win and you advance; lose and you're eliminated.",
  "Miss a pick and you're eliminated. No auto-picks, no excuses.",
  `Everyone still alive after all 3 slates splits the prize (${f.alive} entries are starting).`,
  "If every remaining entry loses in the same slate, those entries split the prize, so the pot always gets paid out.",
];

const PICKEM_RULES = [
  "Pick the straight-up winner (no point spreads) of all 12 bowl/CFP games that include an SEC team.",
  "Each correct pick is worth 1 point. Mark 3 games as Superpicks, which are worth 2 points each if correct.",
  "All picks are made once, before the first game (Alabama, Friday Dec 18).",
  "One bad pick doesn't knock you out; it just costs you a point.",
  "Ties are broken by the closest guess of total points in Georgia's Peach Bowl.",
];

export const TIEBREAKER_OPTIONS: TiebreakerOption[] = [
  {
    code: "elim_wta",
    label: "SEC Bowl Eliminator — Winner(s) take all",
    short: "Eliminator – WTA",
    describe: (f) =>
      `Survive all three slates to win. Everyone who survives splits the full ${usd(f.pot)}.`,
    details: (f) => [
      ...ELIMINATOR_RULES(f),
      `Payout: the full ${usd(f.pot)} goes to the survivor(s). Biggest possible prize, but nobody is guaranteed anything.`,
    ],
  },
  {
    code: "elim_guaranteed",
    label: "Guaranteed payout + SEC Bowl Eliminator",
    short: "Guaranteed + Eliminator",
    describe: () =>
      "Every remaining entry gets the guaranteed payout from Question 3 now, then the Eliminator is played for the rest of the pot.",
    details: (f) => [
      `Step 1: all ${f.alive} entries are paid the guaranteed amount picked in Question 3 ($200, $250 or $300 each) right away.`,
      `Step 2: the rest of the pot (${amountRange(f)}, depending on Question 3) is played for in the SEC Bowl Eliminator:`,
      ...ELIMINATOR_RULES(f),
      "Lowest risk: everyone walks away with money, and there's still something to play for.",
    ],
  },
  {
    code: "pickem_wta",
    label: "SEC Bowl Pick'em — Winner take all",
    short: "Pick'em – WTA",
    describe: (f) => `Most points at the end of bowl season wins the full ${usd(f.pot)}.`,
    details: (f) => [
      ...PICKEM_RULES,
      `Payout: 1st place wins the full ${usd(f.pot)}. If two or more entries tie on points and the tiebreaker, they split it.`,
    ],
  },
  {
    code: "pickem_tiered",
    label: "SEC Bowl Pick'em — Tiered payouts",
    short: "Pick'em – Tiered",
    describe: (f) =>
      `Top 3 get paid: 1st ${usd(f.tiered[0])}, 2nd ${usd(f.tiered[1])}, 3rd ${usd(f.tiered[2])}.`,
    details: (f) => [
      ...PICKEM_RULES,
      `Payout: 1st ${usd(f.tiered[0])} (50%), 2nd ${usd(f.tiered[1])} (30%), 3rd ${usd(f.tiered[2])} (20%).`,
      "More people get paid, but 1st place gets half the pot instead of all of it.",
    ],
  },
  {
    code: "pickem_guaranteed",
    label: "Guaranteed payout + SEC Bowl Pick'em",
    short: "Guaranteed + Pick'em",
    describe: () =>
      "Every remaining entry gets the guaranteed payout from Question 3 now, then the Pick'em is played for the rest of the pot.",
    details: (f) => [
      `Step 1: all ${f.alive} entries are paid the guaranteed amount picked in Question 3 ($200, $250 or $300 each) right away.`,
      `Step 2: the rest of the pot (${amountRange(f)}, depending on Question 3) goes to the winner of the SEC Bowl Pick'em:`,
      ...PICKEM_RULES,
      "Everyone gets paid, and the Pick'em keeps everybody in it until the last game.",
    ],
  },
];

export function optionByCode(code: string): TiebreakerOption | undefined {
  return TIEBREAKER_OPTIONS.find((o) => o.code === code);
}

// 2026-27 bowl slates for the Eliminator. Source: bowl assignments announced
// Dec 6, 2026 — re-verify before the survey goes out.
export const ELIMINATOR_SLATES: { label: string; dates: string; games: string[]; note?: string }[] = [
  {
    label: "Slate 1",
    dates: "Dec 18–19",
    games: [
      "Alabama — Gasparilla Bowl vs. Cincinnati",
      "Tennessee — CFP First Round vs. Iowa",
      "Texas — CFP First Round vs. Boise State",
    ],
  },
  {
    label: "Slate 2",
    dates: "Dec 29–31",
    games: [
      "South Carolina — Birmingham Bowl vs. East Carolina",
      "Auburn — Gator Bowl vs. Louisville",
      "Kentucky — Music City Bowl vs. Penn State",
      "Florida — ReliaQuest Bowl vs. Nebraska",
      "Ole Miss — Las Vegas Bowl vs. USC",
      "Missouri — Texas Bowl vs. Baylor",
    ],
  },
  {
    label: "Slate 3",
    dates: "Jan 1–2",
    games: [
      "Georgia — Peach Bowl (CFP Quarterfinal) vs. Indiana/BYU winner",
      "Oklahoma — Citrus Bowl vs. Wisconsin",
      "LSU — Liberty Bowl vs. Iowa State",
    ],
    note: "Tennessee and Texas are also available in Slate 3 if they win their first-round game.",
  },
];
