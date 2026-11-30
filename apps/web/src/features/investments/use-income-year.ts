import { sumToBase } from '@expanses/core';
import { useMemo } from 'react';
import { useApp } from '../../app/context';
import { receivedThisYear } from './income-year';
import { useTradeBook } from './IncomeTrades';
import { usePassiveIncome } from './passive-income';

/**
 * What the shares and bonds held pay, as Income reads it: the dividend view (`usePassiveIncome`: a year at today's
 * holdings, the months, who pays) and Received this year — the history's estimate reconciled with what was recorded.
 * One hook, so Income and the Mac Net worth page's Investments box say the same figure.
 */
export function useIncomeYear() {
  const { ws } = useApp();
  const base = ws.baseCurrency;
  const passive = usePassiveIncome();
  const { view, listed, bonds, rates } = passive;
  const book = useTradeBook();

  /*
   * Received this year: the history's estimate, reconciled with what was recorded as paid on each holding since
   * 1 January (`receivedThisYear` says how). A recorded payment is in the holding's currency; it is brought to base
   * at the page's rates, and one whose currency has no rate is left out rather than summed unconverted.
   */
  const received = useMemo(() => {
    if (!view) return null;
    const recorded: Record<string, number> = {};
    for (const holding of book.holdings) {
      const minor = book.year[holding.accountId]?.incomeMinor ?? 0;
      if (minor === 0) continue;
      const inBase = sumToBase({ amounts: [{ minor, currency: holding.currency }], baseCurrency: base, ratesToBase: rates }).totalMinor;
      if (inBase !== null) recorded[holding.accountId] = inBase;
    }
    const estimated = [
      ...listed.map(({ row, security }) => ({ accountIds: row.holdings.map((h) => h.accountId), minor: view.receivedBy[security.id] ?? 0 })),
      ...bonds.map(({ term }) => ({ accountIds: [term.accountId], minor: view.receivedBy[term.accountId] ?? 0 })),
    ];
    return receivedThisYear(estimated, recorded);
  }, [view, book.holdings, book.year, listed, bonds, base, rates]);

  return { ...passive, book, received };
}
