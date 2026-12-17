// Weekly Pick'em rollover pot helpers (schedule.pickem_rollover_amount).
export const PICKEM_ENTRY_FEE = 10;

export function formatWholeUsd(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
}
