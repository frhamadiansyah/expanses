import { formatMinor, parseFractionalMajor } from '@expanses/core';
import type { AccountSubtype, AdjustAs } from '@expanses/db';
/** The sheet's name, the same for every kind of account: cash counted or any other balance, it is an adjustment. */
export const adjustTitle = 'Adjust balance';

/**
 * What the difference most likely was. Cash that comes up short was nearly always spent without being written down,
 * so it counts in Cashflow; a bank or a wallet that disagrees was more often simply recorded wrong.
 */
export const defaultAdjustAs = (subtype: AccountSubtype): AdjustAs => (subtype === 'cash' ? 'cashflow' : 'correction');

/**
 * The Actual typed, as the whole figure the balance is set to, or null while nothing readable is typed. A currency with
 * no cents of its own (IDR, JPY, KRW: by exponent) takes up to two decimals as a bank app shows them, rounded down to
 * whole units (owner, 8 Dec 2026, option A): ₩214.330,18 sets ₩214.330. `exactHundredths` is the typed figure in
 * hundredths when it had cents. A currency with cents of its own reads as it always did.
 */
export function adjustActual(typed: string, currency: string): { minor: number; exactHundredths: number | null } | null {
  if (typed.trim() === '') return null;
  try {
    return parseFractionalMajor(typed, currency, 'down');
  } catch {
    return null;
  }
}

/** What was typed less what the app holds, or null while nothing readable is typed: from the whole figure that posts. */
export function adjustDifference(typed: string, currency: string, balanceMinor: number): number | null {
  const actual = adjustActual(typed, currency);
  return actual === null ? null : actual.minor - balanceMinor;
}

/** The grey line under Actual typed with cents in a whole-unit currency: "Rounds to ₩214.330". Null otherwise. */
export function adjustRoundsNote(typed: string, currency: string): string | null {
  const actual = adjustActual(typed, currency);
  return actual && actual.exactHundredths !== null ? `Rounds to ${formatMinor(actual.minor, currency)}` : null;
}

/** "Rp 45.000 less": the part of "… than the balance" set in the colour of the way it moved. */
export function differenceWords(differenceMinor: number, currency: string): string {
  return `${formatMinor(Math.abs(differenceMinor), currency)} ${differenceMinor < 0 ? 'less' : 'more'}`;
}

/** The two answers to "what was it", worded for the way the figure moved. */
export function adjustChoices(differenceMinor: number): { value: AdjustAs; label: string; detail: string }[] {
  const less = differenceMinor < 0;
  return [
    {
      value: 'cashflow',
      label: less ? 'Spending I didn’t record' : 'Income I didn’t record',
      detail: less ? 'Counts in Cashflow, as “Unrecorded spending”' : 'Counts in Cashflow, as “Unrecorded income”',
    },
    { value: 'correction', label: 'Just a correction', detail: `Fixes the balance; not counted as ${less ? 'spending' : 'income'}` },
  ];
}
