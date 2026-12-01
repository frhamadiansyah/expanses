import type { EssentialSplit } from '@expanses/core';

/*
 * The Mac Budget's Essential · Lifestyle · Debts & savings box (DesktopBudgetBoxes `SplitBox`). It reads the one split
 * every other place reads (`essentialSplitIn`; owner, 1 Dec 2026, D1): shares of the take-home, Debts & savings what was
 * put away or paid on debts, and Not spent yet the rest, in grey — as Cashflow's Income page 2 and the phone's box.
 */

export type SplitSheetKey = 'essential' | 'lifestyle' | 'debtsSavings' | 'notSpent';

export interface SplitSheetView {
  /** The take-home the shares are of. */
  incomeMinor: number;
  /**
   * Essential, Lifestyle, Debts & savings and — whenever it is not nought — Not spent yet, each a share of the take-home
   * ("12%"), or "—" with no take-home (and for Not spent yet below nought, which has no share).
   */
  rows: { key: SplitSheetKey; percent: string; amountMinor: number }[];
  /** The bar's four widths, 0 to 100; null with no take-home. */
  bar: Record<SplitSheetKey, number> | null;
  /** Card cashback this month, signed, or null with none: inside Not spent yet, told on a line of its own. */
  cashbackMinor: number | null;
}

export function splitSheetView(split: EssentialSplit, cashbackMinor: number): SplitSheetView {
  const percent = (value: number | undefined) => (value === undefined ? '—' : `${value}%`);
  const rows: SplitSheetView['rows'] = [
    { key: 'essential', percent: percent(split.percents?.essential), amountMinor: split.essentialMinor },
    { key: 'lifestyle', percent: percent(split.percents?.lifestyle), amountMinor: split.lifestyleMinor },
    { key: 'debtsSavings', percent: percent(split.percents?.debtsSavings), amountMinor: split.debtsSavingsMinor },
  ];
  if (split.notSpentMinor !== 0) rows.push({ key: 'notSpent', percent: split.notSpentMinor > 0 ? percent(split.percents?.notSpent) : '—', amountMinor: split.notSpentMinor });
  return {
    incomeMinor: split.incomeMinor,
    rows,
    bar: split.bar ? { essential: split.bar.essential * 100, lifestyle: split.bar.lifestyle * 100, debtsSavings: split.bar.debtsSavings * 100, notSpent: split.bar.notSpent * 100 } : null,
    cashbackMinor: cashbackMinor === 0 ? null : cashbackMinor,
  };
}
