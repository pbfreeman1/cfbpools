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
};

export const TIEBREAKER_OPTIONS: TiebreakerOption[] = [
  {
    code: "elim_wta",
    label: "SEC Bowl Eliminator — Winner(s) take all",
    short: "Eliminator – WTA",
    describe: (f) =>
      `Survive all three slates to win. Everyone who survives splits the full ${usd(f.pot)}.`,
  },
  {
    code: "elim_guaranteed",
    label: "Guaranteed payout + SEC Bowl Eliminator",
    short: "Guaranteed + Eliminator",
    describe: () =>
      "Every remaining entry gets the guaranteed payout from Question 3 now, then the Eliminator is played for the rest of the pot.",
  },
  {
    code: "pickem_wta",
    label: "SEC Bowl Pick'em — Winner take all",
    short: "Pick'em – WTA",
    describe: (f) => `Most points at the end of bowl season wins the full ${usd(f.pot)}.`,
  },
  {
    code: "pickem_tiered",
    label: "SEC Bowl Pick'em — Tiered payouts",
    short: "Pick'em – Tiered",
    describe: (f) =>
      `Top 3 get paid: 1st ${usd(f.tiered[0])}, 2nd ${usd(f.tiered[1])}, 3rd ${usd(f.tiered[2])}.`,
  },
  {
    code: "pickem_guaranteed",
    label: "Guaranteed payout + SEC Bowl Pick'em",
    short: "Guaranteed + Pick'em",
    describe: () =>
      "Every remaining entry gets the guaranteed payout from Question 3 now, then the Pick'em is played for the rest of the pot.",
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
